import sqlite3

import pytest

API = "/api/planner"
TYPES = [("Feriado", "#a84a39"), ("Férias", "#111111"), ("Passeio", "#4b678c"), ("Prazo", "#a57d2f"),
         ("Visita", "#43766c"), ("Facultativo", "#847060"), ("Aniversário", "#a3557a")]
COLORS = ["#7a5577", "#2f7480", "#73753a", "#a3557a", "#6a63a0", "#7d5f48", "#4a4a46"]


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def year(c, y=2026):
    return ok(c.get(f"{API}/year/{y}"))


def event(c, **kw):
    body = {"title": "Consulta", "start": "2026-03-10", "end": "2026-03-10", **kw}
    return ok(c.post(f"{API}/events", json=body), 201)


def plan(c, y=2026, name="Estudos", **kw):
    return ok(c.post(f"{API}/plans", json={"year": y, "name": name, **kw}), 201)


def item(c, p, **kw):
    return ok(c.post(f"{API}/plans/{p['id']}/items", json={"title": "Curso", **kw}), 201)


def sub(c, i, code=201, **kw):
    return ok(c.post(f"{API}/plan-items/{i['id']}/subitems", json={"title": "Aula", **kw}), code)


def items(c, y=2026):
    return [i for p in year(c, y)["plans"] for i in p["items"]]


def test_new_account(client):
    y = year(client)
    assert [(t["name"], t["color"]) for t in y["types"]] == TYPES
    assert [t["kind"] for t in y["types"]] == ["holiday", None, None, None, None, "optional", None]
    assert y["events"] == y["plans"] == y["work_periods"] == [] and y["can_carry"] is False
    assert y["settings"] == {"first_month": 1, "week_start": 0}
    assert (y["year"], y["today"], y["start"], y["end"]) == (2026, "2026-12-24", "2026-01-01", "2026-12-31")
    ok(client.delete(f"{API}/types/{y['types'][2]['id']}"))
    assert "Passeio" not in [t["name"] for t in year(client)["types"]]


def test_event_in_both_years(client):
    e = event(client, title="Viagem", start="2026-12-28", end="2027-01-05", note="de carro", status="ok")
    for y in (2026, 2027):
        assert year(client, y)["events"] == [e]
    assert year(client, 2025)["events"] == []


def test_first_month_window(client):
    assert ok(client.put(f"{API}/settings", json={"first_month": 4, "week_start": 1})) == {"first_month": 4, "week_start": 1}
    event(client, title="Na janela", start="2027-03-31", end="2027-03-31")
    event(client, title="No ano civil", start="2026-01-02", end="2026-01-02")
    event(client, title="Fora", start="2027-04-01", end="2027-04-01")
    y = year(client)
    assert (y["start"], y["end"]) == ("2026-04-01", "2027-03-31")
    assert [e["title"] for e in y["events"]] == ["No ano civil", "Na janela"]


@pytest.mark.parametrize("bad", [
    {"start": "2026-03-11"}, {"title": "   "}, {"title": "x" * 121}, {"note": "x" * 301}, {"status": "talvez"},
    {"end": "2026-02-30"}, {"start": 20000}, {"start": "0001-01-01"}, {"end": "9999-12-31"},
])
def test_validation(client, bad):
    body = {"title": "Consulta", "start": "2026-03-10", "end": "2026-03-10", **bad}
    assert client.post(f"{API}/events", json=body).status_code == 422
    assert year(client)["events"] == []


def test_validation_others(client):
    assert client.post(f"{API}/types", json={"name": "Novo", "color": "red"}).status_code == 422
    for y in (1969, 2101):
        assert client.get(f"{API}/year/{y}").status_code == 422
    assert client.put(f"{API}/settings", json={"first_month": 13, "week_start": 0}).status_code == 422


def test_edit_event(client):
    e = event(client)
    t = year(client)["types"][4]["id"]
    new = ok(client.put(f"{API}/events/{e['id']}", json={"title": " Dentista ", "start": "2026-03-10", "end": "2026-03-12", "type_id": t}))
    assert new == {"id": e["id"], "title": "Dentista", "note": "", "type_id": t, "start": "2026-03-10", "end": "2026-03-12", "status": "tbd", "no_target": False, "yearly": False}
    ok(client.delete(f"{API}/events/{e['id']}"))
    assert year(client)["events"] == [] and client.delete(f"{API}/events/{e['id']}").status_code == 404


