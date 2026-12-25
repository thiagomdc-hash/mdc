"""Servidor dos testes de tela: banco temporário e relógio parado. Uso: serve.py PORTA BANCO "AAAA-MM-DDTHH:MM:SS"."""
import os
import sys
import time
from datetime import datetime, timedelta

port, db, now = int(sys.argv[1]), sys.argv[2], datetime.fromisoformat(sys.argv[3])
os.environ.update(DB_PATH=db, APP_PIN="1234", API_TOKEN="tok", SECRET_KEY="segredo", ALERT_CHECK_SECONDS="0", LOGIN_MAX_ATTEMPTS="1000",
                  GOOGLE_CLIENT_ID="cid", GOOGLE_CLIENT_SECRET="x", ADMIN_EMAILS="admin@example.com", ALLOWED_EMAILS="b@example.com")
import uvicorn  # noqa: E402

import app.main as main  # noqa: E402

started = time.monotonic()
main.now_local = lambda: (now + timedelta(seconds=time.monotonic() - started)).replace(microsecond=0)
print("cookie", main.make_session_cookie("google:admin@example.com"), flush=True)
uvicorn.run(main.app, host="127.0.0.1", port=port, log_level="warning")
