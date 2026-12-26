"""Proteções do Ponto: jornadas que se cruzam, chave de sessão, endereços de fora e contas removidas."""
import hashlib
import importlib
import pathlib
import re
import socket
import subprocess
import threading
import time

import pytest
from fastapi.testclient import TestClient

from .test_app import at, client  # noqa: F401

ROOT = pathlib.Path(__file__).parent.parent


# ---------------------------------------------------------------- jornadas
def _add(c, day, kind, clock):
    return c.post(f"/api/day/2026-12-{day}/events", json={"event_type": kind, "time": clock})


def _worked(c):
    return c.get("/api/report?start=2026-12-14&end=2026-12-15").json()["summary"]["total_worked"]


@pytest.fixture()
def night(client):  # noqa: F811
    """Turno de 14/12, das 20:00 às 02:00, e a jornada de 15/12 aberta às 08:00; agora são 12:00."""
    at(client, 12, 0, day=15)
    for day, kind, clock in ((14, "start", "20:00"), (14, "stop", "02:00"), (15, "start", "08:00")):
        assert _add(client, day, kind, clock).status_code == 201
    assert _worked(client) == "10:00"
    return client


def _event(c, day, kind):
    return next(e["id"] for e in c.get(f"/api/day/2026-12-{day}").json()["events"] if e["event_type"] == kind)


def test_editing_into_the_next_journey_is_refused(night):
    r = night.patch(f"/api/events/{_event(night, 14, 'stop')}", json={"time": "10:00"})
    assert r.status_code == 422 and "15/12" in r.json()["detail"]
    assert _worked(night) == "10:00"
    assert night.patch(f"/api/events/{_event(night, 14, 'stop')}", json={"time": "08:00"}).status_code == 200  # encostar pode


def test_adding_inside_another_journey_is_refused(client):  # noqa: F811
    at(client, 12, 0, day=15)
    _add(client, 14, "start", "20:00"), _add(client, 14, "stop", "02:00")
    r = _add(client, 15, "start", "01:00")
    assert r.status_code == 422 and "14/12" in r.json()["detail"]
    assert client.get("/api/day/2026-12-15").json()["events"] == []
    assert _add(client, 15, "start", "02:00").status_code == 201


def test_old_overlap_can_still_be_corrected(night):
    with night.m.db() as conn:
        conn.execute("UPDATE time_events SET ts = '2026-12-15T10:00:00' WHERE id = ?", (_event(night, 14, "stop"),))
    stop = _event(night, 14, "stop")
    assert night.patch(f"/api/events/{stop}", json={"note": "conferir"}).status_code == 200
    assert night.patch(f"/api/events/{stop}", json={"time": "09:00"}).status_code == 200  # diminui
    assert night.patch(f"/api/events/{stop}", json={"time": "09:30"}).status_code == 422  # aumenta