def test_delete_type(client):
    types = {t["name"]: t["id"] for t in year(client)["types"]}
    e = event(client, type_id=types["Visita"])
    ok(client.delete(f"{API}/types/{types['Visita']}"))
    assert year(client)["events"][0]["type_id"] is None
    for name in ("Feriado", "Facultativo"):
        assert client.delete(f"{API}/types/{types[name]}").status_code == 409
    # desfazer: o tipo volta e as datas também
    t = ok(client.post(f"{API}/types", json={"name": "Visita", "color": "#43766c", "event_ids": [e["id"]]}), 201)
    assert year(client)["events"][0]["type_id"] == t["id"]


def test_ponto_holiday(client):
    body = {"name": "2º semestre", "start": "2026-06-29", "end": "2026-12-03"}
    assert ok(client.post(f"{API}/work-periods", json=body), 201)["business_days"] == 110
    before = {h["date"]: h for h in year(client)["holidays"]}
    assert before["2026-02-17"]["kind"] == "optional" and before["2026-12-25"]["kind"] == "holiday"
    assert "2027-12-25" in before and "2028-01-01" not in before
    ok(client.post("/api/holidays", json={"date": "2026-10-28", "name": "Dia do servidor"}, headers={"Authorization": "Bearer tok"}), 201)
    ok(client.post("/api/holidays", json={"date": "2026-02-17", "name": "Carnaval na firma"}, headers={"Authorization": "Bearer tok"}), 201)
    y = year(client)
    after = {h["date"]: h for h in y["holidays"]}
    assert after["2026-10-28"] == {"date": "2026-10-28", "name": "Dia do servidor", "kind": "holiday"}
    assert after["2026-02-17"] == {"date": "2026-02-17", "name": "Carnaval na firma", "kind": "holiday"}
    assert y["work_periods"][0]["business_days"] == 109
    assert len(client.get("/api/holidays").json()) == 2  # o Ponto não ganha os calculados


def test_work_periods(client):
    w = ok(client.post(f"{API}/work-periods", json={"name": "Obra", "start": "2026-12-31", "end": "2027-01-04"}), 201)
    assert w["business_days"] == 2 and year(client, 2027)["work_periods"] == [w]
    w2 = ok(client.put(f"{API}/work-periods/{w['id']}", json={"name": "Obra", "start": "2026-12-01", "end": "2026-12-31"}))
    assert w2["business_days"] == 22 and year(client, 2027)["work_periods"] == []
    ok(client.delete(f"{API}/work-periods/{w['id']}"))
    assert year(client)["work_periods"] == []


def test_carry(client):
    p, feita = plan(client), plan(client, name="Feita")
    for s in ("done", "doing", "stopped"):
        item(client, p, title=s, status=s, start="2026-02-01", end="2026-03-01")
    item(client, feita, status="done")
    before = year(client)
    assert year(client, 2027)["can_carry"] is True and before["can_carry"] is False
    made = ok(client.post(f"{API}/plans/carry", json={"year": 2027}), 201)
    y = year(client, 2027)
    assert made == y["plans"] and [c["name"] for c in made] == ["Estudos"] and y["can_carry"] is False
    assert [(i["title"], i["status"], i["start"], i["end"]) for i in made[0]["items"]] == [
        ("doing", "doing", None, None), ("stopped", "stopped", None, None)]
    assert year(client) == before
    assert client.post(f"{API}/plans/carry", json={"year": 2027}).status_code == 409


def test_delete_plan_removes_items(client, main):
    p = plan(client)
    i = item(client, p, start="2026-02-01", end="2026-03-01")
    sub(client, i)
    old = year(client)["plans"][0]
    ok(client.delete(f"{API}/plans/{p['id']}"))
    with main.db() as conn:
        assert [conn.execute(f"SELECT COUNT(*) FROM planner_plan_{t}").fetchone()[0] for t in ("items", "subitems")] == [0, 0]
    # desfazer devolve tudo de uma vez
    again = ok(client.post(f"{API}/plans", json={"year": 2026, **old}), 201)

    def strip(x):
        return {k: [strip(s) for s in v] if isinstance(v, list) else v for k, v in x.items() if k != "id"}
    assert strip(again) == strip(old)


