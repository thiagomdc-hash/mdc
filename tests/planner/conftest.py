import importlib
from datetime import datetime

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def main(tmp_path, monkeypatch):
    for key, value in {
        "DB_PATH": str(tmp_path / "ponto.db"), "API_TOKEN": "tok", "SECRET_KEY": "segredo",
        "GOOGLE_CLIENT_ID": "cid", "GOOGLE_CLIENT_SECRET": "secret", "ALLOWED_EMAILS": "b@example.com,conta@example.com", "WIDGET_OWNER": "google:conta@example.com",
        "ADMIN_EMAILS": "", "ALERT_CHECK_SECONDS": "0", "CALENDAR_SYNC_MINUTES": "0",
    }.items():
        monkeypatch.setenv(key, value)
    import app.main as m
    m = importlib.reload(m)
    monkeypatch.setattr(m, "now_local", lambda: datetime(2026, 12, 24, 12, 0, 0))
    with TestClient(m.app):
        yield m


@pytest.fixture()
def client(main):
    """A conta de quase todos os testes, que também é a dos widgets."""
    return TestClient(main.app, cookies={main.COOKIE_NAME: main.make_session_cookie("google:conta@example.com")})


@pytest.fixture()
def other(main):
    """Conta Google convidada."""
    return TestClient(main.app, cookies={main.COOKIE_NAME: main.make_session_cookie("google:b@example.com")})
