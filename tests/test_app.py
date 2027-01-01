import importlib
import json
import os
import sqlite3
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

LEGACY_SCHEMA = """
CREATE TABLE daily_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_date TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','working','paused','closed')),
    tag TEXT, note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE time_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES daily_sessions(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN ('start','pause','resume','stop')),
    ts TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'web', note TEXT,
    original_ts TEXT, edited_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
"""


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "ponto.db"))
    monkeypatch.setenv("API_TOKEN", "tok")
    monkeypatch.setenv("STATUS_TOKEN", "ro")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "secret")
    monkeypatch.setenv("ALLOWED_EMAILS", "Eu@Example.com, outro@example.com")
    monkeypatch.setenv("PUBLIC_URL", "https://ponto.test")
    monkeypatch.setenv("ALERT_CHECK_SECONDS", "0")
    import app.main as m
    m = importlib.reload(m)
    clock = {"now": datetime(2026, 12, 14, 8, 0, 0)}  # segunda-feira
    monkeypatch.setattr(m, "now_local", lambda: clock["now"])
    with TestClient(m.app) as c:
        c.headers["Authorization"] = "Bearer tok"
        c.clock = clock
        c.m = m
        yield c


def at(c, hh, mm, ss=0, day=14):
    c.clock["now"] = datetime(2026, 12, day, hh, mm, ss)


def test_auth_required(client):
    r = client.get("/api/status", headers={"Authorization": ""})
    assert r.status_code == 401
    assert client.get("/api/status?token=tok", headers={"Authorization": ""}).status_code == 200


def test_there_is_no_pin_login(client, monkeypatch):
    monkeypatch.setenv("APP_PIN", "1234")  # sobrou nas variáveis do servidor: não vale mais
    m = importlib.reload(client.m)
    c = TestClient(m.app)
    assert c.post("/api/login", json={"pin": "1234"}).status_code == 405
    c.cookies.set(m.COOKIE_NAME, m.make_session_cookie("pin"))  # quem tinha entrado por ele sai
    assert c.get("/api/status").status_code == 401


@pytest.mark.parametrize("widget,admins,owner", [
    ("", "eu@example.com", "google:eu@example.com"), ("pin", "Eu@Example.com", "google:eu@example.com"),  # a conta do PIN não abre mais
    ("", "eu@example.com,outro@example.com", "pin"), ("", "", "pin"), ("google:outro@example.com", "eu@example.com", "google:outro@example.com"),
])
def test_widgets_use_the_admin_account(client, monkeypatch, widget, admins, owner):
    monkeypatch.setenv("WIDGET_OWNER", widget), monkeypatch.setenv("ADMIN_EMAILS", admins)
    assert importlib.reload(client.m).WIDGET_OWNER == owner


def test_full_day_flow(client):
    at(client, 8, 0)
    assert client.post("/api/action/play").json()["state"] == "working"
    at(client, 12, 0)
    assert client.post("/api/action/pause").json()["state"] == "paused"
    at(client, 13, 0)
    r = client.post("/api/action/play").json()
    assert r["state"] == "working"
    assert r["worked"] == "04:00" and r["pause"] == "01:00"
    assert r["expected_exit"] == "17:00"
    at(client, 17, 30)
    # trava: stop sem confirmação não grava nada
    r = client.post("/api/action/stop")
    assert r.status_code == 409 and r.json()["needs_confirmation"]
    r = client.post("/api/action/stop?mode=end").json()
    assert r["state"] == "closed"
    assert r["worked"] == "08:30" and r["balance"] == "+00:30"


def test_stop_as_pause(client):
    at(client, 9, 0)
    client.post("/api/action/play")
    at(client, 10, 0)
    assert client.post("/api/action/stop?mode=pause").json()["state"] == "paused"


def test_invalid_actions(client):
    assert client.post("/api/action/pause").status_code == 409
    client.post("/api/action/play")
    assert client.post("/api/action/play").status_code == 409


def test_forecast_with_lunch(client):
    at(client, 8, 0)
    client.post("/api/action/play")
    at(client, 10, 0)
    s = client.get("/api/status").json()
    assert s["expected_exit"] == "16:00"
    assert s["expected_exit_with_lunch"] == "17:00"


def test_manual_edit_and_validation(client):
    at(client, 18, 0)
    day = "2026-12-14"
    client.post(f"/api/day/{day}/events", json={"event_type": "start", "time": "08:00"})
    r = client.post(f"/api/day/{day}/events", json={"event_type": "stop", "time": "17:00", "note": "esqueci"})
    assert r.status_code == 201 and r.json()["state"] == "closed"
    # sequência inválida
    bad = client.post(f"/api/day/{day}/events", json={"event_type": "resume", "time": "07:00"})
    assert bad.status_code == 422
    ev = r.json()["events"][0]
    r = client.patch(f"/api/events/{ev['id']}", json={"time": "07:30", "note": "chegada cedo"}).json()
    assert r["worked_hms"] == "09:30:00"
    assert r["events"][0]["original_ts"] == "2026-12-14T08:00:00"


def test_clear_day(client):
    at(client, 18, 0)
    day = "2026-12-14"
    client.post(f"/api/day/{day}/events", json={"event_type": "start", "time": "08:00"})
    client.post(f"/api/day/{day}/events", json={"event_type": "pause", "time": "12:00"})
    client.post(f"/api/day/{day}/events", json={"event_type": "resume", "time": "13:00"})
    # apagar o 'start' sozinho deixaria o 'pause' órfão
    evs = client.get(f"/api/day/{day}").json()["events"]
    start_id = next(e["id"] for e in evs if e["event_type"] == "start")
    assert client.delete(f"/api/events/{start_id}").status_code == 422
    # limpar o dia apaga tudo de uma vez, sem erro
    r = client.delete(f"/api/day/{day}/events")
    assert r.status_code == 200
    body = r.json()
    assert body["events"] == []
    assert body["state"] == "idle"
    # dia sem sessão criada ainda também funciona (sem erro)
    assert client.delete("/api/day/2026-12-20/events").status_code == 200


