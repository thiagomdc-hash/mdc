"""As quatro situações do plano. "Parcial" saiu na 1.7.26 e virou Andamento."""
import json
import sqlite3

from tests.planner.test_api import API, item, ok, plan, year


def the_item(c):
    return year(c)["plans"][0]["items"][0]


def test_partial_from_an_old_screen_or_backup_becomes_doing(client, other):
    p = plan(client)
    i = item(client, p, status="partial")
    assert i["status"] == "doing"
    body = {"title": i["title"], "status": "partial"}
    assert ok(client.put(f"{API}/plan-items/{i['id']}", json=body))["status"] == "doing"
    data = ok(client.get(f"{API}/export"))
    data["plans"][0]["items"][0]["status"] = "partial"
    ok(other.post(f"{API}/import", json=data))
    assert the_item(other)["status"] == "doing"
    assert client.put(f"{API}/plan-items/{i['id']}", json={**body, "status": "nada"}).status_code == 422


def test_old_database_is_converted_once_with_the_waiting_suggestions(main, client):
    from app import agents, planner
    p = plan(client)
    i, done = item(client, p), item(client, p, title="Pronto", status="done")
    with sqlite3.connect(main.DB_PATH) as conn:
        conn.execute("UPDATE planner_plan_items SET status = 'partial' WHERE id = ?", (i["id"],))
        conn.execute("INSERT INTO agent_suggestions (owner, agent_id, action, target, changes, before, kind, title, rows, created_at) "
                     "VALUES ('google:conta@example.com', 1, 'item.edit', ?, ?, ?, 'Mudar plano', 'x', '[]', '2026-12-24')",
                     (i["id"], json.dumps({"status": "stopped"}), json.dumps({"status": "partial"})))
    with sqlite3.connect(main.DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        for _ in range(2):
            planner.init(conn)
            agents.init(conn)
        assert json.loads(conn.execute("SELECT before FROM agent_suggestions").fetchone()[0]) == {"status": "doing"}
    assert [x["status"] for x in year(client)["plans"][0]["items"]] == ["doing", done["status"]]
