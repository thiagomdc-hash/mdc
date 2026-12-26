"""Datas que se repetem todo ano (aniversários) e a aprovação de várias sugestões de uma vez."""
import sqlite3
from datetime import date

from app.planner.rules import occurrences
from app.planner.schema import init
from app.planner.store import Store, days_off

from .test_agents import agent, call, make  # noqa: F401 (agent é fixture)
from .test_api import API, event, ok, year
from .test_suggestions import approve, key, pending, propose, refused, undo  # noqa: F401 (key é fixture)


def spans(c, y):
    return [(e["title"], e["start"], e["end"]) for e in year(c, y)["events"]]


def test_occurrences():
    assert occurrences("2026-05-10", "2026-05-10", "2025-01-01", "2028-12-31") == [(f"{y}-05-10",) * 2 for y in (2026, 2027, 2028)]
    assert occurrences("2024-02-29", "2024-02-29", "2025-01-01", "2028-12-31") == [(d, d) for d in ("2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29")]
    # um período que vira o ano aparece nos dois
    assert occurrences("2026-12-30", "2027-01-02", "2028-01-01", "2028-12-31") == [("2027-12-30", "2028-01-02"), ("2028-12-30", "2029-01-02")]
    assert occurrences("2026-05-10", "2026-05-10", "2027-05-11", "2027-12-31") == []


def test_every_year(client):
    e = event(client, title="Aniversário da Ana", start="2026-05-10", end="2026-05-10", yearly=True)
    event(client, title="Uma vez", start="2026-06-01", end="2026-06-01")
    assert spans(client, 2025) == [] and len(spans(client, 2026)) == 2
    assert spans(client, 2030) == [("Aniversário da Ana", "2030-05-10", "2030-05-10")]
    got = year(client, 2030)["events"][0]
    assert got["id"] == e["id"] and got["yearly"] is True and got["first"] == {"start": "2026-05-10", "end": "2026-05-10"}
    # quem não envia o campo (app antigo no aparelho) mantém a repetição
    body = {"title": "Ana", "start": "2026-05-11", "end": "2026-05-11"}
    ok(client.put(f"{API}/events/{e['id']}", json=body))
    assert spans(client, 2031) == [("Ana", "2031-05-11", "2031-05-11")]
    assert client.put(f"{API}/events/{e['id']}", json={**body, "end": "2027-05-11"}).status_code == 422
    ok(client.put(f"{API}/events/{e['id']}", json={**body, "yearly": False}))
    assert spans(client, 2031) == []


def test_year_that_starts_in_another_month(client):
    ok(client.put(f"{API}/settings", json={"first_month": 7, "week_start": 0}))
    event(client, title="Ana", start="2020-02-10", end="2020-02-10", yearly=True)
    assert [s for _, s, _ in spans(client, 2026)] == ["2026-02-10", "2027-02-10"]


def test_yearly_day_off(client):
    event(client, title="Folga", start="2024-12-31", end="2024-12-31", yearly=True, no_target=True)
    from app import main
    with main.db() as conn:
        owner = conn.execute("SELECT owner FROM planner_events").fetchone()[0]
        assert days_off(conn, owner, date(2026, 12, 1), date(2027, 12, 31)) == {"2026-12-31": "Folga", "2027-12-31": "Folga"}


def test_file_and_old_database(client, other):
    event(client, title="Ana", start="2026-05-10", end="2026-05-10", yearly=True)
    data = ok(client.get(f"{API}/export"))
    assert data["events"][0]["yearly"] is True and data["events"][0]["start"] == "2026-05-10"
    ok(other.post(f"{API}/import", json=data))
    assert spans(other, 2029) == [("Ana", "2029-05-10", "2029-05-10")]


def test_type_enters_once():
    conn = sqlite3.connect(":memory:"); conn.row_factory = sqlite3.Row
    conn.execute("CREATE TABLE holidays (date TEXT, name TEXT)")
    init(conn); store = Store(conn, "google:conta@example.com")
    conn.execute("DELETE FROM planner_types WHERE name = 'Aniversário'"); conn.execute("ALTER TABLE planner_events DROP COLUMN yearly")
    init(conn)
    assert [t["name"] for t in store.types()][-1] == "Aniversário"
    store.delete_type(store.types()[-1]["id"]); init(conn)
    assert "Aniversário" not in [t["name"] for t in store.types()], "quem excluiu não o recebe de volta"


def test_agent_birthday(client, agent, key):
    n = propose(agent, key, "propor_nova_data", titulo="Ana", inicio="2026-05-10", tipo="Aniversário")
    assert [r["new"] for r in pending(client)[0]["rows"]] == ["10/05/2026", "todo ano", "Aniversário", "Certo"]
    approve(client, n)
    got = call(agent, key, "consultar_datas", inicio="2028-01-01", fim="2028-12-31")["structuredContent"]["datas"]
    assert [(d["titulo"], d["inicio"], d["recorrencia"], d["tipo"]) for d in got] == [("Ana", "2028-05-10", "anual", "Aniversário")]
    # muda pelo dia que viu em 2028; a primeira vez continua em 2026
    n = propose(agent, key, "propor_mudar_data", id=got[0]["id"], inicio="2028-05-12")
    approve(client, n)
    assert spans(client, 2026) == [("Ana", "2026-05-12", "2026-05-12")]
    undo(client, n)
    assert spans(client, 2027) == [("Ana", "2027-05-10", "2027-05-10")]
    approve(client, propose(agent, key, "propor_mudar_data", id=got[0]["id"], recorrencia="nenhuma"))
    assert spans(client, 2027) == []
    assert "recorrencia" in refused(agent, key, "propor_nova_data", titulo="X", inicio="2026-05-10", recorrencia="mensal")


def test_approve_many(client, agent, key):
    ids = [propose(agent, key, "propor_nova_data", titulo=f"Pessoa {n}", inicio=f"2026-03-{n + 1:02}", tipo="Aniversário") for n in range(29)]
    e = event(client, title="Mudou")
    bad = propose(agent, key, "propor_mudar_data", id=e["id"], titulo="Novo")
    ok(client.put(f"{API}/events/{e['id']}", json={"title": "Outro", "start": e["start"], "end": e["end"]}))
    out = ok(client.post("/api/agents/suggestions/approve", json={"ids": [*ids[:5], bad, *ids[5:], 9999]}))
    assert out["approved"] == ids and [f["id"] for f in out["failed"]] == [bad, 9999] and "mudou" in out["failed"][0]["message"]
    assert [p["id"] for p in pending(client)] == [bad]
    assert len(spans(client, 2027)) == 29
    undo(client, ids[0]); assert len(spans(client, 2027)) == 28


def test_approve_many_is_per_person(client, other, agent, key):
    n = propose(agent, key, "propor_nova_data", titulo="Ana", inicio="2026-05-10")
    assert ok(other.post("/api/agents/suggestions/approve", json={"ids": [n]}))["approved"] == []
    assert len(pending(client)) == 1