def test_item_dates(client):
    p = plan(client)
    a = item(client, p, start="2026-02-01", end="2026-03-01")
    assert (items(client)[0]["start"], items(client)[0]["end"]) == ("2026-02-01", "2026-03-01")
    assert item(client, p, end="2026-05-05")["start"] == "2026-05-05"
    assert item(client, p, start="2026-05-05")["end"] == "2026-05-05"
    b = item(client, p)
    assert b["start"] is None and b["end"] is None
    r = client.put(f"{API}/plan-items/{a['id']}", json={"title": "Curso", "start": "2026-03-02", "end": "2026-03-01"})
    assert r.status_code == 422 and items(client)[0] == a


@pytest.fixture()
def dated(client):
    return item(client, plan(client), title="Loja", start="2026-08-10", end="2026-12-28")


def test_subitem_inside_item(client, dated):
    s = sub(client, dated, start="2026-08-10", end="2026-12-28")
    for bad in ({"start": "2026-08-09", "end": "2026-09-01"}, {"start": "2026-12-01", "end": "2026-12-29"}):
        assert client.post(f"{API}/plan-items/{dated['id']}/subitems", json={"title": "Fora", **bad}).status_code == 422
        assert client.put(f"{API}/plan-subitems/{s['id']}", json={"title": "Fora", **bad}).status_code == 422
    free = item(client, {"id": year(client)["plans"][0]["id"]}, title="Livre")
    assert client.post(f"{API}/plan-items/{free['id']}/subitems", json={"title": "X", "start": "2026-08-10"}).status_code == 422
    assert client.put(f"{API}/plan-items/{dated['id']}", json={"title": "Loja"}).status_code == 422
    assert ok(client.put(f"{API}/plan-subitems/{s['id']}", json={"title": "Aula 2", "done": True})) == {
        "id": s["id"], "title": "Aula 2", "start": None, "end": None, "done": True, "note": "", "checks": []}
    ok(client.delete(f"{API}/plan-subitems/{s['id']}"))
    assert items(client)[0]["subitems"] == []


def test_item_cannot_shrink(client, dated):
    sub(client, dated, title="Montar a loja", start="2026-10-01", end="2026-11-20")
    before = items(client)
    r = client.put(f"{API}/plan-items/{dated['id']}", json={"title": "Loja", "start": "2026-08-10", "end": "2026-11-19"})
    assert r.status_code == 422 and "Montar a loja" in r.json()["detail"]
    assert items(client) == before


def test_subitem_checks_and_note(client, dated):
    checks = [{"text": " Ligar ", "done": True}, {"text": "Assinar"}]
    want = [{"text": "Ligar", "done": True}, {"text": "Assinar", "done": False}]
    s = sub(client, dated, note=" Ver taxa ", checks=checks)
    assert (s["note"], s["checks"]) == ("Ver taxa", want)
    kept = ok(client.put(f"{API}/plan-subitems/{s['id']}", json={"title": "Aula", "done": True}))  # quem não envia não apaga
    assert (kept["done"], kept["note"], kept["checks"]) == (True, "Ver taxa", want)
    assert ok(client.put(f"{API}/plan-subitems/{s['id']}", json={"title": "Aula", "note": "", "checks": []}))["checks"] == []
    for bad in ({"checks": [{"text": " "}]}, {"checks": [{"text": "x" * 201}]}, {"checks": [{"text": "x"}] * 101}, {"note": "x" * 2001}):
        assert client.put(f"{API}/plan-subitems/{s['id']}", json={"title": "Aula", **bad}).status_code == 422
    ok(client.put(f"{API}/plan-subitems/{s['id']}", json={"title": "Aula", "note": "n", "checks": checks}))
    new = ok(client.post(f"{API}/plans/carry", json={"year": 2027}), 201)[0]["items"][0]["subitems"][0]
    assert (new["note"], new["checks"]) == ("n", want[1:])  # para o ano novo vai só o que falta


