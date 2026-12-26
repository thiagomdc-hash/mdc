"""Rotinas: meta por semana, marcação, dias dispensados e convite para repor. Hoje é quinta, 24/12/2026."""
import sqlite3
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

API = "/api/planner"
WEEK, LAST = "2026-12-21", "2026-12-14"


@pytest.fixture()
def at(main, monkeypatch):
    return lambda stamp: monkeypatch.setattr(main, "now_local", lambda: datetime.fromisoformat(stamp))


def ok(r):
    assert r.status_code < 300, r.text
    return r.json()


def add(client, **more):
    return ok(client.post(f"{API}/routines", json={"name": "Academia", "color": "#7b5a7e", "goal": 3, **more}))


def week(client, start=WEEK):
    return ok(client.get(f"{API}/agenda?start={start}"))["routines"]


def item(client, start=WEEK):
    return week(client, start)["items"][0]


def mark(client, r, *days, **body):
    for day in days:
        ok(client.put(f"{API}/routines/{r['id']}/marks/{day}", json=body))


def event(client, start, end, **more):
    return ok(client.post(f"{API}/events", json={"title": "Fora", "start": start, "end": end, **more}))


def types(client):
    return {t["name"]: t for t in client.get(f"{API}/year/2026").json()["types"]}


def test_create_and_mark_once_per_day(client):
    r = add(client, minutes=45, prefer="evening")
    assert r == {"id": r["id"], "name": "Academia", "color": "#7b5a7e", "goal": 3, "minutes": 45, "prefer": "evening", "paused": False}
    mark(client, r, "2026-12-23")
    mark(client, r, "2026-12-24", start="07:00")
    mark(client, r, "2026-12-24", start="07:30", minutes=30)  # corrigir não conta de novo
    got = item(client)
    assert got["target"] == 3 and got["marks"] == [{"date": "2026-12-23", "start": None, "minutes": 45}, {"date": "2026-12-24", "start": "07:30", "minutes": 30}]
    for _ in range(2):  # reenviar não dá erro
        ok(client.delete(f"{API}/routines/{r['id']}/marks/2026-12-24"))
    assert len(item(client)["marks"]) == 1
    assert client.get(f"{API}/agenda/today").json()["routines"] == week(client)
    assert client.get(f"{API}/year/2026").json()["routines"] == [r]


@pytest.mark.parametrize("body", [{"goal": 0}, {"goal": 8}, {"minutes": 5}, {"minutes": 241}, {"prefer": "night"}, {"name": " "}, {"color": "red"}])
def test_validation(client, body):
    assert client.post(f"{API}/routines", json={"name": "A", "color": "#7b5a7e", "goal": 3, **body}).status_code == 422


def test_future_and_bad_times_are_refused(client):
    r = add(client)
    assert "ainda não chegou" in client.put(f"{API}/routines/{r['id']}/marks/2026-12-25", json={}).json()["detail"]
    for start in ("7:00", "24:00", "ab"):
        assert client.put(f"{API}/routines/{r['id']}/marks/2026-12-24", json={"start": start}).status_code == 422


def test_other_account_and_signed_out(main, client, other):
    r = add(client)
    url = f"{API}/routines/{r['id']}"
    assert week(other)["items"] == []
    assert [other.put(url, json={"name": "x", "color": "#111111", "goal": 1}).status_code, other.delete(url).status_code, other.put(f"{url}/marks/2026-12-24", json={}).status_code,
            other.delete(f"{url}/marks/2026-12-24").status_code, other.put(f"{url}/makeup", json={"week": WEEK, "accept": True}).status_code] == [404] * 5
    assert TestClient(main.app).post(f"{API}/routines", json={}).status_code == 401


def test_a_new_goal_does_not_rewrite_past_weeks(client, at):
    at("2026-12-15T12:00:00")
    r = add(client)
    at("2026-12-22T12:00:00")
    ok(client.put(f"{API}/routines/{r['id']}", json={**r, "goal": 5}))
    assert [item(client, w)["target"] for w in ("2026-12-14", WEEK, "2026-12-28")] == [3, 5, 5]
    assert item(client, "2026-12-07")["state"] == "before" and item(client, "2026-12-07")["target"] == 0