def test_report_weekend_holiday_and_csv(client):
    client.post("/api/holidays", json={"date": "2026-12-15", "name": "Feriado local"})
    at(client, 18, 0, day=16)
    for d in ("2026-12-14", "2026-12-15"):
        client.post(f"/api/day/{d}/events", json={"event_type": "start", "time": "08:00"})
        client.post(f"/api/day/{d}/events", json={"event_type": "stop", "time": "17:00"})
    rep = client.get("/api/report?start=2026-12-14&end=2026-12-20").json()
    days = {d["date"]: d for d in rep["days"]}
    assert days["2026-12-15"]["holiday"] == "Feriado local"
    assert days["2026-12-19"]["is_weekend"]
    # seg +1h, ter feriado +9h, qua 0 trabalhado -8h, futuro ignorado
    assert rep["summary"]["bank"] == "+02:00"
    assert rep["summary"]["days_above_target"] == 1
    csv = client.get("/api/export/csv?month=2026-12")
    assert csv.status_code == 200
    text = csv.content.decode("utf-8-sig")
    assert "Feriado: Feriado local" in text and "14/12/2026" in text


def test_settings_and_backup(client):
    r = client.put("/api/settings", json={"weekday_targets": [360] * 5 + [0, 0], "tags": ["A", " "]})
    assert r.json()["weekday_targets"][0] == 360 and r.json()["tags"] == ["A"]
    b = client.get("/api/backup")
    assert b.status_code == 200 and b.content[:15] == b"SQLite format 3"


def test_alert_long_pause(client):
    client.put("/api/settings", json={"pause_alert_minutes": 30})
    at(client, 8, 0)
    client.post("/api/action/play")
    at(client, 9, 0)
    client.post("/api/action/pause")
    at(client, 9, 45)
    assert any("Pausa" in a for a in client.get("/api/status").json()["alerts"])


def test_plain_and_status_token(client):
    at(client, 8, 0)
    r = client.post("/api/action/play?plain=1")
    assert r.headers["content-type"].startswith("text/plain") and "Trabalhando" in r.text
    assert client.post("/api/action/play?plain=1").text.startswith("⚠")
    anon = {"Authorization": ""}
    assert client.get("/api/status?token=ro", headers=anon).status_code == 200
    assert client.post("/api/action/pause?token=ro", headers=anon).status_code == 401


def _google_flow(client, claims_override=None, tamper_state=False):
    import time, urllib.parse
    m = client.m
    c = TestClient(m.app, base_url="https://ponto.test", follow_redirects=False)
    r = c.get("/api/auth/google/login")
    assert r.status_code == 302
    q = urllib.parse.parse_qs(urllib.parse.urlparse(r.headers["location"]).query)
    assert q["redirect_uri"] == ["https://ponto.test/api/auth/google/callback"]
    assert q["code_challenge_method"] == ["S256"] and "nonce" in q
    claims = {"iss": "https://accounts.google.com", "aud": m.GOOGLE_CLIENT_ID, "exp": time.time() + 300,
              "nonce": q["nonce"][0], "email": "eu@example.com", "email_verified": True}
    claims.update(claims_override or {})
    seen = {}

    def fake_exchange(code, verifier, redirect_uri):
        seen["verifier"] = verifier
        return claims

    m.google_exchange_code = fake_exchange
    state = "x" if tamper_state else q["state"][0]
    return c, c.get(f"/api/auth/google/callback?code=abc&state={state}"), seen


def test_auth_config(client):
    assert client.get("/api/auth/config").json() == {"google": True}


def test_google_login_ok(client):
    c, r, seen = _google_flow(client)
    assert r.status_code == 303 and r.headers["location"] == "/"
    assert seen["verifier"]
    assert c.get("/api/status").status_code == 200
    assert c.get("/api/me").json() == {
        "via": "google", "email": "eu@example.com", "owner": "google:eu@example.com", "admin": False, "holidays": False,
    }


def test_google_login_rejections(client):
    _, r, _ = _google_flow(client, {"email": "intruso@example.com"})
    assert r.headers["location"] == "/?auth_error=email"
    _, r, _ = _google_flow(client, {"email_verified": False})
    assert r.headers["location"] == "/?auth_error=email"
    _, r, _ = _google_flow(client, {"aud": "outro-app"})
    assert r.headers["location"] == "/?auth_error=token"
    _, r, _ = _google_flow(client, {"nonce": "errado"})
    assert r.headers["location"] == "/?auth_error=token"
    c, r, _ = _google_flow(client, tamper_state=True)
    assert r.headers["location"] == "/?auth_error=state"
    assert c.get("/api/status").status_code == 401


def _invite(m, email, by="env:ALLOWED_EMAILS"):
    with m.db() as conn:
        conn.execute(
            "INSERT INTO invited_emails (email, invited_by, created_at) VALUES (?, ?, ?) "
            "ON CONFLICT(email) DO NOTHING",
            (email, by, m.fmt_ts(m.now_local())),
        )


def test_google_session_revoked_when_email_removed(client):
    c, r, _ = _google_flow(client)
    assert c.get("/api/status").status_code == 200
    with client.m.db() as conn:
        conn.execute("DELETE FROM invited_emails WHERE email = ?", ("eu@example.com",))
    assert c.get("/api/status").status_code == 401


def _sync(client, *items):
    evs = [{"client_id": cid, "action": a, "ts": ts} for cid, a, ts in items]
    return client.post("/api/sync", json={"events": evs}).json()


def test_sync_offline_day(client):
    at(client, 18, 0)
    r = _sync(client,
              ("c-0000001", "play", "2026-12-14T08:00:00"),
              ("c-0000002", "pause", "2026-12-14T12:00:00"),
              ("c-0000003", "play", "2026-12-14T13:00:00"),
              ("c-0000004", "stop_end", "2026-12-14T17:00:00"))
    assert [x["status"] for x in r["results"]] == ["applied"] * 4
    assert [x["event_type"] for x in r["results"]] == ["start", "pause", "resume", "stop"]
    assert r["status"]["worked_hms"] == "08:00:00" and r["status"]["state"] == "closed"
    assert all(e["source"] == "offline" for e in r["status"]["events"])


