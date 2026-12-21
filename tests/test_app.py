import importlib
import os
from datetime import datetime

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "ponto.db"))
    monkeypatch.setenv("APP_PIN", "1234")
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


def test_pin_login_cookie(client):
    c = TestClient(client.m.app)
    assert c.post("/api/login", json={"pin": "0000"}).status_code == 401
    assert c.post("/api/login", json={"pin": "1234"}).status_code == 200
    assert c.get("/api/status").status_code == 200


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
    c = TestClient(m.app, follow_redirects=False)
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
    assert client.get("/api/auth/config").json() == {"pin": True, "google": True}


def test_google_login_ok(client):
    c, r, seen = _google_flow(client)
    assert r.status_code == 303 and r.headers["location"] == "/"
    assert seen["verifier"]
    assert c.get("/api/status").status_code == 200
    assert c.get("/api/me").json() == {"via": "google", "email": "eu@example.com"}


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


def test_google_session_revoked_when_email_removed(client):
    c, r, _ = _google_flow(client)
    assert c.get("/api/status").status_code == 200
    client.m.ALLOWED_EMAILS.discard("eu@example.com")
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