def test_pause_hides_and_keeps_history(client, at):
    at("2026-12-07T12:00:00")
    r = add(client)
    mark(client, r, "2026-12-07")
    at("2026-12-14T12:00:00")
    ok(client.put(f"{API}/routines/{r['id']}", json={**r, "paused": True}))
    assert week(client, LAST)["items"] == [] and client.get(f"{API}/year/2026").json()["routines"][0]["paused"]
    at("2026-12-22T12:00:00")
    ok(client.put(f"{API}/routines/{r['id']}", json=r))
    assert len(item(client, "2026-12-07")["marks"]) == 1 and item(client, LAST)["target"] == 0 and item(client)["target"] == 3
    assert item(client)["invite"] == 0  # a semana em pausa não é falha
    at("2026-12-28T12:00:00")
    assert item(client, "2026-12-28")["invite"] == 0  # nem a que voltou no meio


def test_invite_to_make_up(client, at):
    at("2026-12-14T08:00:00")
    r = add(client)
    mark(client, r, "2026-12-14")
    at("2026-12-21T08:00:00")
    assert item(client)["invite"] == 2 and item(client)["target"] == 3
    at("2026-12-23T23:59:00")
    assert item(client)["invite"] == 2
    at("2026-12-24T00:00:00")
    assert item(client)["invite"] == 0  # some na quinta
    url = f"{API}/routines/{r['id']}/makeup"
    assert client.put(url, json={"week": WEEK, "accept": True}).status_code == 409
    at("2026-12-22T08:00:00")
    assert client.put(url, json={"week": LAST, "accept": True}).status_code == 409
    assert client.put(url, json={"week": "2026-12-22", "accept": True}).status_code == 422
    ok(client.put(url, json={"week": WEEK, "accept": True}))
    assert [item(client)[k] for k in ("target", "makeup", "invite")] == [4, True, 0]
    assert item(client, LAST)["target"] == item(client, "2026-12-28")["target"] == 3  # só nesta semana
    ok(client.put(url, json={"week": WEEK, "accept": None}))
    assert item(client)["invite"] == 2
    ok(client.put(url, json={"week": WEEK, "accept": False}))
    assert item(client)["invite"] == 0 and item(client)["target"] == 3
    # fez os 3 combinados e só faltou o de reposição: não convida de novo
    ok(client.put(url, json={"week": WEEK, "accept": None}))
    ok(client.put(url, json={"week": WEEK, "accept": True}))
    at("2026-12-28T08:00:00")
    mark(client, r, "2026-12-21", "2026-12-22", "2026-12-23")
    assert item(client, "2026-12-28")["invite"] == 0


def test_no_invite_after_a_first_partial_week_or_a_daily_goal(client, at):
    at("2026-12-15T08:00:00")
    add(client)
    at("2026-12-21T08:00:00")
    assert item(client)["invite"] == 0
    at("2026-12-07T08:00:00")
    add(client, name="Diária", goal=7)
    at("2026-12-21T08:00:00")
    assert week(client)["items"][1]["invite"] == 0


def test_days_off_reduce_the_goal(client):
    add(client)
    assert item(client)["target"] == 3  # Natal sozinho não reduz
    e = event(client, "2026-12-24", "2026-12-27", type_id=types(client)["Férias"]["id"])
    assert item(client)["target"] == 1 and week(client)["off"] == [f"2026-12-{d}" for d in (24, 25, 26, 27)]
    ok(client.put(f"{API}/events/{e['id']}", json={"title": "Fora", "start": "2026-12-21", "end": "2026-12-27", "type_id": e["type_id"]}))
    assert [item(client)[k] for k in ("target", "state")] == [0, "off"]
    ok(client.put(f"{API}/events/{e['id']}", json={"title": "Fora", "start": "2026-12-21", "end": "2026-12-27", "type_id": e["type_id"], "status": "cancelled"}))
    assert item(client)["target"] == 3 and week(client)["off"] == []
    event(client, "2026-12-21", "2026-12-22", no_target=True)
    assert item(client)["target"] == 2