def test_sync_is_idempotent(client):
    at(client, 10, 0)
    item = ("c-dup00001", "play", "2026-12-14T08:00:00")
    assert _sync(client, item)["results"][0]["status"] == "applied"
    assert _sync(client, item)["results"][0]["status"] == "duplicate"
    assert len(client.get("/api/day/2026-12-14").json()["events"]) == 1


def test_sync_merges_with_online_events(client):
    # online: início 08:00 pelo widget; offline: pausa 12:00 e retorno 13:00 enviados depois
    at(client, 8, 0)
    client.post("/api/action/play")
    at(client, 14, 0)
    r = _sync(client, ("c-mrg00001", "pause", "2026-12-14T12:00:00"),
              ("c-mrg00002", "play", "2026-12-14T13:00:00"))
    assert [x["status"] for x in r["results"]] == ["applied", "applied"]
    assert r["status"]["worked_hms"] == "05:00:00" and r["status"]["pause_hms"] == "01:00:00"


def test_sync_conflict_is_kept_for_review(client):
    at(client, 10, 0)
    r = _sync(client, ("c-cfl00001", "pause", "2026-12-14T09:00:00"))  # pausa sem ter iniciado
    assert r["results"][0]["status"] == "conflict"
    conflicts = client.get("/api/conflicts").json()
    assert len(conflicts) == 1 and "não iniciada" in conflicts[0]["reason"]
    # reenvio não duplica
    assert _sync(client, ("c-cfl00001", "pause", "2026-12-14T09:00:00"))["results"][0]["status"] == "conflict"
    client.post(f"/api/conflicts/{conflicts[0]['id']}/dismiss")
    assert client.get("/api/conflicts").json() == []


def test_sync_across_midnight_and_future_clock(client):
    at(client, 0, 30, day=15)
    r = _sync(client, ("c-mid00001", "play", "2026-12-14T22:00:00"),
              ("c-mid00002", "stop_end", "2026-12-15T00:20:00"))
    assert [x["status"] for x in r["results"]] == ["applied", "applied"]
    assert client.get("/api/day/2026-12-14").json()["worked_hms"] == "02:20:00"
    # relógio do aparelho adiantado: horário limitado a "agora"
    r = _sync(client, ("c-fut00001", "play", "2026-12-15T09:00:00"))
    assert r["results"][0]["ts"] == "2026-12-15T00:30:00"


def test_invite_flow_allows_new_email(client):
    """Um e-mail não convidado é recusado; depois de um admin convidá-lo pela
    API de usuários, ele consegue entrar e só enxerga os próprios dados."""
    _, r0, _ = _google_flow(client, {"email": "novo@gmail.com"})
    assert r0.headers["location"] == "/?auth_error=email"

    # eu@example.com está em ALLOWED_EMAILS (seed inicial), mas não é admin
    eu, _, _ = _google_flow(client)
    assert eu.post("/api/users", json={"email": "novo@gmail.com"}).status_code == 403

    client.m.ADMIN_EMAILS.add("eu@example.com")
    r = eu.post("/api/users", json={"email": " Novo@Gmail.com "})
    assert r.status_code == 201
    users = {u["email"]: u for u in eu.get("/api/users").json()}
    assert users["novo@gmail.com"]["invited_by"] == "eu@example.com"
    assert users["eu@example.com"]["admin"] is True

    novo, r2, _ = _google_flow(client, {"email": "novo@gmail.com"})
    assert r2.status_code == 303 and r2.headers["location"] == "/"
    assert novo.get("/api/status").status_code == 200

    # e-mail não verificado continua recusado mesmo depois de convidado
    _, r3, _ = _google_flow(client, {"email": "outro@gmail.com", "email_verified": False})
    assert r3.headers["location"] == "/?auth_error=email"

    # admin pode remover o convite; sessão cai na próxima checagem
    assert eu.delete("/api/users/novo@gmail.com").status_code == 200
    assert novo.get("/api/status").status_code == 401

    # mas não pode remover um admin por essa rota
    assert eu.delete("/api/users/eu@example.com").status_code == 400


def test_each_user_has_separate_records(client):
    """Cada conta (widget ou Google) deve ter seus próprios dias, eventos e
    configurações — regressão do bug em que todo mundo compartilhava o mesmo
    registro global de ponto."""
    _invite(client.m, "alice@example.com")
    _invite(client.m, "bob@example.com")

    # dono do token de API (widget) cai no WIDGET_OWNER == 'pin' por padrão
    at(client, 8, 0)
    assert client.post("/api/action/play").json()["state"] == "working"

    alice, _, _ = _google_flow(client, {"email": "alice@example.com"})
    bob, _, _ = _google_flow(client, {"email": "bob@example.com"})

    # Alice bate o ponto; Bob, que acabou de logar, não deve ver nada disso
    assert alice.post("/api/action/play").json()["state"] == "working"
    assert bob.get("/api/status").json()["state"] == "idle"

    today = "2026-12-14"
    assert len(alice.get(f"/api/day/{today}").json()["events"]) == 1
    assert len(bob.get(f"/api/day/{today}").json()["events"]) == 0
    assert len(client.get(f"/api/day/{today}").json()["events"]) == 1  # dono 'pin', via token

    # configurações (ex.: etiquetas) também são por conta
    alice.put("/api/settings", json={"tags": ["SoAlice"]})
    assert alice.get("/api/settings").json()["tags"] == ["SoAlice"]
    assert bob.get("/api/settings").json()["tags"] != ["SoAlice"]

    # Bob não consegue editar nem apagar um evento que é da Alice
    ev_id = alice.get(f"/api/day/{today}").json()["events"][0]["id"]
    assert bob.patch(f"/api/events/{ev_id}", json={"note": "indevido"}).status_code == 404
    assert bob.delete(f"/api/events/{ev_id}").status_code == 404
    # mas a própria Alice consegue
    assert alice.patch(f"/api/events/{ev_id}", json={"note": "ok"}).status_code == 200