def test_old_database_gains_columns():
    from app.planner import schema
    conn = sqlite3.connect(":memory:")
    conn.executescript(schema.SCHEMA)
    conn.execute("ALTER TABLE planner_plan_subitems DROP COLUMN note")
    conn.execute("ALTER TABLE planner_plan_subitems DROP COLUMN checks")
    conn.execute("ALTER TABLE planner_events DROP COLUMN no_target")
    conn.execute("INSERT INTO planner_events (owner, title, start_date, end_date) VALUES ('a', 'Férias', '2026-01-01', '2026-01-02')")
    conn.execute("INSERT INTO planner_plan_subitems (owner, item_id, title) VALUES ('a', 1, 'antigo')")
    schema.init(conn)
    schema.init(conn)
    assert conn.execute("SELECT title, note, checks FROM planner_plan_subitems").fetchall() == [("antigo", "", "[]")]
    assert conn.execute("SELECT title, no_target FROM planner_events").fetchall() == [("Férias", 0)]


def test_shift_subitems(client, dated):
    sub(client, dated, start="2026-08-10", end="2026-08-31", done=True)
    sub(client, dated, start="2026-12-18", end="2026-12-28")
    sub(client, dated)
    body = {"title": "Loja", "start": "2026-08-24", "end": "2027-01-11", "shift_subitems": True}
    new = ok(client.put(f"{API}/plan-items/{dated['id']}", json=body))
    assert [(s["start"], s["end"]) for s in new["subitems"]] == [
        ("2026-08-24", "2026-09-14"), ("2027-01-01", "2027-01-11"), (None, None)]
    assert items(client) == [new]


def test_shift_past_limit(client, dated):
    sub(client, dated, start="2026-12-18", end="2026-12-28")
    before = items(client)
    body = {"title": "Loja", "start": "2026-08-24", "end": "2026-12-28", "shift_subitems": True}
    assert client.put(f"{API}/plan-items/{dated['id']}", json=body).status_code == 422
    assert items(client) == before


def test_subitems_follow_item(client, other, dated):
    done = sub(client, dated, title="feito", done=True)
    sub(client, dated, title="falta", start="2026-09-01", end="2026-09-02")
    assert other.put(f"{API}/plan-subitems/{done['id']}", json={"title": "x"}).status_code == 404
    assert other.post(f"{API}/plan-items/{dated['id']}/subitems", json={"title": "x"}).status_code == 404
    carried = ok(client.post(f"{API}/plans/carry", json={"year": 2027}), 201)[0]["items"][0]
    assert [(s["title"], s["start"], s["done"]) for s in carried["subitems"]] == [("falta", None, False)]
    ok(client.delete(f"{API}/plan-items/{dated['id']}"))
    assert client.delete(f"{API}/plan-subitems/{done['id']}").status_code == 404


def test_move_and_order(client):
    a, b = plan(client), plan(client, name="Lazer")
    x, y, z = (item(client, a, title=t) for t in "xyz")
    w = item(client, b, title="w")
    ok(client.put(f"{API}/plan-items/{z['id']}", json={"title": "z", "position": 0}))
    assert [i["title"] for i in items(client)] == ["z", "x", "y", "w"]
    ok(client.put(f"{API}/plan-items/{x['id']}", json={"title": "x", "plan_id": b["id"]}))
    assert [[i["title"] for i in p["items"]] for p in year(client)["plans"]] == [["z", "y"], ["w", "x"]]
    p27 = plan(client, 2027)
    assert client.put(f"{API}/plan-items/{w['id']}", json={"title": "w", "plan_id": p27["id"]}).status_code == 422


def test_category_color(client):
    made = [plan(client, name=str(n)) for n in range(8)]
    assert [p["color"] for p in made] == COLORS + [COLORS[0]]
    assert client.post(f"{API}/plans", json={"year": 2026, "name": "x", "color": "azul"}).status_code == 422
    assert plan(client, name="Livre", color="#12ab56")["color"] == "#12ab56"
    c = ok(client.put(f"{API}/plans/{made[1]['id']}", json={"name": "Trocada", "color": COLORS[5]}))
    assert (c["name"], c["color"]) == ("Trocada", COLORS[5])
    item(client, made[1])
    assert ok(client.post(f"{API}/plans/carry", json={"year": 2027}), 201)[0]["color"] == COLORS[5]


