"""Ponto e Planner juntos: horas por dia no ano, e folgas e feriados nacionais sem meta."""
import csv
import io

from .test_api import API, event, ok, year


def work(c, day, start="08:00", stop="17:00"):
    for kind, at in (("start", start), ("stop", stop)):
        assert c.post(f"/api/day/{day}/events", json={"event_type": kind, "time": at}).status_code < 300


def report(c, start, end):
    r = ok(c.get(f"/api/report?start={start}&end={end}"))
    return {d["date"]: d for d in r["days"]}, r["summary"]


def test_year_brings_hours(client, other):
    assert year(client)["ponto"] == {"targets": [480] * 5 + [0, 0], "days": {}, "plans": {}}  # quem não usa o Ponto não recebe nada
    work(client, "2026-12-14")
    days = year(client)["ponto"]["days"]
    assert days["2026-12-14"] == [9 * 3600, 8 * 3600]
    assert days["2026-12-15"] == [0, 8 * 3600] and days["2026-12-30"] == [0, 8 * 3600]
    assert "2026-12-19" not in days  # fim de semana sem marcação
    assert year(client, 2027)["ponto"]["days"] == {} == year(other)["ponto"]["days"]


def test_day_off_has_no_target(client, other):
    off = event(client, title="Descanso", start="2026-12-14", end="2026-12-16", no_target=True)
    assert off["no_target"] is True and event(client)["no_target"] is False
    work(client, "2026-12-15", "08:00", "10:00")
    days, _ = report(client, "2026-12-14", "2026-12-18")
    assert [days[f"2026-12-{d}"]["target_minutes"] for d in range(14, 19)] == [0, 0, 0, 480, 480]
    assert days["2026-12-15"]["balance_seconds"] == 7200 and days["2026-12-15"]["day_off"] == "Descanso"
    assert days["2026-12-15"]["holiday"] is None and days["2026-12-17"]["day_off"] is None
    assert ok(client.get("/api/day/2026-12-15"))["day_off"] == "Descanso"
    assert year(client)["ponto"]["days"]["2026-12-15"] == [7200, 0]
    assert report(other, "2026-12-14", "2026-12-14")[0]["2026-12-14"]["target_minutes"] == 480
    # o nome da folga é assunto do Planner: no espelho sai só "Folga"
    text = client.get("/api/export/csv?month=2026-12").content.decode("utf-8-sig")
    rows = {r["Data"]: r["Tipo"] for r in csv.DictReader(io.StringIO(text), delimiter=";")}
    assert rows["15/12/2026"] == "Folga" and "Descanso" not in text

    body = {k: off[k] for k in ("title", "start", "end")}
    assert ok(client.put(f"{API}/events/{off['id']}", json=body))["no_target"] is True  # quem não envia mantém
    ok(client.put(f"{API}/events/{off['id']}", json={**body, "status": "cancelled"}))
    assert report(client, "2026-12-14", "2026-12-14")[0]["2026-12-14"]["target_minutes"] == 480
    ok(client.put(f"{API}/events/{off['id']}", json={**body, "no_target": False}))
    assert report(client, "2026-12-14", "2026-12-14")[0]["2026-12-14"]["target_minutes"] == 480


def test_national_holidays_from_2027(client):
    days, _ = report(client, "2026-12-25", "2027-04-21")
    assert days["2026-12-25"]["target_minutes"] == 480  # antes de 2027 nada muda no que já foi fechado
    assert days["2027-01-01"]["target_minutes"] == 0 and days["2027-01-01"]["holiday"] == "Confraternização Universal"
    assert days["2027-04-21"]["target_minutes"] == 0
    assert days["2027-02-09"]["target_minutes"] == 480  # facultativo conta como dia útil
    assert ok(client.get("/api/holidays?year=2027")) == []  # a lista dos Ajustes continua sendo só o que foi incluído


def test_days_off_for_the_device(client, other):
    event(client, title="Férias", start="2026-12-28", end="2026-12-29", no_target=True)
    client.post("/api/holidays", json={"date": "2026-12-08", "name": "Padroeira"}, headers={"Authorization": "Bearer tok"})
    got = {d["date"]: d["name"] for d in ok(client.get("/api/days-off"))}
    assert got["2026-12-08"] == "Padroeira" and got["2026-12-28"] == got["2026-12-29"] == "Férias"
    assert got["2027-01-01"] == "Confraternização Universal"
    assert "2026-12-28" not in {d["date"] for d in ok(other.get("/api/days-off"))}


def test_no_target_travels_in_the_file(client, other):
    event(client, title="Férias", start="2026-12-28", end="2026-12-29", no_target=True)
    data = ok(client.get(f"{API}/export"))
    ok(other.post(f"{API}/import", json=data))
    assert year(other)["events"][0]["no_target"] is True