def test_migration_from_legacy_db_allows_new_events(tmp_path, monkeypatch):
    """Reproduz o bug de produção: banco antigo (sem coluna owner) migra e, em
    seguida, uma ação real (iniciar o dia) precisa funcionar sem erro 500."""
    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(db_path)
    conn.executescript(LEGACY_SCHEMA)
    now = datetime(2026, 12, 14, 8, 0, 0).isoformat()
    conn.execute(
        "INSERT INTO daily_sessions (work_date, status, created_at, updated_at) VALUES (?,?,?,?)",
        ("2026-12-10", "closed", now, now),
    )
    sid = conn.execute("SELECT id FROM daily_sessions").fetchone()[0]
    conn.execute(
        "INSERT INTO time_events (session_id, event_type, ts, source, created_at) VALUES (?,?,?,?,?)",
        (sid, "start", now, "web", now),
    )
    conn.commit()
    conn.close()

    monkeypatch.setenv("DB_PATH", str(db_path))
    monkeypatch.setenv("API_TOKEN", "tok")
    monkeypatch.setenv("STATUS_TOKEN", "ro")
    monkeypatch.setenv("ALERT_CHECK_SECONDS", "0")
    import app.main as m
    m = importlib.reload(m)
    with TestClient(m.app) as c:
        c.headers["Authorization"] = "Bearer tok"
        # dado antigo preservado sob o dono 'pin'
        day = c.get("/api/day/2026-12-10").json()
        assert day["state"] == "working"  # 1 start sem stop
        assert len(day["events"]) == 1
        # a parte que quebrava em produção: gravar um evento NOVO após a migração
        r = c.post("/api/action/play")
        assert r.status_code == 200, r.text
        assert r.json()["state"] == "working"


def test_repair_already_migrated_but_broken_db(tmp_path, monkeypatch):
    """Simula um banco já migrado (tem a coluna owner) mas que ficou com a FK de
    time_events apontando para a tabela antiga já removida — exatamente o estado
    em que o banco de produção ficou após o primeiro deploy da migração."""
    db_path = tmp_path / "broken.db"
    conn = sqlite3.connect(db_path)
    conn.executescript("""
        CREATE TABLE daily_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner TEXT NOT NULL DEFAULT 'pin',
            work_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','working','paused','closed')),
            tag TEXT, note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            UNIQUE (owner, work_date)
        );
        CREATE TABLE daily_sessions_old (id INTEGER PRIMARY KEY);
        CREATE TABLE time_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL REFERENCES daily_sessions_old(id) ON DELETE CASCADE,
            event_type TEXT NOT NULL CHECK (event_type IN ('start','pause','resume','stop')),
            ts TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'web', note TEXT,
            original_ts TEXT, edited_at TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE settings (owner TEXT NOT NULL DEFAULT 'pin', key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (owner, key));
        CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
    """)
    now = datetime(2026, 12, 14, 8, 0, 0).isoformat()
    conn.execute(
        "INSERT INTO daily_sessions (owner, work_date, status, created_at, updated_at) VALUES (?,?,?,?,?)",
        ("pin", "2026-12-10", "closed", now, now),
    )
    sid = conn.execute("SELECT id FROM daily_sessions").fetchone()[0]
    conn.execute(
        "INSERT INTO time_events (session_id, event_type, ts, source, created_at) VALUES (?,?,?,?,?)",
        (sid, "start", now, "web", now),
    )
    conn.execute("DROP TABLE daily_sessions_old")
    conn.commit()
    conn.close()

    monkeypatch.setenv("DB_PATH", str(db_path))
    monkeypatch.setenv("API_TOKEN", "tok")
    monkeypatch.setenv("STATUS_TOKEN", "ro")
    monkeypatch.setenv("ALERT_CHECK_SECONDS", "0")
    import app.main as m
    m = importlib.reload(m)
    with TestClient(m.app) as c:
        c.headers["Authorization"] = "Bearer tok"
        day = c.get("/api/day/2026-12-10").json()
        assert len(day["events"]) == 1  # evento antigo preservado
        r = c.post("/api/action/play")
        assert r.status_code == 200, r.text
        assert r.json()["state"] == "working"


def test_backup_requires_admin(client):
    """/api/backup devolve o banco inteiro (todos os usuários) — não pode ser
    liberado para qualquer login web comum, só para quem está em ADMIN_EMAILS
    (ou para o token de API, usado no backup automatizado via cron)."""
    assert client.get("/api/backup").status_code == 200  # token de API: continua liberado

    alice, _, _ = _google_flow(client, {"email": "eu@example.com"})  # está em ALLOWED_EMAILS, mas não é admin
    assert alice.get("/api/backup").status_code == 403

    client.m.ADMIN_EMAILS.add("eu@example.com")
    assert alice.get("/api/backup").status_code == 200


def test_is_safe_webhook_url(client):
    m = client.m
    assert m._is_safe_webhook_url("http://1.1.1.1/x") is True
    assert m._is_safe_webhook_url("https://1.1.1.1/x") is True
    assert m._is_safe_webhook_url("http://127.0.0.1/x") is False
    assert m._is_safe_webhook_url("http://10.0.0.5/x") is False
    assert m._is_safe_webhook_url("http://169.254.169.254/x") is False  # metadata cloud
    assert m._is_safe_webhook_url("http://[::1]/x") is False
    assert m._is_safe_webhook_url("ftp://1.1.1.1/x") is False
    assert m._is_safe_webhook_url("http:///x") is False


def test_settings_rejects_ssrf_webhook(client):
    r = client.put("/api/settings", json={"webhook_url": "http://127.0.0.1:9000/hook"})
    assert r.status_code == 422
    r = client.put("/api/settings", json={"webhook_url": "http://169.254.169.254/latest/meta-data"})
    assert r.status_code == 422


def test_bar_colors(client):
    assert client.get("/api/settings").json()["bar_colors"] == {}
    mine = {"met": "#4b678c", "below": "#d3aa7f", "today": "#edc662", "personal": "#7a5577"}
    assert client.put("/api/settings", json={"bar_colors": mine}).json()["bar_colors"] == mine
    assert client.get("/api/settings").json()["bar_colors"] == mine
    for bad in ({"met": "red"}, {"met": "#fff"}, {"met": "#4b678c;color:red"}, {"met": "#4b678c\n"}, {"other": "#4b678c"}):
        assert client.put("/api/settings", json={"bar_colors": bad}).status_code == 422, bad
    assert client.put("/api/settings", json={"bar_colors": {}}).json()["bar_colors"] == {}