def test_a_week_away_brings_no_invite(client, at):
    at("2026-12-07T08:00:00")
    add(client)
    event(client, "2026-12-14", "2026-12-20", type_id=types(client)["Férias"]["id"])
    at("2026-12-21T08:00:00")
    assert item(client)["invite"] == 0


def test_types_that_pause_routines(client):
    assert [n for n, t in types(client).items() if t["pause_routines"]] == ["Férias"]
    trip = ok(client.post(f"{API}/types", json={"name": "Viagem", "color": "#111111"}))
    assert trip["pause_routines"] and not ok(client.post(f"{API}/types", json={"name": "Curso", "color": "#111111"}))["pause_routines"]
    assert ok(client.put(f"{API}/types/{trip['id']}", json={"name": "Viagem", "color": "#222222"}))["pause_routines"]
    assert not ok(client.put(f"{API}/types/{trip['id']}", json={"name": "Viagem", "color": "#222222", "pause_routines": False}))["pause_routines"]


def test_rest_days_and_leaving_time(client, at):
    r = week(client)
    assert r["rest"] == ["2026-12-25", "2026-12-26", "2026-12-27"] and r["leave"] is None
    ok(client.post("/api/day/2026-12-24/events", json={"event_type": "start", "time": "08:00:00", "note": None}))
    assert week(client)["leave"] == "17:00"  # 8 h e o almoço de 1 h
    ok(client.post("/api/day/2026-12-24/events", json={"event_type": "stop", "time": "11:40:00", "note": None}))
    assert week(client)["leave"] == "11:40" and week(client, "2026-12-28")["leave"] is None


def test_ponto_is_untouched(client):
    before = client.get("/api/status?full=1").json()
    mark(client, add(client), "2026-12-24", start="07:00")
    after = client.get("/api/status?full=1").json()
    assert {k: v for k, v in before.items() if k != "server_time"} == {k: v for k, v in after.items() if k != "server_time"}


def test_export_import_and_delete(client, other, at):
    at("2026-12-14T08:00:00")
    r = add(client)
    mark(client, r, "2026-12-14", start="07:00")
    at("2026-12-22T08:00:00")
    ok(client.put(f"{API}/routines/{r['id']}/makeup", json={"week": WEEK, "accept": True}))
    ok(client.put(f"{API}/types/{types(client)['Passeio']['id']}", json={"name": "Passeio", "color": "#4b678c", "pause_routines": True}))
    add(client, name="Sem nada marcado")
    data = ok(client.get(f"{API}/export"))
    ok(other.post(f"{API}/import", json=data))
    assert ok(other.get(f"{API}/export")) == data and item(other)["target"] == 4 and types(other)["Passeio"]["pause_routines"]
    assert other.post(f"{API}/import", json=data).status_code == 409
    old = {k: v for k, v in data.items() if k != "routines"}
    old["types"] = [{k: v for k, v in t.items() if k != "pause_routines"} for t in data["types"]]
    for x in week(client)["items"]:
        ok(client.delete(f"{API}/routines/{x['id']}"))
    assert week(client)["items"] == [] and ok(client.post(f"{API}/import", json=old))["events"] == 0  # arquivo de antes das rotinas
    assert types(client)["Férias"]["pause_routines"]


def test_removing_a_person_forgets_their_routines(main, other):
    mark(other, add(other), "2026-12-24")
    with main.db() as conn:
        main.planner.forget_routines(conn, "google:b@example.com")
        assert [conn.execute(f"SELECT COUNT(*) FROM planner_routine{t}").fetchone()[0] for t in ("s", "_goals", "_marks")] == [0, 0, 0]


def test_old_database_gains_the_type_option(tmp_path):
    from app.planner.schema import init
    conn = sqlite3.connect(tmp_path / "x.db")
    conn.execute("CREATE TABLE planner_types (id INTEGER PRIMARY KEY, owner TEXT, name TEXT, color TEXT, kind TEXT, position INTEGER)")
    conn.executemany("INSERT INTO planner_types (owner, name) VALUES ('pin', ?)", [("Férias",), ("Viagem",), ("Prazo",)])
    for _ in range(2):
        init(conn)
    assert [r[0] for r in conn.execute("SELECT pause_routines FROM planner_types ORDER BY id")] == [1, 1, 0]
