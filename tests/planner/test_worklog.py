"""Ponto e planos: em qual plano se trabalha, e projeto pessoal fora das horas da empresa."""
from datetime import datetime
import sqlite3

import pytest

from .test_api import API, item, ok, plan, year

DAY = "2026-12-22"


@pytest.fixture
def clock(monkeypatch):
    import app.main as m

    def at(text, day=DAY):
        monkeypatch.setattr(m, "now_local", lambda: datetime.fromisoformat(f"{day}T{text}:00"))
    at("08:00")
    return at


@pytest.fixture
def work(client):
    company, own = plan(client, name="Trabalho"), plan(client, name="Projetos", color="#2f7480")
    return {"a": item(client, company, title="Relatório"), "b": item(client, company, title="Curso"), "me": item(client, own, title="Meu site", personal=True)}


def tap(c, action, time, item_id=None, day=DAY, n=[0]):
    n[0] += 1
    r = ok(c.post("/api/sync", json={"events": [{"client_id": f"tap-{n[0]:08d}", "action": action, "ts": f"{day}T{time}:00", "item_id": item_id}]}))
    assert r["results"][0]["status"] == "applied", r
    return r["status"]


def plans(c, start=DAY, end=DAY):
    r = ok(c.get(f"/api/report?start={start}&end={end}"))
    return {(p["title"], p["personal"]): p["seconds"] // 60 for p in r["plans"]}, r


def test_each_item_is_work_or_personal(client):
    p = plan(client)
    a = item(client, p, title="Curso")
    b = item(client, p, title="Violão", personal=True)
    c = item(client, p, title="Escalas")  # quem não diz segue o último da categoria
    assert [x["personal"] for x in (a, b, c)] == [False, True, True]
    save = lambda **kw: ok(client.put(f"{API}/plan-items/{b['id']}", json={"title": "Violão", **kw}))
    assert save(note="app antigo no aparelho não apaga")["personal"] is True
    assert save(personal=False)["personal"] is False and save(personal=True)["personal"] is True
    data = ok(client.get(f"{API}/export"))
    assert [i["personal"] for i in data["plans"][0]["items"]] == [False, True, True]
    assert [i["personal"] for i in ok(client.post(f"{API}/plans/carry", json={"year": 2027}), 201)[0]["items"]] == [False, True, True]


def test_file_from_when_the_flag_was_on_the_category(client):
    items = [{"title": "Violão"}, {"title": "Aula", "personal": False}]
    made = ok(client.post(f"{API}/plans", json={"year": 2026, "name": "Meus", "personal": True, "items": items}), 201)
    assert [i["personal"] for i in made["items"]] == [True, False]


def test_item_turned_personal_leaves_the_company(client, work, clock):
    clock("12:00")
    tap(client, "company", "08:00", work["a"]["id"]); tap(client, "play", "08:00")
    ok(client.put(f"{API}/plan-items/{work['b']['id']}", json={"title": "Curso", "personal": True}))  # não é o de agora: nada muda
    clock("13:00")
    ok(client.put(f"{API}/plan-items/{work['a']['id']}", json={"title": "Relatório", "personal": True}))
    ok(client.put(f"{API}/plan-items/{work['a']['id']}", json={"title": "Relatório", "personal": True}))
    clock("15:00")
    assert plans(client)[0] == {("Relatório", False): 300, (None, False): 120}


def test_hours_go_to_the_chosen_plan(client, other, work, clock):
    clock("18:00")
    tap(client, "company", "07:59", work["a"]["id"])
    tap(client, "play", "08:00")
    tap(client, "company", "10:00", work["b"]["id"])
    tap(client, "pause", "12:00")
    tap(client, "play", "13:00")
    tap(client, "company", "14:30")
    day = tap(client, "stop_end", "17:00")
    assert day["worked_seconds"] == 8 * 3600
    got, r = plans(client)
    assert got == {("Relatório", False): 120, ("Curso", False): 210, (None, False): 150}
    assert [p["title"] for p in r["plans"]] == ["Curso", "Relatório", None]
    assert year(client)["ponto"]["plans"] == {str(work["a"]["id"]): [7200, 0], str(work["b"]["id"]): [12600, 0]}
    assert plans(other)[0] == {} and year(other)["ponto"]["plans"] == {}


def test_personal_project_stays_out_of_the_company(client, work, clock):
    clock("16:24")
    tap(client, "play", "08:00")
    tap(client, "pause", "12:00")
    tap(client, "play", "13:00")
    tap(client, "pause", "15:00")
    day = tap(client, "personal", "15:00", work["me"]["id"])
    assert day["worked_seconds"] == 6 * 3600 and day["state"] == "paused"
    assert day["alerts"] == []  # a pausa é de propósito
    assert [(t["kind"], t["title"]) for t in day["tasks"]] == [("personal", "Meu site")]
    got, r = plans(client)
    assert got == {("Meu site", True): 84, (None, False): 360}
    d = r["days"][0]
    assert (d["worked_seconds"], d["pause_seconds"], d["personal_seconds"], d["personal_pause_seconds"]) == (21600, 8640, 5040, 5040)
    # retomar a empresa encerra o pessoal, também pelos atalhos
    clock("16:30")
    assert client.post("/api/action/play").status_code == 200
    clock("18:30")
    assert client.post("/api/action/stop?mode=end").status_code == 200
    got, r = plans(client)
    assert got == {("Meu site", True): 90, (None, False): 480} and r["summary"]["bank_seconds"] == 0
    csv = client.get("/api/export/csv?month=2026-12").content.decode("utf-8-sig")
    assert "Meu site" not in csv and "essoal" not in csv and "02:30" in csv  # para a empresa, foi pausa
    assert year(client)["ponto"]["plans"] == {str(work["me"]["id"]): [0, 5400]}


def test_personal_without_a_workday_and_pausing_it(client, work, clock):
    clock("22:00")
    tap(client, "personal", "19:00", work["me"]["id"])
    tap(client, "personal_pause", "20:00")
    tap(client, "personal", "20:30", work["me"]["id"])
    tap(client, "personal_stop", "21:00")
    got, r = plans(client)
    assert got == {("Meu site", True): 90}
    assert r["days"][0]["state"] == "idle" and r["days"][0]["worked_seconds"] == 0
    assert r["summary"]["days_worked"] == 0


def test_personal_left_open_ends_when_the_next_day_starts(client, work, clock):
    tap(client, "personal", "08:00", work["me"]["id"])
    clock("08:00", "2026-12-23")
    tap(client, "play", "08:00", day="2026-12-23")
    clock("12:00", "2026-12-23")
    got, _ = plans(client, DAY, "2026-12-23")
    assert got == {("Meu site", True): 24 * 60, (None, False): 240}


def test_offline_repeat_and_unknown_plan(client, other, work, clock):
    clock("12:00")
    body = {"events": [{"client_id": "same-tap-1", "action": "personal", "ts": f"{DAY}T10:00:00", "item_id": work["me"]["id"]}]}
    assert [ok(client.post("/api/sync", json=body))["results"][0]["status"] for _ in range(2)] == ["applied", "duplicate"]
    # plano de outra pessoa ou já excluído: o tempo fica, sem nome alheio
    body["events"][0]["client_id"] = "same-tap-2"
    assert ok(other.post("/api/sync", json=body))["results"][0]["status"] == "applied"
    assert plans(other)[0] == {("Projeto pessoal", True): 120}


def test_deleted_plan_keeps_its_hours(client, work, clock):
    clock("12:00")
    tap(client, "company", "08:00", work["a"]["id"])
    tap(client, "play", "08:00")
    ok(client.delete(f"{API}/plan-items/{work['a']['id']}"))
    assert plans(client)[0] == {("Relatório", False): 240}
    back = item(client, year(client)["plans"][0], title="Relatório")  # desfazer cria com outro id
    assert year(client)["ponto"]["plans"] == {str(back["id"]): [14400, 0]}


def test_options(client, other, work, clock):
    names = lambda c: [(o["title"], o["personal"]) for o in ok(c.get("/api/tasks/options"))]
    item(client, year(client)["plans"][0], title="Acabou", status="done")
    old = plan(client, y=2027, name="Depois")
    item(client, old, title="Só em 2027")
    item(client, old, title="Já começou", start="2026-12-01", end="2027-02-01")
    assert names(client) == [("Relatório", False), ("Curso", False), ("Meu site", True), ("Já começou", False)]
    assert names(other) == []


def test_manual_records(client, other, work, clock):
    clock("18:00")
    tap(client, "play", "08:00"); tap(client, "pause", "12:00"); tap(client, "play", "14:00"); tap(client, "stop_end", "17:00")
    url, me = f"/api/day/{DAY}/tasks", work["me"]["id"]
    ok(client.post(url, json={"item_id": work["a"]["id"], "time": "09:00"}), 201)
    ok(client.post(url, json={"item_id": me, "time": "12:30", "end": "13:30"}), 201)
    assert plans(client)[0] == {("Relatório", False): 360, (None, False): 60, ("Meu site", True): 60}
    assert "08:00 às 12:00" in client.post(url, json={"item_id": me, "time": "11:00", "end": "12:30"}).json()["detail"]
    assert client.post(url, json={"item_id": me, "time": "17:30", "end": "19:00"}).status_code == 422
    assert client.post("/api/day/2026-12-21/tasks", json={"item_id": me, "time": "17:30"}).status_code == 422
    assert other.post(url, json={"item_id": me, "time": "12:30"}).status_code == 404
    rows = {t["kind"]: t for t in ok(client.get(f"/api/day/{DAY}"))["tasks"]}
    mine, company = rows["personal"], rows["company"]
    ok(client.put(f"/api/tasks/{mine['id']}", json={"item_id": me, "time": "12:10", "end": "13:50"}))
    ok(client.put(f"/api/tasks/{company['id']}", json={"item_id": work["b"]["id"], "time": "10:00"}))
    assert plans(client)[0] == {("Curso", False): 300, (None, False): 120, ("Meu site", True): 100}
    assert client.put(f"/api/tasks/{company['id']}", json={"item_id": me, "time": "10:00"}).status_code == 422
    assert other.put(f"/api/tasks/{company['id']}", json={"time": "10:00"}).status_code == 404 == other.delete(f"/api/tasks/{mine['id']}").status_code
    ok(client.delete(f"/api/tasks/{mine['id']}"))
    assert [t["kind"] for t in ok(client.get(f"/api/day/{DAY}"))["tasks"]] == ["company"]
    ok(client.delete(f"/api/day/{DAY}/events"))
    assert ok(client.get(f"/api/day/{DAY}"))["tasks"] == []


def test_agents_do_not_see_it(client, work, clock):
    import json
    import app.main as m
    clock("12:00")
    tap(client, "personal", "10:00", work["me"]["id"])
    key = ok(client.post("/api/agents", json={"name": "Agente", "planner": False, "ponto": True}), 201)["key"]
    for name, args in (("consultar_ponto_do_dia", {}), ("consultar_horas", {"inicio": DAY, "fim": DAY})):
        r = client.post("/mcp", headers={"Authorization": f"Bearer {key}"},
                        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
        assert r.status_code == 200 and "Meu site" not in r.text and "essoal" not in r.text


@pytest.mark.parametrize("had_category_flag", [False, True])
def test_old_database_gains_the_flag(tmp_path, had_category_flag):
    from app import planner
    from app.planner.schema import SCHEMA
    conn = sqlite3.connect(tmp_path / "old.db")
    conn.row_factory = sqlite3.Row
    line = next(x for x in SCHEMA.splitlines() if x.strip().startswith("personal "))
    conn.executescript(SCHEMA.replace(line + "\n", ""))
    if had_category_flag:  # 1.7.5 e 1.7.6
        conn.execute("ALTER TABLE planner_plan_categories ADD COLUMN personal INTEGER NOT NULL DEFAULT 0")
    for n, name in enumerate(("Trabalho", "Meus"), 1):
        conn.execute("INSERT INTO planner_plan_categories (id, owner, year, name, color) VALUES (?, 'google:conta@example.com', 2026, ?, '#111111')", (n, name))
        conn.execute("INSERT INTO planner_plan_items (owner, category_id, title) VALUES ('google:conta@example.com', ?, 'X')", (n,))
    if had_category_flag:
        conn.execute("UPDATE planner_plan_categories SET personal = 1 WHERE id = 2")
    planner.init(conn)
    read = lambda: [r[0] for r in conn.execute("SELECT personal FROM planner_plan_items ORDER BY id")]
    assert read() == [0, int(had_category_flag)]
    conn.execute("UPDATE planner_plan_items SET personal = 0")
    planner.init(conn)  # ao reiniciar, não volta a copiar da categoria
    assert read() == [0, 0]


# ---------------------------------------------------------------- limpar o dia (1.7.17)
def kinds(c, day):
    return [(t["kind"], t["ts"][5:16]) for t in ok(c.get(f"/api/day/{day}"))["tasks"]]


def test_clearing_a_day_keeps_the_plan_of_the_next_ones(client, work, clock):
    clock("18:00")
    tap(client, "play", "08:00"); tap(client, "company", "09:00", work["a"]["id"]); tap(client, "stop_end", "17:00")
    clock("18:00", "2026-12-23")
    tap(client, "play", "08:00", day="2026-12-23"); tap(client, "stop_end", "17:00", day="2026-12-23")
    before = plans(client, "2026-12-23", "2026-12-23")[0]
    assert before == {("Relatório", False): 540}
    ok(client.delete(f"/api/day/{DAY}/events"))
    assert plans(client, "2026-12-23", "2026-12-23")[0] == before
    clock("18:00", "2026-12-23")
    ok(client.post(f"/api/day/{DAY}/events", json={"event_type": "start", "time": "08:00"}), 201)
    ok(client.post(f"/api/day/{DAY}/events", json={"event_type": "stop", "time": "17:00"}), 201)
    assert plans(client)[0] == {}  # o dia limpo recomeça sem plano


def test_clearing_a_day_leaves_the_neighbours_alone(client, work, clock):
    me = work["me"]["id"]
    clock("12:00", "2026-12-24")
    tap(client, "personal", "23:00", me); tap(client, "personal_stop", "00:30", day="2026-12-23")  # pessoal que virou a noite
    tap(client, "play", "09:00", day="2026-12-23"); tap(client, "stop_end", "17:00", day="2026-12-23")
    ok(client.delete("/api/day/2026-12-23/events"))
    assert plans(client, DAY, "2026-12-24")[0] == {("Meu site", True): 90}
    ok(client.delete(f"/api/day/{DAY}/events"))  # o trecho começou aqui: sai inteiro
    assert plans(client, DAY, "2026-12-24")[0] == {}


def test_clearing_a_night_shift(client, work, clock):
    clock("12:00", "2026-12-24")
    tap(client, "play", "22:00"); tap(client, "company", "01:00", work["a"]["id"], "2026-12-23"); tap(client, "stop_end", "06:00", day="2026-12-23")
    ok(client.delete("/api/day/2026-12-23/events"))  # o dia seguinte não tem nada: o turno é da véspera
    assert plans(client)[0] == {("Relatório", False): 300, (None, False): 180}
    ok(client.delete(f"/api/day/{DAY}/events"))
    assert [k for k, _ in kinds(client, DAY)] in ([], ["company"]) and plans(client)[0] == {}


def test_forgotten_journey_gives_no_hours_to_the_plan(client, work, clock):
    tap(client, "play", "08:00"); tap(client, "company", "08:00", work["a"]["id"])
    clock("10:00", "2026-12-24")
    assert client.post("/api/action/play").status_code == 200
    clock("12:00", "2026-12-24")
    assert plans(client, DAY, "2026-12-24")[0] == {("Relatório", False): 120}
    assert year(client)["ponto"]["plans"] == {str(work["a"]["id"]): [7200, 0]}


# ---------------------------------------------------------------- projetos pessoais que se cruzam
def own(c, item_id, start, end=None):
    return c.post(f"/api/day/{DAY}/tasks", json={"item_id": item_id, "time": start, "end": end})


@pytest.fixture
def two(client, work, clock):
    """Projeto das 18:00 às 19:00 e outro, ainda sem registro; agora são 22:00."""
    clock("22:00")
    second = item(client, plan(client, name="Outros"), title="Violão", personal=True)
    assert own(client, work["me"]["id"], "18:00", "19:00").status_code == 201
    return work["me"]["id"], second["id"]


def test_personal_projects_do_not_overlap(client, two):
    a, b = two
    for start, end in (("17:00", "21:00"), ("18:30", "18:45"), ("17:30", "18:30"), ("18:59", "20:00"), ("18:00", "19:00"), ("17:00", None)):
        r = own(client, b, start, end)
        assert r.status_code == 422 and "Meu site" in r.json()["detail"] and "18:00" in r.json()["detail"], (start, end)
    assert plans(client)[0] == {("Meu site", True): 60}


def test_personal_projects_may_touch(client, two):
    a, b = two
    assert own(client, b, "17:00", "18:00").status_code == 201 and own(client, b, "19:00", "20:30").status_code == 201
    assert plans(client)[0] == {("Meu site", True): 60, ("Violão", True): 150}


def test_editing_a_personal_project_over_another_is_refused(client, two):
    a, b = two
    assert own(client, b, "20:00", "21:00").status_code == 201
    task = next(t for t in client.get(f"/api/day/{DAY}").json()["tasks"] if t["title"] == "Violão")["id"]
    edit = lambda start, end: client.put(f"/api/tasks/{task}", json={"item_id": b, "time": start, "end": end}).status_code
    assert edit("18:30", "21:00") == 422 and edit("17:00", "20:00") == 422
    assert edit("20:15", "21:30") == 200 and plans(client)[0][("Violão", True)] == 75
    assert edit("19:00", "20:00") == 200 and plans(client)[0] == {("Meu site", True): 60, ("Violão", True): 60}
    assert edit("17:00", "18:00") == 200 and plans(client)[0] == {("Meu site", True): 60, ("Violão", True): 60}


def test_moving_the_first_one_after_the_second_keeps_both(client, two):
    a, b = two
    assert own(client, b, "20:00", "21:00").status_code == 201
    task = next(t for t in client.get(f"/api/day/{DAY}").json()["tasks"] if t["title"] == "Meu site")["id"]
    assert client.put(f"/api/tasks/{task}", json={"item_id": a, "time": "21:00", "end": "21:30"}).status_code == 200
    assert plans(client)[0] == {("Meu site", True): 30, ("Violão", True): 60}


def test_switching_from_the_running_project_still_works(client, work, clock):
    clock("20:00")
    b = item(client, plan(client, name="Outros"), title="Violão", personal=True)["id"]
    tap(client, "personal", "18:00", work["me"]["id"])
    r = own(client, b, "18:30", "19:00")
    assert r.status_code == 422 and "em andamento" in r.json()["detail"]
    assert own(client, b, "19:00").status_code == 201
    assert plans(client)[0] == {("Meu site", True): 60, ("Violão", True): 60}


def test_project_inside_the_pause_of_another(client, work, clock):
    clock("21:00")
    b = item(client, plan(client, name="Outros"), title="Violão", personal=True)["id"]
    me = work["me"]["id"]
    tap(client, "personal", "18:00", me), tap(client, "personal_pause", "18:30"), tap(client, "personal", "19:30", me), tap(client, "personal_stop", "20:00")
    assert own(client, b, "18:45", "19:30").status_code == 201
    assert own(client, b, "18:40", "19:45").status_code == 422
    assert plans(client)[0] == {("Meu site", True): 60, ("Violão", True): 45}


def test_project_closed_by_the_next_one_can_be_edited_without_an_end(client, work, clock):
    clock("20:00")
    b = item(client, plan(client, name="Outros"), title="Violão", personal=True)["id"]
    me = work["me"]["id"]
    tap(client, "personal", "17:00", me), tap(client, "personal", "18:00", b), tap(client, "personal_stop", "19:00")
    task = client.get(f"/api/day/{DAY}").json()["tasks"][0]["id"]
    edit = lambda start: client.put(f"/api/tasks/{task}", json={"item_id": me, "time": start, "end": None}).status_code
    assert edit("17:30") == 200 and plans(client)[0] == {("Meu site", True): 30, ("Violão", True): 60}
    assert edit("18:30") == 422


def test_planner_gets_hours_by_week_month_and_year(client, other, work, clock):
    """Dezembro de 2026: dia 1 é terça; a semana de hoje vai de 21 a 27."""
    for day, plan_id, stop in (("2026-11-30", "a", "09:00"), ("2026-12-01", "a", "10:00"), (DAY, "b", "11:00")):
        clock("23:00", day)
        tap(client, "play", "08:00", work[plan_id]["id"], day)
        tap(client, "company", "08:00", work[plan_id]["id"], day)
        tap(client, "stop_end", stop, day=day)
    tap(client, "personal", "20:00", work["me"]["id"]); tap(client, "personal_stop", "20:30")

    def spent(c=client, y=2026):
        return {k: {(p["title"], p["personal"]): p["seconds"] // 60 for p in v} for k, v in year(c, y)["ponto"].get("work", {}).items()}
    me = {("Meu site", True): 30}
    assert spent() == {"week": {("Curso", False): 180, **me}, "month": {("Relatório", False): 120, ("Curso", False): 180, **me},
                       "year": {("Relatório", False): 180, ("Curso", False): 180, **me}}
    # os mesmos números de Relatórios
    assert spent()["month"] == plans(client, "2026-12-01", "2026-12-31")[0]
    # outro ano não tem semana nem mês em andamento
    assert spent(y=2025) == {} == spent(other)
    clock("10:00", "2027-01-02")
    assert list(spent()) == ["year"] and spent(y=2027) == {}