def test_csv_export_escapes_formula_injection(client):
    at(client, 8, 0)
    client.patch("/api/day/2026-12-14", json={"tag": "=cmd|'/c calc'!A1"})
    r = client.get("/api/export/csv?month=2026-12")
    text = r.content.decode("utf-8-sig")
    assert "'=cmd|'/c calc'!A1" in text
    assert ";=cmd" not in text  # nunca sem o apóstrofo de escape na frente


def test_sync_is_scoped_per_user(client):
    """Marcações offline de uma conta Google não aparecem para o widget."""
    at(client, 10, 0)
    eu, _, _ = _google_flow(client)
    evs = [{"client_id": "g-0000001", "action": "play", "ts": "2026-12-14T08:00:00"}]
    r = eu.post("/api/sync", json={"events": evs}).json()
    assert r["results"][0]["status"] == "applied" and r["status"]["state"] == "working"
    assert client.get("/api/status").json()["state"] == "idle"
    # conflito de uma conta não aparece para a outra
    eu.post("/api/sync", json={"events": [{"client_id": "g-0000002", "action": "play", "ts": "2026-12-14T09:00:00"}]})
    assert len(eu.get("/api/conflicts").json()) == 1
    assert client.get("/api/conflicts").json() == []


def test_sync_immediate_tap_is_plain_web_event(client):
    at(client, 9, 0, 5)
    r = _sync(client, ("c-now00001", "play", "2026-12-14T09:00:00"))
    assert r["status"]["events"][0]["source"] == "web"


def test_health_reports_version_matching_frontend(client):
    import re, pathlib
    v = client.get("/api/health").json()["version"]
    js = (pathlib.Path(client.m.__file__).parent / "static" / "app.js").read_text()
    assert re.search(r'const APP_VERSION = "([^"]+)"', js).group(1) == v


def test_static_files_are_revalidated(client):
    for path in ("/", "/app.js", "/styles.css", "/outbox.js", "/sw.js"):
        assert client.get(path).headers["cache-control"] == "no-cache", path


# ---------------------------------------------------------------- falhas achadas na varredura (1.7.15)
def _ev(cid, action, ts, **extra):
    return {"client_id": cid, "action": action, "ts": ts, **extra}


def _send(client, *events):
    return client.post("/api/sync", json={"events": list(events)}).json()


def _friday_open(client):
    at(client, 8, 0, day=18)
    assert client.post("/api/action/play").status_code == 200
    at(client, 8, 0, day=21)  # segunda


@pytest.mark.parametrize("action", ["pause", "stop_end", "stop_pause"])
def test_forgotten_journey_asks_for_the_time(client, action):
    _friday_open(client)
    [r] = _send(client, _ev("esquecida-1", action, "2026-12-21T08:00:00"))["results"]
    assert r["status"] == "conflict" and "18/12" in r["reason"] and "ficou aberta" in r["reason"]
    r = client.post("/api/action/pause" if action == "pause" else f"/api/action/stop?mode={action[5:]}")
    assert r.status_code == 409 and "18/12" in r.json()["detail"]
    assert client.get("/api/day/2026-12-18").json()["state"] == "working"


def test_forgotten_journey_is_closed_with_the_informed_time(client):
    _friday_open(client)
    [r] = _send(client, _ev("esquecida-2", "stop_end", "2026-12-18T17:30:00", manual=True))["results"]
    assert r["status"] == "applied"
    p = client.get("/api/day/2026-12-18").json()
    assert (p["state"], p["worked_seconds"], p["events"][-1]["source"]) == ("closed", 9.5 * 3600, "manual")
    assert client.get("/api/status?full=1").json()["work_date"] == "2026-12-21"


def test_long_shift_can_be_closed_on_the_next_day(client):
    """Um plantão de 24 h existe: com a hora informada, o servidor aceita."""
    at(client, 8, 0)
    client.post("/api/action/play")
    at(client, 9, 0, day=15)
    [r] = _send(client, _ev("plantao-01", "stop_end", "2026-12-15T08:00:00", manual=True))["results"]
    assert r["status"] == "applied"
    assert client.get("/api/day/2026-12-14").json()["worked_seconds"] == 24 * 3600


@pytest.mark.parametrize("day", [15, 21])
def test_forgotten_journey_does_not_block_a_new_day(client, day):
    at(client, 8, 0)
    client.post("/api/action/play")
    at(client, 8, 5, day=day)
    assert client.post("/api/action/play?full=1").json()["work_date"] == f"2026-12-{day}"
    client.delete(f"/api/day/2026-12-{day}/events")
    [r] = _send(client, _ev("novo-dia-1", "play", f"2026-12-{day}T08:05:00"))["results"]
    assert (r["status"], r["event_type"]) == ("applied", "start")


def test_night_shift_still_closes_by_the_button(client):
    at(client, 22, 0)
    client.post("/api/action/play")
    at(client, 6, 0, day=15)
    assert client.post("/api/action/stop?mode=end&full=1").json()["worked_seconds"] == 8 * 3600


def _together(monkeypatch, client, *calls):
    """Faz os pedidos ao mesmo tempo, alargando a janela entre ler e gravar."""
    import time
    from concurrent.futures import ThreadPoolExecutor
    read = client.m.session_events

    def slow(*a):
        out = read(*a)
        time.sleep(0.05)
        return out
    monkeypatch.setattr(client.m, "session_events", slow)
    with ThreadPoolExecutor(len(calls)) as ex:
        out = [f.result() for f in [ex.submit(c) for c in calls]]
    monkeypatch.setattr(client.m, "session_events", read)
    return out


def test_two_simultaneous_starts_record_one(client, monkeypatch):
    client.patch("/api/day/2026-12-14", json={"note": "o dia já existe"})
    out = _together(monkeypatch, client, *[lambda: client.post("/api/action/play")] * 2)
    assert sorted(r.status_code for r in out) == [200, 409]
    assert [e["event_type"] for e in client.get("/api/day/2026-12-14").json()["events"]] == ["start"]


