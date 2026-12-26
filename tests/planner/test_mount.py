import sqlite3

from fastapi.testclient import TestClient

PONTO_TABLES = ("daily_sessions", "time_events", "sync_conflicts", "settings", "holidays", "invited_emails")


def snapshot(path):
    conn = sqlite3.connect(path)
    schema = conn.execute(
        "SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'planner%' "
        "AND name NOT LIKE 'sqlite_autoindex_planner%' ORDER BY name").fetchall()
    rows = {t: conn.execute(f"SELECT * FROM {t}").fetchall() for t in PONTO_TABLES}
    conn.close()
    return schema, rows


def test_requires_login(main, client):
    assert TestClient(main.app).get("/api/planner/today").status_code == 401
    assert client.get("/api/planner/today").json() == {"today": "2026-12-24"}


def test_existing_db_untouched(main, client):
    client.post("/api/action/play")
    client.put("/api/settings", json={"lunch_goal_minutes": 45})
    client.post("/api/holidays", json={"date": "2026-10-28", "name": "Local"}, headers={"Authorization": "Bearer tok"})
    with main.db() as conn:  # banco como o da versão anterior: sem nada do Planner
        for (name,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'planner%'").fetchall():
            conn.execute("PRAGMA foreign_keys = OFF")
            conn.execute(f"DROP TABLE {name}")
    before = snapshot(main.DB_PATH)
    assert before[1]["time_events"] and before[1]["settings"] and before[1]["holidays"]
    main.init_db()
    assert snapshot(main.DB_PATH) == before
    main.init_db()
    assert snapshot(main.DB_PATH) == before


def test_backup_has_planner(main, tmp_path):
    r = TestClient(main.app).get("/api/backup", headers={"Authorization": "Bearer tok"})
    assert r.status_code == 200
    (tmp_path / "copia.db").write_bytes(r.content)
    names = {n for (n,) in sqlite3.connect(tmp_path / "copia.db").execute("SELECT name FROM sqlite_master")}
    assert {"planner_events", "planner_plan_items", "planner_plan_subitems", "daily_sessions"} <= names


def test_static_after_api(client):
    r = client.get("/api/planner/nada")
    assert r.status_code == 404 and r.headers["content-type"].startswith("application/json")
