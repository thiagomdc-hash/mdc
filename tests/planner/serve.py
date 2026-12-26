"""Servidor dos testes de tela: banco temporário e relógio parado. Uso: serve.py PORTA BANCO "AAAA-MM-DDTHH:MM:SS"."""
import os
import sys
import time
from datetime import datetime, timedelta

port, db, now = int(sys.argv[1]), sys.argv[2], datetime.fromisoformat(sys.argv[3])
os.environ.update(DB_PATH=db, APP_PIN="1234", API_TOKEN="tok", SECRET_KEY="segredo", ALERT_CHECK_SECONDS="0", CALENDAR_SYNC_MINUTES="0", LOGIN_MAX_ATTEMPTS="1000",
                  GOOGLE_CLIENT_ID="cid", GOOGLE_CLIENT_SECRET="x", ADMIN_EMAILS="admin@example.com", ALLOWED_EMAILS="b@example.com")
import uvicorn  # noqa: E402

import app.main as main  # noqa: E402


def calendar(url, is_safe):
    """O calendário publicado é um arquivo ao lado do banco (ver `agenda` em browser.mjs)."""
    try:
        with open(os.path.join(os.path.dirname(db), "agenda.ics"), "rb") as f:
            return f.read()
    except FileNotFoundError:
        raise main.planner.meetings.Unavailable("O calendário não respondeu.") from None


main.planner.meetings.fetch = calendar
started = time.monotonic()
main.now_local = lambda: (now + timedelta(seconds=time.monotonic() - started)).replace(microsecond=0)
print("cookie", main.make_session_cookie("google:admin@example.com"), flush=True)
uvicorn.run(main.app, host="127.0.0.1", port=port, log_level="warning")