def test_same_queue_sent_twice_at_once(client, monkeypatch):
    body = {"events": [_ev("mesma-fila", "play", "2026-12-14T07:59:00")]}
    out = _together(monkeypatch, client, *[lambda: client.post("/api/sync", json=body)] * 2)
    assert [r.status_code for r in out] == [200, 200]
    assert sorted(r.json()["results"][0]["status"] for r in out) == ["applied", "duplicate"]
    assert client.get("/api/conflicts").json() == []


def test_sync_refuses_marks_of_another_account(client):
    out = _send(client, _ev("da-outra-01", "play", "2026-12-14T08:00:00", owner="google:outro@example.com"),
                _ev("da-outra-02", "company", "2026-12-14T08:00:00", owner="google:outro@example.com"))
    assert [r["status"] for r in out["results"]] == ["other", "other"]
    assert out["status"]["events"] == [] and out["status"]["tasks"] == [] and client.get("/api/conflicts").json() == []
    [r] = _send(client, _ev("minha-0001", "play", "2026-12-14T08:00:00", owner=client.get("/api/me").json()["owner"]))["results"]
    assert r["status"] == "applied"


def test_body_size_limit(client):
    big = b'{"pin":"' + b"9" * (2 << 20) + b'"}'
    assert client.post("/api/sync", content=big).status_code == 413

    def chunks():  # sem Content-Length
        for i in range(0, len(big), 65536):
            yield big[i:i + 65536]
    assert client.post("/api/sync", content=chunks()).status_code == 413
    r = client.post("/api/planner/import", content=b" " * (2 << 20) + b"{}", headers={"Content-Type": "application/json"})
    assert r.status_code == 422  # importar aceita arquivo maior; este só está vazio


def test_many_ranges_do_not_hold_the_server(client):
    import time
    ranges = "bytes=" + ",".join(f"{i * 2}-{i * 2}" for i in range(4000))
    begin = time.monotonic()
    client.get("/app.js", headers={"Range": ranges})
    assert time.monotonic() - begin < 0.4


# ---------------------------------------------------------------- 1.7.16
def _night(client):
    """20:00 de segunda às 02:00 de terça."""
    at(client, 20, 0)
    client.post("/api/action/play")
    at(client, 2, 0, day=15)
    client.post("/api/action/stop?mode=end")
    at(client, 12, 0, day=15)
    return client.get("/api/day/2026-12-14").json()["events"]


@pytest.mark.parametrize("time,expected", [("02:00:00", "2026-12-15T02:00:00"), ("02:10", "2026-12-15T02:10:00"),
                                           ("23:50", "2026-12-14T23:50:00"), ("00:00", "2026-12-15T00:00:00")])
def test_edit_event_after_midnight(client, time, expected):
    stop = _night(client)[-1]
    r = client.patch(f"/api/events/{stop['id']}", json={"event_type": "stop", "time": time, "note": "conferido"})
    assert r.status_code == 200, r.text
    assert (r.json()["events"][-1]["ts"], r.json()["events"][-1]["note"]) == (expected, "conferido")


def test_add_events_after_midnight(client):
    _night(client)
    for kind, time in (("pause", "00:30"), ("resume", "01:00")):
        r = client.post("/api/day/2026-12-14/events", json={"event_type": kind, "time": time})
        assert r.status_code == 201, r.text
    p = client.get("/api/day/2026-12-14").json()
    assert [e["ts"][8:16] for e in p["events"]] == ["14T20:00", "15T00:30", "15T01:00", "15T02:00"]
    assert p["worked_seconds"] == 5.5 * 3600


def test_edit_does_not_invent_a_long_shift(client):
    at(client, 8, 0)
    client.post("/api/action/play")
    at(client, 18, 0)
    client.post("/api/action/stop?mode=end")
    at(client, 12, 0, day=15)
    stop = client.get("/api/day/2026-12-14").json()["events"][-1]
    assert client.patch(f"/api/events/{stop['id']}", json={"time": "07:00"}).status_code == 422
    assert client.patch(f"/api/events/{stop['id']}", json={"time": "17:30"}).json()["worked_seconds"] == 9.5 * 3600


def test_add_plan_after_midnight(client):
    _night(client)
    assert client.post("/api/day/2026-12-14/tasks", json={"time": "01:00"}).status_code == 201
    assert [t["ts"] for t in client.get("/api/day/2026-12-14").json()["tasks"]] == ["2026-12-15T01:00:00"]


def test_new_targets_keep_the_past(client):
    at(client, 8, 0, day=10)
    client.post("/api/action/play")
    client.post("/api/action/stop?mode=end")
    at(client, 8, 0, day=16)

    def target(day):
        return client.get(f"/api/day/2026-12-{day}").json()["target_minutes"]
    six = [360] * 5 + [0, 0]
    s = client.put("/api/settings", json={"weekday_targets": six}).json()
    assert s["target_history"] == [{"until": "2026-12-15", "targets": [480] * 5 + [0, 0]}]
    assert [target(d) for d in (10, 15, 16, 17)] == [480, 480, 360, 360]
    days = client.get("/api/report?start=2026-12-15&end=2026-12-16").json()["days"]
    assert [d["target_minutes"] for d in days] == [480, 360]
    client.put("/api/settings", json={"weekday_targets": [300] * 5 + [0, 0]})  # corrigiu no mesmo dia
    assert [target(d) for d in (15, 16)] == [480, 300]
    at(client, 8, 0, day=18)
    client.put("/api/settings", json={"weekday_targets": six})
    assert [target(d) for d in (15, 16, 17, 18)] == [480, 300, 300, 360]
    client.put("/api/settings", json={"lunch_goal_minutes": 30})
    assert target(15) == 480
    assert client.put("/api/settings", json={"weekday_targets": six, "targets_for_past": True}).json()["target_history"] == []
    assert target(15) == 360


def test_first_targets_have_no_history(client):
    assert client.put("/api/settings", json={"weekday_targets": [360] * 7}).json()["target_history"] == []