def test_duplicate_names(client):
    p, q = plan(client), plan(client, name="Lazer")
    assert client.post(f"{API}/plans", json={"year": 2026, "name": " Estudos "}).status_code == 409
    assert client.put(f"{API}/plans/{q['id']}", json={"name": "Estudos"}).status_code == 409
    plan(client, 2027)
    assert client.post(f"{API}/types", json={"name": "Visita", "color": "#111111"}).status_code == 409
    assert len(year(client)["plans"]) == 2 and p["id"] != q["id"]


def test_isolation(client, other):
    t = ok(client.post(f"{API}/types", json={"name": "Meu", "color": "#123456"}), 201)
    e, p = event(client, type_id=t["id"]), plan(client)
    i = item(client, p)
    w = ok(client.post(f"{API}/work-periods", json={"name": "Obra", "start": "2026-01-01", "end": "2026-02-01"}), 201)
    dates = {"start": "2026-01-01", "end": "2026-01-02"}
    mine = other.post(f"{API}/plans", json={"year": 2026, "name": "Dela"}).json()
    hers = ok(other.post(f"{API}/plans/{mine['id']}/items", json={"title": "Item"}), 201)
    for path, body in ((f"events/{e['id']}", {"title": "x", **dates}), (f"types/{t['id']}", {"name": "x", "color": "#000000"}),
                       (f"work-periods/{w['id']}", {"name": "x", **dates}), (f"plans/{p['id']}", {"name": "x"}),
                       (f"plan-items/{i['id']}", {"title": "x"}), (f"plan-items/{hers['id']}", {"title": "x", "plan_id": p["id"]})):
        assert other.put(f"{API}/{path}", json=body).status_code == 404, path
        if path != f"plan-items/{hers['id']}":
            assert other.delete(f"{API}/{path}").status_code == 404, path
    assert other.post(f"{API}/events", json={"title": "x", "type_id": t["id"], **dates}).status_code == 404
    assert other.post(f"{API}/plans/{p['id']}/items", json={"title": "x"}).status_code == 404
    assert other.post(f"{API}/types", json={"name": "y", "color": "#000000", "event_ids": [e["id"]]}).status_code == 404
    y, x = year(other), ok(other.get(f"{API}/export"))
    assert [c["name"] for c in y["plans"]] == ["Dela"] and y["events"] == [] and y["work_periods"] == []
    assert "Meu" not in [k["name"] for k in y["types"] + x["types"]] and x["events"] == [] and len(x["plans"]) == 1
    assert year(client)["events"] == [e]


def fill(c):
    ids = {t["name"]: t["id"] for t in year(c)["types"]}
    ok(c.delete(f"{API}/types/{ids['Passeio']}"))
    ok(c.put(f"{API}/types/{ids['Visita']}", json={"name": "Visita", "color": "#010203"}))
    t = ok(c.post(f"{API}/types", json={"name": "Show", "color": "#0a0b0c"}), 201)
    ok(c.put(f"{API}/settings", json={"first_month": 2, "week_start": 1}))
    event(c, title="Show na praça", type_id=t["id"], note="19h", status="unsure")
    event(c, title="Sem tipo", start="2027-05-01", end="2027-05-03")
    ok(c.post(f"{API}/work-periods", json={"name": "Obra", "start": "2026-01-01", "end": "2026-02-01"}), 201)
    p = plan(c, color=COLORS[3])
    i = item(c, p, note="online", status="partial", start="2026-08-10", end="2026-12-28")
    sub(c, i, start="2026-09-01", end="2026-09-02", done=True)
    sub(c, i, title="Outra", note="Ver taxa", checks=[{"text": "Ligar", "done": True}, {"text": "Assinar"}])
    plan(c, 2027, "Lazer")


def test_export_import_roundtrip(client, other):
    fill(client)
    data = ok(client.get(f"{API}/export"))
    assert data["version"] == 1 and data["events"][0]["type"] == "Show" and "id" not in str(data)
    assert ok(other.post(f"{API}/import", json=data)) == {"events": 2, "plans": 2, "items": 1}
    assert ok(other.get(f"{API}/export")) == data