# ---------------------------------------------------------------- chave de sessão e valores de exemplo
def _main(monkeypatch, tmp_path, **env):
    for key in ("SECRET_KEY", "API_TOKEN", "APP_PIN"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("DB_PATH", str(tmp_path / "dados" / "ponto.db"))
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    import app.main as m
    return importlib.reload(m)


def test_without_secret_key_a_random_one_is_kept(monkeypatch, tmp_path):
    first = _main(monkeypatch, tmp_path).SECRET_KEY
    assert first != hashlib.sha256(b"ponto::").hexdigest() and len(first) >= 32
    assert _main(monkeypatch, tmp_path).SECRET_KEY == first  # reiniciar não derruba as sessões
    assert (tmp_path / "dados" / "secret.key").stat().st_mode & 0o077 == 0
    assert _main(monkeypatch, tmp_path / "outra").SECRET_KEY != first


def test_example_secrets_do_not_count(monkeypatch, tmp_path):
    text = (ROOT / ".env.example").read_text()
    example = {k: re.search(rf"^{k}=(.*)$", text, re.M)[1] for k in ("SECRET_KEY", "API_TOKEN", "APP_PIN")}
    m = _main(monkeypatch, tmp_path, **example)
    assert m.SECRET_KEY != example["SECRET_KEY"] and m.API_TOKEN == "" and m.APP_PIN == ""
    assert _main(monkeypatch, tmp_path, SECRET_KEY="minha").SECRET_KEY == "minha"


def test_installer_draws_the_pin():
    script = (ROOT / "deploy" / "oracle-cloud-init.sh").read_text()
    assert not re.search(r'^APP_PIN="?\d', script, re.M)
    draw = re.search(r'^if \[ "\$APP_PIN" = "auto" \].*?^fi$', script, re.M | re.S)[0]

    def pin(value):
        return subprocess.run(["bash", "-euo", "pipefail", "-c", f'APP_PIN="{value}"\n{draw}\necho "$APP_PIN"'], capture_output=True, text=True, check=True).stdout.strip()
    drawn = {pin("auto") for _ in range(5)}
    assert len(drawn) > 1 and all(re.fullmatch(r"\d{6}", p) for p in drawn)
    assert pin("9876") == "9876" and pin("") == ""


# ---------------------------------------------------------------- webhook
@pytest.fixture()
def server():
    """Um serviço em 127.0.0.1 que responde o que `talk(conexão)` mandar."""
    listener = socket.create_server(("127.0.0.1", 0))
    hits, plan = [], {}

    def run():
        while True:
            try:
                conn, _ = listener.accept()
            except OSError:
                return
            hits.append(conn.recv(65536))
            try:
                plan["talk"](conn)
            except OSError:
                pass
            conn.close()
    listener_thread = threading.Thread(target=run, daemon=True)

    class Server:
        seen = hits
        port = listener.getsockname()[1]

        @staticmethod
        def on(talk):
            plan["talk"] = talk
            listener_thread.start()
    yield Server
    listener.close()


def test_webhook_answer_is_not_read(client, server, monkeypatch):  # noqa: F811
    from app import outbound
    monkeypatch.setattr(outbound, "is_public_ip", lambda ip: True)
    sent = [0]

    def huge(conn):
        conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 60000000\r\n\r\n")
        for _ in range(60):
            sent[0] += conn.send(b"x" * 1_000_000)
    server.on(huge)
    assert client.m.send_webhook(f"http://127.0.0.1:{server.port}/", "ntfy", "t", "m", "k") == ""
    time.sleep(0.2)
    assert sent[0] < 20_000_000


def test_slow_webhook_has_a_total_limit(client, server, monkeypatch):  # noqa: F811
    from app import outbound
    monkeypatch.setattr(outbound, "is_public_ip", lambda ip: True)
    monkeypatch.setattr(client.m, "WEBHOOK_SECONDS", 0.5)

    def drip(conn):
        conn.sendall(b"HTTP/1.1 200 OK\r\nX: ")
        for _ in range(40):
            conn.sendall(b"x")
            time.sleep(0.1)
    server.on(drip)
    began = time.monotonic()
    assert client.m.send_webhook(f"http://127.0.0.1:{server.port}/", "ntfy", "t", "m", "k") == "o serviço não respondeu"
    assert time.monotonic() - began < 2


def test_name_that_changes_to_an_inside_address_is_not_reached(client, server, monkeypatch):  # noqa: F811
    server.on(lambda conn: conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"))
    answers = ["1.1.1.1"]

    def resolve(host, port, *a, **k):
        ip = answers.pop() if answers else "127.0.0.1"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port or 0))]
    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    assert client.m.send_webhook(f"http://x.exemplo.com:{server.port}/", "ntfy", "t", "m", "k")
    assert not answers and server.seen == []


def test_removed_account_gets_no_alerts(client, monkeypatch):  # noqa: F811
    m, sent = client.m, []
    monkeypatch.setattr(m, "_is_safe_webhook_url", lambda url: True)
    monkeypatch.setattr(m, "send_webhook", lambda *a: sent.append(a) or "")
    guest = TestClient(m.app, cookies={m.COOKIE_NAME: m.make_session_cookie("google:eu@example.com")})
    assert guest.put("/api/settings", json={"webhook_url": "https://ntfy.sh/x"}).status_code == 200
    assert guest.post("/api/action/play").status_code == 200
    at(client, 23, 0)
    m.check_alerts_once()
    assert sent
    sent.clear(), m._sent_alerts.clear()
    assert client.delete("/api/users/eu@example.com").status_code == 200
    m.check_alerts_once()
    assert sent == []


def test_widget_account_still_gets_alerts(client, monkeypatch):  # noqa: F811
    m, sent = client.m, []
    monkeypatch.setattr(m, "APP_PIN", "")  # só Google: a conta do widget não entra pela tela
    monkeypatch.setattr(m, "_is_safe_webhook_url", lambda url: True)
    monkeypatch.setattr(m, "send_webhook", lambda *a: sent.append(a) or "")
    client.put("/api/settings", json={"webhook_url": "https://ntfy.sh/x"})
    client.post("/api/action/play")
    at(client, 23, 0)
    m.check_alerts_once()
    assert sent


# ---------------------------------------------------------------- Google pelo segundo endereço
def test_google_login_moves_to_the_main_address_first(client):  # noqa: F811
    c = TestClient(client.m.app, base_url="https://segundo.test", follow_redirects=False)
    r = c.get("/api/auth/google/login")
    assert r.headers["location"].startswith("https://ponto.test/api/auth/google/login") and "set-cookie" not in r.headers
    # um proxy que troca o Host não pode virar um vaivém sem fim
    again = c.get(r.headers["location"].replace("https://ponto.test", ""))
    assert again.headers["location"].startswith("https://accounts.google.com/")
    main = TestClient(client.m.app, base_url="https://ponto.test", follow_redirects=False)
    assert main.get("/api/auth/google/login").headers["location"].startswith("https://accounts.google.com/")