def test_failed_webhook_is_told_and_retried(client, monkeypatch):
    calls, broken = [], [True]

    class Opener:
        @staticmethod
        def open(*a, **k):
            import io
            calls.append(a)
            if broken[0]:
                raise OSError("sem rede")
            return io.BytesIO(b"ok")
    monkeypatch.setattr(client.m, "_webhook_opener", Opener)
    monkeypatch.setattr(client.m, "_is_safe_webhook_url", lambda u: True)
    client.put("/api/settings", json={"webhook_url": "https://ntfy.sh/x"})
    r = client.post("/api/settings/test-webhook")
    assert r.status_code == 502 and "não chegou" in r.json()["detail"]
    client.post("/api/action/play")
    at(client, 9, 0)
    client.post("/api/action/pause")
    at(client, 12, 0)
    calls.clear()
    client.m.check_alerts_once()
    client.m.check_alerts_once()
    assert len(calls) == 2
    broken[0] = False
    client.m.check_alerts_once()
    client.m.check_alerts_once()
    assert len(calls) == 3
    assert client.post("/api/settings/test-webhook").json() == {"ok": True}


def test_only_admin_changes_holidays(client, monkeypatch):
    from fastapi.testclient import TestClient
    m = client.m
    monkeypatch.setattr(m, "ADMIN_EMAILS", {"adm@example.com"})
    monkeypatch.setattr(m, "session_subject", lambda c: c or None)
    status = {}
    for who in ("google:guest@example.com", "google:adm@example.com", "pin"):
        c = TestClient(m.app, cookies={m.COOKIE_NAME: f'"{who}"'})
        monkeypatch.setattr(m, "session_subject", lambda _c, who=who: who)
        r = c.post("/api/holidays", json={"date": "2026-12-22", "name": "Teste"})
        status[who] = (r.status_code, c.get("/api/me").json()["holidays"], c.get("/api/holidays").status_code, c.delete("/api/holidays/99").status_code)
    assert status == {"google:guest@example.com": (403, False, 200, 403), "google:adm@example.com": (201, True, 200, 200), "pin": (201, True, 200, 200)}


@pytest.mark.parametrize("method,url,body", [
    ("GET", "/api/export/csv?month=9999-12", None), ("GET", "/api/export/csv?month=0001-01", None),
    ("GET", "/api/report?start=0001-01-01&end=0001-01-02", None), ("GET", "/api/report?start=9999-12-30&end=9999-12-31", None),
    ("GET", "/api/day/20261224", None), ("GET", "/api/day/2026-W52-4", None), ("PATCH", "/api/day/9999-12-31", {"note": "x"}),
    ("DELETE", "/api/day/20261224/events", None), ("DELETE", "/api/events/99999999999999999999", None),
    ("DELETE", "/api/holidays/99999999999999999999", None), ("POST", "/api/holidays", {"date": "9999-12-31", "name": "x"}),
    ("POST", "/api/day/2026-12-10/events", {"event_type": "start", "time": "2020-01-01T08:00:00"}),
    ("POST", "/api/day/2026-12-10/events", {"event_type": "start", "time": "2026-12-10T08:00:00-05:00"}),
    ("POST", "/api/day/20261210/tasks", {"time": "08:00"}),
])
def test_odd_dates_are_refused_without_error(client, method, url, body):
    r = client.request(method, url, json=body)
    assert r.status_code == 422 and r.json()["detail"], r.text


def test_odd_text_and_sync_dates(client):
    head = {"Content-Type": "application/json"}
    assert client.patch("/api/day/2026-12-10", content='{"note":"\\ud800"}', headers=head).status_code == 422
    out = _send(client, _ev("antigo-001", "play", "0001-01-01T00:00:00"), _ev("antigo-002", "company", "9999-12-31T00:00:00"))
    assert [r["status"] for r in out["results"]] == ["invalid", "invalid"]


def test_daily_backup(client):
    import os
    import sqlite3
    m = client.m
    folder = m.BACKUP_DIR
    client.post("/api/action/play")
    for day in range(1, 21):
        at(client, 0, 5, day=day)
        m.daily_backup()
    at(client, 9, 0, day=20)
    assert m.daily_backup() is None  # uma por dia
    (folder / "meu-arquivo.db").write_text("não apagar")
    at(client, 0, 5, day=21)
    m.daily_backup()
    names = sorted(p.name for p in folder.iterdir())
    assert names == ["meu-arquivo.db"] + [f"orbita-2026-12-{d:02}.db" for d in range(8, 22)]
    with sqlite3.connect(folder / names[-1]) as conn:
        assert conn.execute("SELECT COUNT(*) FROM time_events").fetchone()[0] == 1
    got = client.get("/api/backups").json()
    assert got["keep"] == 14 and [f["name"] for f in got["files"]][0] == "orbita-2026-12-21.db" and len(got["files"]) == 14
    r = client.get("/api/backups/orbita-2026-12-21.db")
    assert r.status_code == 200 and r.content.startswith(b"SQLite format 3")
    assert client.get("/api/backups/meu-arquivo.db").status_code == 404
    assert client.get("/api/backups/orbita-2026-12-01.db").status_code == 404
    assert os.stat(folder / names[-1]).st_mode & 0o077 == 0


def test_backups_are_for_the_admin(client, monkeypatch):
    from fastapi.testclient import TestClient
    monkeypatch.setattr(client.m, "session_subject", lambda _c: "google:guest@example.com")
    guest = TestClient(client.m.app, cookies={client.m.COOKIE_NAME: "x"})
    assert guest.get("/api/backups").status_code == 403
    assert guest.get("/api/backups/orbita-2026-12-14.db").status_code == 403


# ---------------------------------------------------------------- falhas achadas na revisão (1.7.17)
def _emails(m):
    with m.db() as conn:
        return {r["email"] for r in conn.execute("SELECT email FROM invited_emails")}


def test_initial_guest_list_is_read_only_once(client):
    m = client.m
    assert _emails(m) == {"eu@example.com", "outro@example.com"}
    assert client.delete("/api/users/outro@example.com").status_code == 200
    m.init_db()  # o app reinicia
    assert _emails(m) == {"eu@example.com"}
    client.delete("/api/users/eu@example.com")
    m.init_db()
    assert _emails(m) == set()