def test_import_is_atomic(client, other):
    fill(client)
    data = ok(client.get(f"{API}/export"))
    before = year(other), year(other, 2027)
    broken = [
        {**data, "plans": data["plans"] + [{"year": 2027, "name": "Lazer"}]},                # repetida, só o banco percebe
        {**data, "events": data["events"] + [{"title": "x", "start": "2026-01-02", "end": "2026-01-01"}]},
        {**data, "events": data["events"] + [{"title": "x", "start": "2026-01-02", "end": "2026-01-02", "type": "Não existe"}]},
        {**data, "version": 2},
    ]
    for body in broken:
        r = other.post(f"{API}/import", json=body)
        assert r.status_code == 422, r.text
        assert (year(other), year(other, 2027)) == before


def test_import_requires_empty(client, other):
    data = ok(client.get(f"{API}/export"))
    event(other)
    assert other.post(f"{API}/import", json=data).status_code == 409


def test_offline_punches_unaffected(client):
    """As rotas do Ponto com nomes parecidos seguem sendo as do Ponto."""
    assert "weekday_targets" in client.get("/api/settings").json()
    assert client.get("/api/holidays").json() == []


def test_deadline_in_next_year(client):
    p = plan(client, name="Curso")
    item(client, p, title="Vira o ano", start="2026-12-01", end="2027-03-31")
    item(client, p, title="Só 2026", start="2026-02-01", end="2026-02-10")
    assert year(client)["other_plans"] == []
    y = year(client, 2027)
    assert y["plans"] == [] and y["can_carry"]
    assert [(o["name"], o["year"], [i["title"] for i in o["items"]]) for o in y["other_plans"]] == [("Curso", 2026, ["Vira o ano"])]
    assert year(client, 2028)["other_plans"] == []


def test_a_repeated_request_is_not_saved_twice(client, other):
    key = lambda k: {"Idempotency-Key": k}
    p = plan(client)
    it = item(client, p)
    for path, body, count in (
            ("events", {"title": "Teste", "start": "2026-12-26", "end": "2026-12-26"}, lambda y: len(y["events"])),
            ("types", {"name": "Prova", "color": "#123456"}, lambda y: len(y["types"])),
            ("work-periods", {"name": "Obra", "start": "2026-12-01", "end": "2026-12-05"}, lambda y: len(y["work_periods"])),
            ("plans", {"year": 2026, "name": "Casa"}, lambda y: len(y["plans"])),
            (f"plans/{p['id']}/items", {"title": "Item"}, lambda y: len(y["plans"][0]["items"])),
            (f"plan-items/{it['id']}/subitems", {"title": "Sub"}, lambda y: len(y["plans"][0]["items"][0]["subitems"])),
            ("routines", {"name": "Correr", "color": "#123456", "goal": 3, "minutes": 60, "prefer": "any"}, lambda y: len(y["routines"]))):
        before = count(year(client))
        first, again = (client.post(f"{API}/{path}", json=body, headers=key(f"k-{path}")) for _ in range(2))
        assert first.status_code == again.status_code == 201 and first.json() == again.json(), path
        assert count(year(client)) == before + 1, path
    data = {"version": 1, "events": [{"title": "Importada", "start": "2026-12-26", "end": "2026-12-26"}]}
    first, again = (other.post(f"{API}/import", json=data, headers=key("imp")) for _ in range(2))
    assert first.status_code == again.status_code == 200 and first.json() == again.json()
    # a chave é de quem enviou, e sem ela nada muda
    body = {"title": "Teste", "start": "2026-12-26", "end": "2026-12-26"}
    ok(other.post(f"{API}/events", json=body, headers=key("k-events")), 201)
    assert [e["title"] for e in year(other)["events"]] == ["Importada", "Teste"]
    ok(client.post(f"{API}/events", json=body), 201), ok(client.post(f"{API}/events", json=body), 201)
    assert len(year(client)["events"]) == 3
    # um pedido recusado não guarda a chave
    assert client.post(f"{API}/events", json={**body, "type_id": 999999}, headers=key("ruim")).status_code == 404
    ok(client.post(f"{API}/events", json=body, headers=key("ruim")), 201)