def _as(client, monkeypatch, who):
    monkeypatch.setattr(client.m, "session_subject", lambda _c: who)
    return TestClient(client.m.app, cookies={client.m.COOKIE_NAME: "x"})


def test_server_webhook_is_not_given_to_guests(client, monkeypatch):
    m, url = client.m, "https://ntfy.sh/do-servidor"
    monkeypatch.setitem(m.DEFAULT_SETTINGS, "webhook_url", url)
    monkeypatch.setattr(m, "ADMIN_EMAILS", {"adm@example.com"})
    got = {who: _as(client, monkeypatch, who).get("/api/settings").json()["webhook_url"] for who in ("pin", "google:adm@example.com", "google:eu@example.com")}
    assert got == {"pin": url, "google:adm@example.com": url, "google:eu@example.com": ""}
    monkeypatch.setattr(m, "WIDGET_OWNER", "google:eu@example.com")  # a conta do widget é a de quem cuida do servidor
    guest = _as(client, monkeypatch, "google:eu@example.com")
    assert guest.get("/api/settings").json()["webhook_url"] == url
    assert guest.put("/api/settings", json={"webhook_url": ""}).json()["webhook_url"] == ""


def test_answers_say_which_account_they_are_for(client, monkeypatch):
    assert "owner" not in client.get("/api/status?full=1").json()  # chave do widget: não diz de quem é
    web = _as(client, monkeypatch, "google:eu@example.com")
    assert web.get("/api/status?full=1").json()["owner"] == "google:eu@example.com"
    r = web.post("/api/sync", json={"events": [_ev("de-outra-1", "play", "2026-12-14T08:00:00", owner="pin")]}).json()
    assert (r["owner"], r["results"][0]["status"]) == ("google:eu@example.com", "other")


def _friday_forgotten_and_monday(client):
    _friday_open(client)
    assert client.post("/api/action/play").status_code == 200  # pelo widget
    at(client, 9, 0, day=21)


def test_forgotten_journey_stays_out_of_the_hours(client):
    _friday_forgotten_and_monday(client)
    r = client.get("/api/report?start=2026-12-18&end=2026-12-21").json()
    days = {d["date"]: d for d in r["days"]}
    friday = days["2026-12-18"]
    assert (friday["missing_end"], friday["worked_seconds"], friday["balance_seconds"], friday["first_in"]) == (True, 0, 0, "08:00")
    assert not days["2026-12-21"]["missing_end"] and days["2026-12-21"]["worked_seconds"] == 3600
    s = r["summary"]
    assert (s["total_worked_seconds"], s["average_seconds"], s["days_worked"], s["bank_seconds"], s["missing_end"]) == (3600, 3600, 1, -7 * 3600, 1)
    p = client.get("/api/day/2026-12-18").json()
    assert (p["missing_end"], p["worked_seconds"], p["balance_seconds"], p["expected_exit"], p["next_start"]) == (True, 0, 0, None, "2026-12-21T08:00:00")
    csv = client.get("/api/export/csv?month=2026-12").content.decode("utf-8-sig")
    row = next(x for x in csv.splitlines() if x.startswith("18/12/2026"))
    assert "Falta o fim da jornada" in row and ";00:00;" in row
    year = client.get("/api/planner/year/2026").json()["ponto"]
    assert "2026-12-18" not in year["days"] and year["missing"] == ["2026-12-18"]
    # informado o fim, o dia volta às contas
    _send(client, _ev("fim-sexta-1", "stop_end", "2026-12-18T17:00:00", manual=True))
    d = client.get("/api/report?start=2026-12-18&end=2026-12-18").json()["days"][0]
    assert (d["missing_end"], d["worked_seconds"], d["balance_seconds"]) == (False, 9 * 3600, 3600)


def test_status_brings_the_forgotten_journey_behind_the_new_one(client):
    _friday_open(client)
    assert client.get("/api/status").json()["text"].startswith("Falta o fim da jornada de 18/12")
    client.post("/api/action/play")
    p = client.get("/api/status?full=1").json()
    assert (p["work_date"], p["unfinished"]["work_date"], p["unfinished"]["missing_end"]) == ("2026-12-21", "2026-12-18", True)
    r = _send(client, _ev("fim-sexta-2", "stop_end", "2026-12-18T17:00:00", manual=True))
    assert r["results"][0]["status"] == "applied" and r["status"]["unfinished"] is None


def test_version_change_keeps_a_fresh_copy(client):
    import sqlite3
    m = client.m
    m.BACKUP_DIR.mkdir(exist_ok=True)
    for f in m.BACKUP_DIR.iterdir():
        f.unlink()
    at(client, 0, 5)
    m.startup_backup()
    names = lambda: [f.name for f in m.backup_files()]
    assert names() == ["orbita-2026-12-14.db"]
    at(client, 9, 0)
    client.post("/api/action/play")
    m.startup_backup()
    assert names() == ["orbita-2026-12-14.db"]  # reiniciou na mesma versão
    m.APP_VERSION = "9.9.9"
    m.startup_backup()
    m.startup_backup()
    assert names() == ["orbita-2026-12-14-antes-9.9.9.db", "orbita-2026-12-14.db"]
    with sqlite3.connect(m.backup_files()[0]) as conn:
        assert conn.execute("SELECT COUNT(*) FROM time_events").fetchone()[0] == 1
    assert client.get("/api/backups/orbita-2026-12-14-antes-9.9.9.db").status_code == 200
    for day in range(15, 28):
        at(client, 0, 5, day=day)
        m.daily_backup()
    assert len({n[7:17] for n in names()}) == 14 and "orbita-2026-12-14.db" in names()  # guarda 14 dias, e não 14 arquivos
    at(client, 0, 5, day=28)
    m.daily_backup()
    assert not [n for n in names() if "2026-12-14" in n]


def test_portainer_stack_passes_every_documented_setting():
    import pathlib
    import re
    root = pathlib.Path(__file__).parent.parent
    documented = set(re.findall(r"^([A-Z_]+)=", (root / ".env.example").read_text(), re.M)) - {"DOMAIN"}
    passed = set(re.findall(r"^      ([A-Z_]+):", (root / "docker-compose.portainer.yml").read_text(), re.M))
    assert documented <= passed
