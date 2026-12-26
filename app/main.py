"""
Orbita — jornada de trabalho (Ponto) e planejamento do ano (Planner), self-hosted.

FastAPI + SQLite (stdlib). Um único arquivo de backend, sem ORM, pensado para
rodar com poucos MB de RAM numa VPS Always Free (ARM64 ou AMD64).
"""
from __future__ import annotations

import asyncio
import base64
import csv
import hashlib
import hmac
import io
import ipaddress
import json
import logging
import os
import re
import secrets
import socket
import sqlite3
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterator, Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from starlette.background import BackgroundTask

from app import agents, outbound, planner, worklog

# ---------------------------------------------------------------------------
# Configuração
# ---------------------------------------------------------------------------
DB_PATH = os.getenv("DB_PATH", "/data/ponto.db")
TZ_NAME = os.getenv("TZ", "America/Sao_Paulo")
TZ = ZoneInfo(TZ_NAME)
APP_PIN = os.getenv("APP_PIN", "")
API_TOKEN = os.getenv("API_TOKEN", "")
if API_TOKEN == "troque-por-um-token-longo-e-aleatorio":  # o valor de .env.example é público
    API_TOKEN = ""
STATUS_TOKEN = os.getenv("STATUS_TOKEN", "")  # opcional: token somente-leitura p/ /api/status (KWGT)
PUBLISHED_PIN = "482915"  # vinha pronto no instalador e em .env.example até a 1.7.19


def _secret_key() -> str:
    """A chave que assina as sessões. Sem SECRET_KEY, ou com o valor de exemplo, sorteia uma e guarda ao lado do banco."""
    given = os.getenv("SECRET_KEY", "")
    if given and given != "troque-por-uma-chave-aleatoria":
        return given
    path = Path(DB_PATH).parent / "secret.key"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists() or not path.read_text().strip():
            fd, tmp = tempfile.mkstemp(dir=path.parent)  # só o dono lê
            with os.fdopen(fd, "w") as f:
                f.write(secrets.token_hex(32))
            os.replace(tmp, path)
        return path.read_text().strip()
    except OSError:  # sem onde guardar: vale até reiniciar
        return secrets.token_hex(32)


SECRET_KEY = _secret_key()
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() in ("1", "true", "yes")
SESSION_DAYS = int(os.getenv("SESSION_DAYS", "90"))
BACKUP_DIR = Path(DB_PATH).parent / "backups"
BACKUP_KEEP = int(os.getenv("BACKUP_KEEP", "14"))  # cópias diárias guardadas; 0 desativa
ALERT_INTERVAL = int(os.getenv("ALERT_CHECK_SECONDS", "60"))
CALENDAR_INTERVAL = int(os.getenv("CALENDAR_SYNC_MINUTES", "15")) * 60  # agendas de reuniões; 0 desativa
STATIC_DIR = Path(__file__).parent / "static"
COOKIE_NAME = "ponto_session"

# Login com Google (OpenID Connect). Fica ativo quando client id/secret existem.
# Quem pode entrar com Google é controlado por duas listas:
#   - ADMIN_EMAILS (variável de ambiente): acesso total, incluindo gerenciar quem
#     mais pode entrar (tela de Ajustes) e os endpoints de administrador.
#   - a tabela `invited_emails` no banco: e-mails convidados por um admin pela
#     própria tela do app, cada um só enxergando os seus próprios dados (dono
#     'google:<email>'). ALLOWED_EMAILS só é lida uma vez, na primeira
#     inicialização, para popular essa tabela (compatibilidade com instalações
#     antigas) — depois disso não tem mais efeito, a lista vive no banco.
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
ALLOWED_EMAILS = {e.strip().lower() for e in os.getenv("ALLOWED_EMAILS", "").split(",") if e.strip()}
PUBLIC_URL = os.getenv("PUBLIC_URL", "").strip().rstrip("/")
GOOGLE_ENABLED = bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)
# E-mails com acesso total (ex.: /api/backup, que devolve o banco inteiro de todo
# mundo, e a administração de quem mais pode entrar). Um login web comum (PIN ou
# Google convidado) não tem acesso a esses endpoints; o token de API (uso
# documentado de backup via cron) continua funcionando normalmente, pois já
# exige um segredo à parte.
ADMIN_EMAILS = {e.strip().lower() for e in os.getenv("ADMIN_EMAILS", "").split(",") if e.strip()}
# Dono usado para acesso via token de API/widget (não carrega cookie, logo não dá
# para saber "quem" fez a chamada). Por padrão cai no mesmo dono do PIN, mas pode
# ser apontado para uma conta Google específica (ex.: "google:voce@gmail.com").
WIDGET_OWNER = os.getenv("WIDGET_OWNER", "pin").strip() or "pin"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
OAUTH_COOKIE = "ponto_oauth"

log = logging.getLogger("ponto")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

TS_FMT = "%Y-%m-%dT%H:%M:%S"
EVENT_TYPES = ("start", "pause", "resume", "stop")
# máquina de estados: estado atual -> eventos permitidos
TRANSITIONS: dict[str, dict[str, str]] = {
    "idle": {"start": "working"},
    "working": {"pause": "paused", "stop": "closed"},
    "paused": {"resume": "working", "stop": "closed"},
    "closed": {"resume": "working"},
}
# Versão do app. Ao mudar, atualize também APP_VERSION em static/app.js e o CACHE em static/sw.js.
APP_VERSION = "1.7.20"

MAX_BODY_BYTES, MAX_IMPORT_BYTES = 1 << 20, 8 << 20  # 8 MB só para importar o Planner
WEEKDAYS_PT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]

DEFAULT_SETTINGS: dict[str, Any] = {
    # minutos por dia da semana (0 = segunda ... 6 = domingo)
    "weekday_targets": [480, 480, 480, 480, 480, 0, 0],
    # cargas anteriores: [{"until": último dia em que valeu, "targets": [...]}, …], em ordem
    "target_history": [],
    "lunch_goal_minutes": 60,
    "pause_alert_minutes": 75,
    "max_continuous_minutes": 600,
    "tags": ["Presencial", "Home Office", "Viagem"],
    "default_tag": "",
    "webhook_url": os.getenv("WEBHOOK_URL", ""),
    "webhook_format": os.getenv("WEBHOOK_FORMAT", "ntfy"),  # ntfy | json
}


# ---------------------------------------------------------------------------
# Banco de dados
# ---------------------------------------------------------------------------
SCHEMA = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS daily_sessions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT    NOT NULL DEFAULT 'pin',        -- 'pin' ou 'google:email' — quem é o dono do dia
    work_date   TEXT    NOT NULL,                      -- YYYY-MM-DD (dia em que a jornada começou)
    status      TEXT    NOT NULL DEFAULT 'idle'
                CHECK (status IN ('idle','working','paused','closed')),
    tag         TEXT,
    note        TEXT,
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL,
    UNIQUE (owner, work_date)
);

CREATE TABLE IF NOT EXISTS time_events (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id   INTEGER NOT NULL REFERENCES daily_sessions(id) ON DELETE CASCADE,
    event_type   TEXT    NOT NULL CHECK (event_type IN ('start','pause','resume','stop')),
    ts           TEXT    NOT NULL,                    -- YYYY-MM-DDTHH:MM:SS (hora local)
    source       TEXT    NOT NULL DEFAULT 'web',      -- web | api | manual | offline
    note         TEXT,
    original_ts  TEXT,                                -- preenchido quando editado manualmente
    edited_at    TEXT,
    created_at   TEXT    NOT NULL,
    client_id    TEXT                                 -- id gerado no aparelho (marcações offline)
);
CREATE INDEX IF NOT EXISTS idx_events_session_ts ON time_events(session_id, ts);

-- Marcações offline que não puderam ser aplicadas: ficam guardadas para revisão.
CREATE TABLE IF NOT EXISTS sync_conflicts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT    NOT NULL,
    client_id   TEXT    NOT NULL UNIQUE,
    action      TEXT    NOT NULL,
    ts          TEXT    NOT NULL,
    reason      TEXT    NOT NULL,
    dismissed   INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    owner  TEXT NOT NULL DEFAULT 'pin',
    key    TEXT NOT NULL,
    value  TEXT NOT NULL,                              -- JSON
    PRIMARY KEY (owner, key)
);

CREATE TABLE IF NOT EXISTS holidays (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    date   TEXT NOT NULL UNIQUE,                      -- YYYY-MM-DD (compartilhado entre todos os usuários)
    name   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invited_emails (
    email       TEXT PRIMARY KEY,                     -- e-mail Google convidado (sempre em minúsculas)
    invited_by  TEXT NOT NULL,                         -- e-mail de quem convidou (ou 'env:ALLOWED_EMAILS')
    created_at  TEXT NOT NULL
);
"""


def _migrate_to_per_owner(conn: sqlite3.Connection) -> None:
    """Esquemas antigos tinham `daily_sessions.work_date` e `settings.key` como
    chave única global (sem conceito de dono). Esta migração recria as duas
    tabelas no novo formato, preservando os dados existentes sob o dono 'pin'
    (o comportamento até então era de fato um único usuário compartilhado)."""
    tables = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    cols_sessions = (
        {r["name"] for r in conn.execute("PRAGMA table_info(daily_sessions)")} if "daily_sessions" in tables else set()
    )
    cols_settings = {r["name"] for r in conn.execute("PRAGMA table_info(settings)")} if "settings" in tables else set()
    needs_sessions = bool(cols_sessions) and "owner" not in cols_sessions
    needs_settings = bool(cols_settings) and "owner" not in cols_settings
    if not (needs_sessions or needs_settings):
        return
    # Importante: desligar a checagem de FK durante a migração. `time_events` referencia
    # daily_sessions com ON DELETE CASCADE, e o SQLite dispara esse cascade também no
    # DROP TABLE do nome antigo (após o RENAME) quando a checagem está ligada — o que
    # apagaria todos os eventos já registrados.
    fk_was_on = conn.execute("PRAGMA foreign_keys").fetchone()[0]
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        if needs_sessions:
            log.warning("Migrando daily_sessions para separar registros por usuário (owner).")
            conn.executescript("""
                ALTER TABLE daily_sessions RENAME TO daily_sessions_old;
                CREATE TABLE daily_sessions (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    owner       TEXT    NOT NULL DEFAULT 'pin',
                    work_date   TEXT    NOT NULL,
                    status      TEXT    NOT NULL DEFAULT 'idle'
                                CHECK (status IN ('idle','working','paused','closed')),
                    tag         TEXT,
                    note        TEXT,
                    created_at  TEXT    NOT NULL,
                    updated_at  TEXT    NOT NULL,
                    UNIQUE (owner, work_date)
                );
                INSERT INTO daily_sessions (id, owner, work_date, status, tag, note, created_at, updated_at)
                    SELECT id, 'pin', work_date, status, tag, note, created_at, updated_at FROM daily_sessions_old;
                DROP TABLE daily_sessions_old;
            """)
            # O RENAME acima faz o SQLite reescrever automaticamente a definição da FK de
            # time_events para "REFERENCES daily_sessions_old(id)" (é assim que o SQLite
            # mantém referências entre tabelas ao renomear). Como em seguida apagamos
            # daily_sessions_old, essa referência fica apontando para uma tabela que não
            # existe mais — e toda gravação futura em time_events falha com
            # "no such table: main.daily_sessions_old". Reconstrói time_events para que
            # a FK volte a apontar para a tabela "daily_sessions" (a nova, já com owner).
            conn.executescript("""
                ALTER TABLE time_events RENAME TO time_events_old;
                CREATE TABLE time_events (
                    id           INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id   INTEGER NOT NULL REFERENCES daily_sessions(id) ON DELETE CASCADE,
                    event_type   TEXT    NOT NULL CHECK (event_type IN ('start','pause','resume','stop')),
                    ts           TEXT    NOT NULL,
                    source       TEXT    NOT NULL DEFAULT 'web',
                    note         TEXT,
                    original_ts  TEXT,
                    edited_at    TEXT,
                    created_at   TEXT    NOT NULL
                );
                INSERT INTO time_events SELECT * FROM time_events_old;
                DROP TABLE time_events_old;
            """)
            n = conn.execute("SELECT COUNT(*) FROM time_events").fetchone()[0]
            log.warning("Migração concluída: %d evento(s) preservado(s) em time_events.", n)
        if needs_settings:
            log.warning("Migrando settings para separar preferências por usuário (owner).")
            conn.executescript("""
                ALTER TABLE settings RENAME TO settings_old;
                CREATE TABLE settings (
                    owner  TEXT NOT NULL DEFAULT 'pin',
                    key    TEXT NOT NULL,
                    value  TEXT NOT NULL,
                    PRIMARY KEY (owner, key)
                );
                INSERT INTO settings (owner, key, value) SELECT 'pin', key, value FROM settings_old;
                DROP TABLE settings_old;
            """)
    finally:
        conn.execute(f"PRAGMA foreign_keys = {'ON' if fk_was_on else 'OFF'}")


def _repair_dangling_time_events_fk(conn: sqlite3.Connection) -> None:
    """Repara um banco que já passou pela migração acima ANTES da correção da FK de
    time_events (ou seja, cuja definição ficou presa em 'REFERENCES daily_sessions_old').
    Sem isso, qualquer novo evento (start/pause/resume/stop) falha com
    'no such table: main.daily_sessions_old'. Idempotente: não faz nada se já estiver ok."""
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='time_events'"
    ).fetchone()
    if not row or "daily_sessions_old" not in (row["sql"] or ""):
        return
    log.warning("Corrigindo referência de time_events, que apontava para a tabela já removida"
                " 'daily_sessions_old' (bug da migração anterior). Nenhum evento é perdido.")
    fk_was_on = conn.execute("PRAGMA foreign_keys").fetchone()[0]
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        conn.executescript("""
            ALTER TABLE time_events RENAME TO time_events_old;
            CREATE TABLE time_events (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id   INTEGER NOT NULL REFERENCES daily_sessions(id) ON DELETE CASCADE,
                event_type   TEXT    NOT NULL CHECK (event_type IN ('start','pause','resume','stop')),
                ts           TEXT    NOT NULL,
                source       TEXT    NOT NULL DEFAULT 'web',
                note         TEXT,
                original_ts  TEXT,
                edited_at    TEXT,
                created_at   TEXT    NOT NULL
            );
            INSERT INTO time_events SELECT * FROM time_events_old;
            DROP TABLE time_events_old;
        """)
        n = conn.execute("SELECT COUNT(*) FROM time_events").fetchone()[0]
        log.warning("Correção concluída: %d evento(s) preservado(s) em time_events.", n)
    finally:
        conn.execute(f"PRAGMA foreign_keys = {'ON' if fk_was_on else 'OFF'}")


def _seed_invited_emails(conn: sqlite3.Connection) -> None:
    """Compatibilidade: quando a tabela `invited_emails` acaba de ser criada, usa
    ALLOWED_EMAILS (variável de ambiente) para popular os convidados iniciais.
    Depois disso a lista é gerenciada pela tela de Ajustes e a variável não tem
    mais nenhum efeito."""
    if not ALLOWED_EMAILS:
        return
    now = fmt_ts(now_local())
    conn.executemany(
        "INSERT INTO invited_emails (email, invited_by, created_at) VALUES (?, 'env:ALLOWED_EMAILS', ?) "
        "ON CONFLICT(email) DO NOTHING",
        [(email, now) for email in ALLOWED_EMAILS],
    )


def init_db() -> None:
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        _migrate_to_per_owner(conn)
        _repair_dangling_time_events_fk(conn)
        first_time = not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='invited_emails'").fetchone()
        conn.executescript(SCHEMA)
        # migração de bancos criados antes da sincronização offline
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(time_events)")}
        if "client_id" not in cols:
            conn.execute("ALTER TABLE time_events ADD COLUMN client_id TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_events_client ON time_events(client_id)")
        if first_time:
            _seed_invited_emails(conn)
        planner.init(conn)
        worklog.init(conn)
        agents.init(conn)


@contextmanager
def db(write: bool = False) -> Iterator[sqlite3.Connection]:
    """`write`: reserva a gravação já na primeira leitura. Quem confere antes de gravar precisa disso:
    senão dois pedidos ao mesmo tempo conferem o mesmo estado e gravam os dois."""
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        if write:
            conn.execute("BEGIN IMMEDIATE")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Utilidades de tempo
# ---------------------------------------------------------------------------
def now_local() -> datetime:
    return datetime.now(TZ).replace(tzinfo=None, microsecond=0)


def fmt_ts(dt: datetime) -> str:
    return dt.strftime(TS_FMT)


def parse_ts(s: str) -> datetime:
    return datetime.strptime(s[:19], TS_FMT)


def hms(seconds: int | float, signed: bool = False) -> str:
    s = int(round(seconds))
    sign = "-" if s < 0 else ("+" if signed else "")
    s = abs(s)
    return f"{sign}{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def hm(seconds: int | float, signed: bool = False) -> str:
    m = int(seconds / 60)  # trunca em direção a zero: -59s vira +00:00, nunca "-00:00"
    sign = "-" if m < 0 else ("+" if signed else "")
    m = abs(m)
    return f"{sign}{m // 60:02d}:{m % 60:02d}"


# ---------------------------------------------------------------------------
# Configurações e feriados
# ---------------------------------------------------------------------------
def get_settings(conn: sqlite3.Connection, owner: str) -> dict[str, Any]:
    out = dict(DEFAULT_SETTINGS)
    if not (can_edit_holidays(owner) or owner == WIDGET_OWNER):
        out["webhook_url"] = ""  # o endereço do servidor é de quem cuida dele: convidado informa o seu
    for row in conn.execute("SELECT key, value FROM settings WHERE owner = ?", (owner,)):
        if row["key"] in DEFAULT_SETTINGS:
            out[row["key"]] = json.loads(row["value"])
    return out


# Os feriados nacionais valem sozinhos a partir daqui; antes, só os incluídos, para não mexer em meses já fechados.
NATIONAL_FROM = date(2027, 1, 1)


def holidays_between(conn: sqlite3.Connection, start: date, end: date) -> dict[str, str]:
    rows = conn.execute(
        "SELECT date, name FROM holidays WHERE date BETWEEN ? AND ?", (start.isoformat(), end.isoformat())
    )
    out = {
        h["date"]: h["name"]
        for y in range(max(start, NATIONAL_FROM).year, end.year + 1) for h in planner.holidays_br(y)
        if not h["optional"] and start.isoformat() <= h["date"] <= end.isoformat()
    }
    out.update((r["date"], r["name"]) for r in rows)
    return out


def target_minutes_for(d: date, settings: dict[str, Any], *off: dict[str, str]) -> int:
    """Meta do dia da semana; zero nos dias que estão em `off` (feriados e folgas)."""
    if any(d.isoformat() in days for days in off):
        return 0
    old = next((h["targets"] for h in settings["target_history"] if d.isoformat() <= h["until"]), None)
    return int((old or settings["weekday_targets"])[d.weekday()])


# ---------------------------------------------------------------------------
# Regras de cálculo da jornada
# ---------------------------------------------------------------------------
def compute_day(events: list[dict], now: datetime, target_minutes: int, settings: dict[str, Any]) -> dict[str, Any]:
    """Percorre os eventos em ordem e soma intervalos trabalhados e em pausa.

    - start/resume -> pause|stop  : tempo trabalhado
    - pause        -> resume|stop : tempo em pausa
    - stop         -> resume      : fora do expediente (não conta)
    Se a jornada estiver aberta, o intervalo corrente vai até `now`.
    """
    state = "idle"
    worked = pause = 0.0
    last: Optional[datetime] = None
    first_start: Optional[datetime] = None
    pauses_count = 0
    for ev in events:
        t = parse_ts(ev["ts"])
        if last is not None:
            delta = max(0.0, (t - last).total_seconds())
            if state == "working":
                worked += delta
            elif state == "paused":
                pause += delta
        if ev["event_type"] == "start" and first_start is None:
            first_start = t
        if ev["event_type"] == "pause":
            pauses_count += 1
        state = TRANSITIONS.get(state, {}).get(ev["event_type"], state)
        last = t

    current_pause = 0.0
    current_stint = 0.0
    if last is not None and now > last:
        tail = (now - last).total_seconds()
        if state == "working":
            worked += tail
            current_stint = tail
        elif state == "paused":
            pause += tail
            current_pause = tail

    target_s = target_minutes * 60
    remaining = max(0.0, target_s - worked)
    balance = worked - target_s

    expected_exit = expected_exit_lunch = None
    if state in ("working", "paused") and target_s > 0:
        # Hora de ir embora = agora + o que falta (as pausas já feitas estão descontadas,
        # pois só o tempo líquido trabalhado conta). Em pausa, assume retorno imediato.
        exit_dt = now + timedelta(seconds=remaining)
        expected_exit = exit_dt
        lunch_s = settings["lunch_goal_minutes"] * 60
        if pauses_count == 0 and lunch_s > 0 and remaining > 0:
            expected_exit_lunch = exit_dt + timedelta(seconds=lunch_s)
        elif state == "paused" and current_pause < lunch_s and remaining > 0:
            expected_exit_lunch = exit_dt + timedelta(seconds=lunch_s - current_pause)
        else:
            expected_exit_lunch = exit_dt

    alerts = []
    if state == "paused" and current_pause > settings["pause_alert_minutes"] * 60:
        alerts.append({
            "kind": "pause_too_long",
            "message": f"Pausa em andamento há {hm(current_pause)} (limite {hm(settings['pause_alert_minutes'] * 60)}).",
        })
    span = (now - first_start).total_seconds() if first_start and state in ("working", "paused") else 0
    if span > settings["max_continuous_minutes"] * 60:
        alerts.append({
            "kind": "long_journey",
            "message": f"Jornada aberta há {hm(span)}. Esqueceu de encerrar?",
        })
    if state == "working" and target_s > 0 and remaining == 0:
        alerts.append({"kind": "goal_reached", "message": "Meta do dia atingida. Hora de ir embora!"})

    return {
        "state": state,
        "worked_seconds": int(worked),
        "pause_seconds": int(pause),
        "current_pause_seconds": int(current_pause),
        "current_stint_seconds": int(current_stint),
        "target_minutes": target_minutes,
        "remaining_seconds": int(remaining),
        "balance_seconds": int(balance),
        "first_start": fmt_ts(first_start) if first_start else None,
        "expected_exit": fmt_ts(expected_exit) if expected_exit else None,
        "expected_exit_with_lunch": fmt_ts(expected_exit_lunch) if expected_exit_lunch else None,
        "pauses_count": pauses_count,
        "alerts": alerts,
    }


def validate_sequence(events: list[dict]) -> None:
    """Garante que a lista ordenada de eventos forma uma sequência válida."""
    state = "idle"
    for ev in events:
        nxt = TRANSITIONS[state].get(ev["event_type"])
        if nxt is None:
            raise HTTPException(
                422,
                f"Sequência inválida: '{ev['event_type']}' às {ev['ts'][11:]} não pode ocorrer "
                f"quando o estado é '{state}'.",
            )
        state = nxt


def session_events(conn: sqlite3.Connection, session_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM time_events WHERE session_id = ? ORDER BY ts, id", (session_id,)
    ).fetchall()
    return [dict(r) for r in rows]


def refresh_status(conn: sqlite3.Connection, session_id: int) -> str:
    evs = session_events(conn, session_id)
    state = "idle"
    for ev in evs:
        state = TRANSITIONS[state].get(ev["event_type"], state)
    conn.execute(
        "UPDATE daily_sessions SET status = ?, updated_at = ? WHERE id = ?",
        (state, fmt_ts(now_local()), session_id),
    )
    return state


def get_or_create_session(conn: sqlite3.Connection, owner: str, work_date: str) -> dict:
    row = conn.execute(
        "SELECT * FROM daily_sessions WHERE owner = ? AND work_date = ?", (owner, work_date)
    ).fetchone()
    if row:
        return dict(row)
    s = get_settings(conn, owner)
    ts = fmt_ts(now_local())
    conn.execute(
        "INSERT INTO daily_sessions (owner, work_date, status, tag, created_at, updated_at)"
        " VALUES (?, ?, 'idle', ?, ?, ?) ON CONFLICT (owner, work_date) DO NOTHING",  # outra tela pode ter criado agora
        (owner, work_date, s.get("default_tag") or None, ts, ts),
    )
    return dict(conn.execute(
        "SELECT * FROM daily_sessions WHERE owner = ? AND work_date = ?", (owner, work_date)
    ).fetchone())


def open_before(conn: sqlite3.Connection, owner: str, day: date) -> Optional[dict]:
    """A jornada aberta mais recente, começada antes de `day`."""
    row = conn.execute(
        "SELECT * FROM daily_sessions WHERE owner = ? AND status IN ('working','paused') AND work_date < ?"
        " ORDER BY work_date DESC LIMIT 1", (owner, day.isoformat()),
    ).fetchone()
    return dict(row) if row else None


def active_session(conn: sqlite3.Connection, owner: str, now: datetime) -> dict:
    """Sessão sobre a qual as ações rápidas operam (escopada ao dono/usuário).

    Uma jornada aberta (trabalhando/pausada) de um dia anterior continua sendo a
    ativa (turnos que viram a meia-noite). Caso contrário, usa-se a de hoje.
    """
    row = conn.execute(
        "SELECT * FROM daily_sessions WHERE owner = ? AND status IN ('working','paused')"
        " ORDER BY work_date DESC LIMIT 1",
        (owner,),
    ).fetchone()
    if row:
        return dict(row)
    return get_or_create_session(conn, owner, now.date().isoformat())


def day_payload(conn: sqlite3.Connection, owner: str, session: dict, now: Optional[datetime] = None) -> dict:
    now = now or now_local()
    settings = get_settings(conn, owner)
    d = date.fromisoformat(session["work_date"])
    hol, off = holidays_between(conn, d, d), planner.days_off(conn, owner, d, d)
    target = target_minutes_for(d, settings, hol, off)
    evs = session_events(conn, session["id"]) if session.get("id") else []
    calc = journey(evs, now, target, settings)
    active = worklog.running(conn, owner, fmt_ts(now))
    if active and active["kind"] == "personal":  # a pausa da empresa é de propósito
        calc["alerts"] = [a for a in calc["alerts"] if a["kind"] != "pause_too_long"]
    last = evs[-1] if evs else None
    return {
        "work_date": session["work_date"],
        "session_id": session.get("id"),
        "tag": session.get("tag"),
        "note": session.get("note"),
        "is_weekend": d.weekday() >= 5,
        "holiday": hol.get(d.isoformat()),
        "day_off": off.get(d.isoformat()),
        **calc,
        "next_start": next_start(conn, owner, session["work_date"]) if calc["missing_end"] else None,
        "tasks": worklog.around(conn, owner, session["work_date"]),
        "worked_hms": hms(calc["worked_seconds"]),
        "pause_hms": hms(calc["pause_seconds"]),
        "balance_hms": hms(calc["balance_seconds"], signed=True),
        "last_event": {"type": last["event_type"], "ts": last["ts"]} if last else None,
        "events": evs,
        "server_time": fmt_ts(now),
    }


def next_start(conn: sqlite3.Connection, owner: str, work_date: str) -> Optional[str]:
    """A primeira marcação depois da jornada de `work_date`: ela terminou antes disso."""
    return conn.execute("SELECT MIN(e.ts) AS ts FROM time_events e JOIN daily_sessions s ON s.id = e.session_id"
                        " WHERE s.owner = ? AND s.work_date > ?", (owner, work_date)).fetchone()["ts"]


def current_payload(conn: sqlite3.Connection, owner: str, now: Optional[datetime] = None) -> dict:
    """A jornada atual e, em `unfinished`, a esquecida mais recente que ficou para trás de uma mais nova."""
    now = now or now_local()
    p = day_payload(conn, owner, active_session(conn, owner, now), now)
    older = [] if p["missing_end"] else conn.execute(
        "SELECT * FROM daily_sessions WHERE owner = ? AND status IN ('working','paused') AND work_date < ? ORDER BY work_date DESC",
        (owner, p["work_date"])).fetchall()
    settings = get_settings(conn, owner)
    old = next((s for s in older if is_forgotten(session_events(conn, s["id"]), now, settings)), None)
    return {**p, "unfinished": day_payload(conn, owner, dict(old), now) if old else None}


# ação do usuário -> evento gravado, conforme o estado da jornada naquele momento
ACTION_MAP: dict[str, dict[str, str]] = {
    "play": {"idle": "start", "paused": "resume", "closed": "resume"},
    "pause": {"working": "pause"},
    "stop_end": {"working": "stop", "paused": "stop"},
    "stop_pause": {"working": "pause"},
}
ACTION_PT = {"play": "Iniciar/retomar", "pause": "Pausa", "stop_end": "Encerrar dia", "stop_pause": "Pausa"}
FORGOTTEN_MINUTES = 16 * 60  # turno que vira a noite não chega a isso
STATE_PT = {"idle": "não iniciada", "working": "em andamento", "paused": "em pausa", "closed": "encerrada"}


def is_forgotten(events: list[dict], ts: datetime, settings: dict[str, Any]) -> bool:
    """Jornada de outro dia aberta há tempo demais: faltou encerrar. A mesma conta está em app.js (`forgotten`)."""
    if replay_state(events) not in ("working", "paused"):
        return False
    first = parse_ts(events[0]["ts"])
    return first.date() < ts.date() and ts - first > timedelta(minutes=max(FORGOTTEN_MINUTES, settings["max_continuous_minutes"]))


def journey(events: list[dict], now: datetime, target_minutes: int, settings: dict[str, Any]) -> dict[str, Any]:
    """As contas do dia. Sem o fim não se sabe quanto foi trabalhado: a jornada esquecida fica fora das horas e do saldo."""
    calc = compute_day(events, now, target_minutes, settings)
    calc["missing_end"] = is_forgotten(events, now, settings)
    if calc["missing_end"]:
        zero = ("worked_seconds", "pause_seconds", "current_pause_seconds", "current_stint_seconds", "remaining_seconds", "balance_seconds")
        calc.update({k: 0 for k in zero}, expected_exit=None, expected_exit_with_lunch=None,
                    alerts=[a for a in calc["alerts"] if a["kind"] == "long_journey"])
    return calc


def forgotten_text(work_date: str) -> str:
    return f"a jornada de {date.fromisoformat(work_date):%d/%m} ficou aberta. Abra o Orbita e informe a hora em que ela terminou."


def replay_state(events: list[dict]) -> str:
    state = "idle"
    for ev in events:
        state = TRANSITIONS[state].get(ev["event_type"], state)
    return state


def sync_event(conn: sqlite3.Connection, owner: str, client_id: str, action: str, ts_str: str,
               note: Optional[str], now: datetime, manual: bool = False) -> dict:
    """Aplica uma marcação feita offline no horário em que ela aconteceu.

    Idempotente por client_id. Descobre a jornada aberta naquele instante (inclusive
    uma que virou a meia-noite), converte a ação no evento certo e valida a sequência
    completa do dia. O que não couber vira um conflito guardado para revisão.
    `manual`: a pessoa informou o horário (encerrar uma jornada esquecida); senão é a hora do toque.
    """
    # client_id é um UUID aleatório do aparelho: repetido = reenvio do mesmo toque
    if conn.execute("SELECT 1 FROM time_events WHERE client_id = ?", (client_id,)).fetchone():
        return {"client_id": client_id, "status": "duplicate"}
    prev = conn.execute("SELECT reason FROM sync_conflicts WHERE client_id = ? AND owner = ?", (client_id, owner)).fetchone()
    if prev:
        return {"client_id": client_id, "status": "conflict", "reason": prev["reason"]}

    ts = parse_ts(ts_str)
    if ts > now:  # relógio do aparelho adiantado
        ts = now
    d = ts.date()

    def conflict(reason: str) -> dict:
        conn.execute(
            "INSERT INTO sync_conflicts (owner, client_id, action, ts, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (owner, client_id, action, fmt_ts(ts), reason, fmt_ts(now)),
        )
        return {"client_id": client_id, "status": "conflict", "reason": reason}

    settings = get_settings(conn, owner)
    session, state = None, "idle"
    for wd in (d, d - timedelta(days=1)):
        row = conn.execute(
            "SELECT * FROM daily_sessions WHERE owner = ? AND work_date = ?", (owner, wd.isoformat())
        ).fetchone()
        if not row:
            continue
        before = [e for e in session_events(conn, row["id"]) if parse_ts(e["ts"]) <= ts]
        st = replay_state(before)
        if wd < d and not manual and is_forgotten(before, ts, settings):
            continue
        if (wd == d and before) or (wd < d and st in ("working", "paused")):
            session, state = dict(row), st
            break
    if session is None:
        session = get_or_create_session(conn, owner, d.isoformat())
        state = replay_state([e for e in session_events(conn, session["id"]) if parse_ts(e["ts"]) <= ts])

    label = f"{ACTION_PT[action]} às {fmt_ts(ts)[11:16]} de {ts.strftime('%d/%m')}"
    ev_type = ACTION_MAP[action].get(state)
    if ev_type is None:
        old = open_before(conn, owner, d)
        if state in ("idle", "closed") and old and is_forgotten(session_events(conn, old["id"]), ts, settings):
            return conflict(f"{label}: {forgotten_text(old['work_date'])}")
        return conflict(f"{label}: a jornada já estava {STATE_PT[state]} nesse horário.")
    merged = session_events(conn, session["id"]) + [{"event_type": ev_type, "ts": fmt_ts(ts), "id": 10**12}]
    merged.sort(key=lambda e: (e["ts"], e["id"]))
    try:
        validate_sequence(merged)
    except HTTPException:
        return conflict(f"{label}: não se encaixa nas marcações já registradas nesse dia.")
    # toque enviado na hora = marcação web comum; chegou atrasado = feito sem internet
    source = "manual" if manual else "offline" if (now - ts).total_seconds() > 60 else "web"
    conn.execute(
        "INSERT INTO time_events (session_id, event_type, ts, source, note, created_at, client_id)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (session["id"], ev_type, fmt_ts(ts), source, note, fmt_ts(now), client_id),
    )
    if ev_type in ("start", "resume"):
        worklog.close_personal(conn, owner, fmt_ts(ts), now)
    refresh_status(conn, session["id"])
    return {"client_id": client_id, "status": "applied", "event_type": ev_type, "ts": fmt_ts(ts)}


def sync_task(conn: sqlite3.Connection, owner: str, client_id: str, kind: str, ts_str: str, item_id: Optional[int], now: datetime) -> dict:
    """Troca de plano ou projeto pessoal. Não mexe na jornada: a pausa da empresa vem como marcação própria."""
    if conn.execute("SELECT 1 FROM time_tasks WHERE client_id = ?", (client_id,)).fetchone():
        return {"client_id": client_id, "status": "duplicate"}
    worklog.add(conn, owner, fmt_ts(min(parse_ts(ts_str), now)), kind, item_id, now, client_id)
    return {"client_id": client_id, "status": "applied"}


def apply_action(conn: sqlite3.Connection, owner: str, action: str, source: str, note: Optional[str] = None) -> dict:
    now = now_local()
    session = active_session(conn, owner, now)
    if is_forgotten(session_events(conn, session["id"]), now, get_settings(conn, owner)):
        if action != "play":
            raise HTTPException(409, f"Horário não gravado: {forgotten_text(session['work_date'])}")
        session = get_or_create_session(conn, owner, now.date().isoformat())  # a esquecida não impede um dia novo
    state = session["status"]
    ev_type = ACTION_MAP[action].get(state)
    if ev_type is None:
        raise HTTPException(409, f"Ação indisponível: jornada {STATE_PT[state]}.")
    # Garante ordem estritamente crescente mesmo com cliques no mesmo segundo
    evs = session_events(conn, session["id"])
    ts = now
    if evs and parse_ts(evs[-1]["ts"]) >= ts:
        ts = parse_ts(evs[-1]["ts"]) + timedelta(seconds=1)
    conn.execute(
        "INSERT INTO time_events (session_id, event_type, ts, source, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (session["id"], ev_type, fmt_ts(ts), source, note, fmt_ts(now)),
    )
    if ev_type in ("start", "resume"):
        worklog.close_personal(conn, owner, fmt_ts(ts), now)
    refresh_status(conn, session["id"])
    session = dict(conn.execute("SELECT * FROM daily_sessions WHERE id = ?", (session["id"],)).fetchone())
    return day_payload(conn, owner, session, now)


# ---------------------------------------------------------------------------
# Autenticação: PIN ou Google -> cookie assinado (PWA) | Bearer/API key/?token= (widgets)
# ---------------------------------------------------------------------------
_failed_logins: dict[str, list[float]] = {}


def _sign(payload: str) -> str:
    return hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).hexdigest()


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def make_session_cookie(subject: str) -> str:
    """Cookie `exp.nonce.sujeito.assinatura`. Sujeito: 'pin' ou 'google:email'."""
    exp = str(int(time.time()) + SESSION_DAYS * 86400)
    payload = f"{exp}.{secrets.token_hex(8)}.{_b64e(subject.encode())}"
    return f"{payload}.{_sign(payload)}"


def _is_invited(email: str) -> bool:
    """E-mails em ADMIN_EMAILS sempre têm acesso; os demais precisam estar na
    tabela `invited_emails` (gerenciada pela tela de Ajustes, só para admins)."""
    if email in ADMIN_EMAILS:
        return True
    with db() as conn:
        return conn.execute("SELECT 1 FROM invited_emails WHERE email = ?", (email,)).fetchone() is not None


def session_subject(value: Optional[str]) -> Optional[str]:
    """Devolve o sujeito de um cookie válido e ainda autorizado, ou None."""
    try:
        exp, nonce, subj, sig = (value or "").split(".")
        if not hmac.compare_digest(sig, _sign(f"{exp}.{nonce}.{subj}")) or int(exp) <= time.time():
            return None
        subject = _b64d(subj).decode()
    except (ValueError, UnicodeDecodeError):
        return None
    return allowed_subject(subject)


def allowed_subject(subject: str) -> Optional[str]:
    """O próprio sujeito, se ele ainda pode entrar. Vale para as sessões e para as chaves dos agentes."""
    # Revalida a cada requisição: remover o e-mail da lista de convidados (ou
    # desativar o PIN) derruba imediatamente as sessões abertas por esse meio.
    if subject == "pin":
        return subject if APP_PIN else None
    if subject.startswith("google:"):
        return subject if GOOGLE_ENABLED and _is_invited(subject[7:]) else None
    return None


def set_session(response: Response, subject: str) -> None:
    response.set_cookie(
        COOKIE_NAME, make_session_cookie(subject), max_age=SESSION_DAYS * 86400, httponly=True,
        samesite="strict", secure=COOKIE_SECURE, path="/",
    )


def _token_ok(token: Optional[str]) -> bool:
    return bool(API_TOKEN) and bool(token) and hmac.compare_digest(token.encode(), API_TOKEN.encode())


def require_auth(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer ") and _token_ok(auth[7:].strip()):
        return "api"
    if _token_ok(request.headers.get("x-api-key")) or _token_ok(request.query_params.get("token")):
        return "api"
    if session_subject(request.cookies.get(COOKIE_NAME)):
        return "web"
    raise HTTPException(401, "Não autenticado", headers={"WWW-Authenticate": "Bearer"})


def require_status_auth(request: Request) -> str:
    """Como require_auth, mas também aceita o STATUS_TOKEN (somente leitura)."""
    if STATUS_TOKEN:
        cand = request.query_params.get("token") or request.headers.get("x-api-key") or ""
        auth = request.headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            cand = auth[7:].strip()
        if cand and hmac.compare_digest(cand.encode(), STATUS_TOKEN.encode()):
            return "status"
    return require_auth(request)


def current_owner(request: Request, who: str) -> str:
    """Identifica de quem são os registros desta requisição.

    Login web (cookie) -> o próprio sujeito autenticado ('pin' ou 'google:email'),
    de modo que cada conta Google enxergue só os seus próprios dias. Acesso via
    token de API/widget não carrega cookie, então usa um dono fixo (WIDGET_OWNER).
    """
    if who == "web":
        subject = session_subject(request.cookies.get(COOKIE_NAME))
        if subject:
            return subject
    return WIDGET_OWNER


def identity(request: Request) -> tuple[str, str]:
    """Dependência única: devolve (who, owner) para as rotas autenticadas."""
    who = require_auth(request)
    return who, current_owner(request, who)


def status_identity(request: Request) -> tuple[str, str]:
    who = require_status_auth(request)
    return who, current_owner(request, who)


def require_admin(request: Request) -> str:
    """Para endpoints de administrador (/api/backup, que devolve o banco inteiro
    de todo mundo, e /api/users, que gerencia quem mais pode entrar): aceita o
    token de API (uso documentado de backup automatizado via cron, já protegido
    por um segredo à parte) ou um login web cuja conta Google esteja em
    ADMIN_EMAILS. PIN e contas Google convidadas (fora dessa lista) recebem 403."""
    who = require_auth(request)
    if who == "api":
        return who
    owner = current_owner(request, who)
    if owner.startswith("google:") and owner[7:] in ADMIN_EMAILS:
        return who
    raise HTTPException(403, "Acesso restrito ao administrador.")


def can_edit_holidays(owner: str) -> bool:
    """Os feriados valem para todas as contas: convidado (Google fora de ADMIN_EMAILS) só consulta."""
    return not owner.startswith("google:") or owner[7:] in ADMIN_EMAILS


def require_holidays(request: Request) -> str:
    who = require_auth(request)
    if who == "web" and not can_edit_holidays(current_owner(request, who)):
        raise HTTPException(403, "Só o administrador muda os feriados, porque eles valem para todas as contas.")
    return who


# ---------------------------------------------------------------------------
# Notificações (webhook / ntfy) em segundo plano
# ---------------------------------------------------------------------------
_sent_alerts: set[tuple] = set()


_webhook_opener = outbound.opener()  # confere o endereço de novo ao conectar e não segue redirecionamento
WEBHOOK_SECONDS = 15  # prazo de um envio inteiro


def _is_safe_webhook_url(url: str) -> bool:
    """Bloqueia webhooks apontando para a rede interna (localhost, IPs privados
    do Docker, link-local, etc.) — sem isso, qualquer usuário autenticado
    poderia usar o campo de webhook para sondar a rede interna (SSRF)."""
    try:
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return False
        infos = socket.getaddrinfo(parts.hostname, None)
    except (ValueError, socket.gaierror):
        return False
    if not infos:
        return False
    return all(outbound.is_public_ip(ipaddress.ip_address(info[4][0])) for info in infos)


def send_webhook(url: str, fmt: str, title: str, message: str, kind: str) -> str:
    """Vazio quando foi entregue; senão, o motivo."""
    try:
        if not _is_safe_webhook_url(url):
            log.warning("webhook recusado: URL aponta para um host interno/privado (%s).", kind)
            return "o endereço aponta para uma rede interna ou não existe"
        if fmt == "json":
            data = json.dumps({"title": title, "message": message, "kind": kind}).encode()
            headers = {"Content-Type": "application/json"}
        else:  # ntfy (texto puro + cabeçalhos) — funciona com ntfy.sh ou instância própria
            data = message.encode()
            headers = {"Title": title.encode("ascii", "ignore").decode() or "Orbita",
                       "Tags": "alarm_clock", "Priority": "high"}
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        with outbound.time_limit(WEBHOOK_SECONDS), _webhook_opener.open(req, timeout=10):
            pass  # basta o código da resposta: o corpo pode não ter fim
        log.info("webhook enviado: %s", kind)
        return ""
    except urllib.error.HTTPError as exc:
        log.warning("falha ao enviar webhook: %s", exc)
        return f"o serviço respondeu com o erro {exc.code}"
    except Exception as exc:  # noqa: BLE001
        log.warning("falha ao enviar webhook: %s", exc)
        return "o serviço não respondeu"


def check_alerts_once() -> None:
    with db() as conn:
        owners = [
            r["owner"] for r in conn.execute(
                "SELECT DISTINCT owner FROM daily_sessions WHERE status IN ('working','paused')"
            )
        ]
        to_send = []
        for owner in owners:
            if owner != WIDGET_OWNER and not allowed_subject(owner):
                continue  # perdeu o acesso com a jornada aberta
            settings = get_settings(conn, owner)
            url = settings.get("webhook_url")
            if not url:
                continue
            rows = conn.execute(
                "SELECT * FROM daily_sessions WHERE owner = ? AND status IN ('working','paused')", (owner,)
            ).fetchall()
            for r in rows:
                p = day_payload(conn, owner, dict(r))
                anchor = p["last_event"]["ts"] if p["last_event"] else ""
                for a in p["alerts"]:
                    key = (owner, p["session_id"], a["kind"],
                           anchor if a["kind"] == "pause_too_long" else p["work_date"])
                    if key in _sent_alerts:
                        continue
                    to_send.append((key, url, settings.get("webhook_format", "ntfy"), a["message"], a["kind"]))
    for key, url, fmt, message, kind in to_send:
        if not send_webhook(url, fmt, "Orbita", message, kind):
            _sent_alerts.add(key)  # só o que chegou: o resto tenta de novo no próximo ciclo


def _copy_db(target: str) -> None:
    """Cópia consistente do SQLite, segura com o app rodando."""
    src, dst = sqlite3.connect(DB_PATH), sqlite3.connect(target)
    try:
        src.backup(dst)
        dst.execute("PRAGMA journal_mode = DELETE")  # um arquivo só
        if dst.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise RuntimeError("a cópia saiu com defeito")
    finally:
        dst.close()
        src.close()


def backup_files() -> list[Path]:
    """As cópias automáticas, da mais nova para a mais antiga. Outros arquivos da pasta não são nossos."""
    files = BACKUP_DIR.glob("orbita-*.db") if BACKUP_DIR.is_dir() else []
    ours = [f for f in files if re.fullmatch(r"orbita-\d{4}-\d\d-\d\d(-antes-[\d.]+)?\.db", f.name)]
    return sorted(ours, key=lambda f: (f.name[7:17], f.stat().st_mtime_ns), reverse=True)


def startup_backup() -> None:
    """Antes de uma versão nova mexer no banco, guarda uma cópia de agora, mesmo que já exista a de hoje."""
    marker = BACKUP_DIR / "versao.txt"
    made, last = daily_backup(), marker.read_text().strip() if marker.exists() else ""
    if BACKUP_KEEP <= 0 or last == APP_VERSION or not Path(DB_PATH).exists():
        return
    if not made:
        daily_backup(f"-antes-{APP_VERSION}")
    marker.write_text(APP_VERSION)


def daily_backup(suffix: str = "") -> Optional[Path]:
    """Guarda a cópia de hoje, se ainda não existe, e apaga as dos dias que passam de BACKUP_KEEP."""
    target = BACKUP_DIR / f"orbita-{now_local():%Y-%m-%d}{suffix}.db"
    if BACKUP_KEEP <= 0 or target.exists() or not Path(DB_PATH).exists():
        return None
    BACKUP_DIR.mkdir(mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=BACKUP_DIR, suffix=".tmp")
    os.close(fd)
    try:
        _copy_db(tmp)
        os.replace(tmp, target)  # só vira backup depois de pronto e conferido
    finally:
        Path(tmp).unlink(missing_ok=True)
    files = backup_files()
    kept = sorted({f.name[7:17] for f in files}, reverse=True)[:BACKUP_KEEP]
    for old in files:
        if old.name[7:17] not in kept:
            old.unlink(missing_ok=True)
    log.info("backup guardado: %s", target.name)
    return target


async def backup_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(daily_backup)
        except Exception as exc:  # noqa: BLE001
            log.warning("backup automático falhou: %s", exc)
        await asyncio.sleep(1800)


async def alert_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(check_alerts_once)
        except Exception as exc:  # noqa: BLE001
            log.warning("verificação de alertas falhou: %s", exc)
        await asyncio.sleep(ALERT_INTERVAL)


async def calendar_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(calendars.sync_all)
        except Exception as exc:  # noqa: BLE001
            log.warning("atualização das agendas falhou: %s", exc)
        await asyncio.sleep(CALENDAR_INTERVAL)


def _prune_failed_logins() -> None:
    """_failed_logins nunca é limpo sozinho (uma entrada só some quando aquele
    IP loga com sucesso), então, sem isso, ele cresce sem limite com o tempo —
    mais ainda se alguém variar o IP de origem a cada tentativa."""
    now = time.time()
    for ip in list(_failed_logins.keys()):
        kept = [t for t in _failed_logins[ip] if now - t < 900]
        if kept:
            _failed_logins[ip] = kept
        else:
            _failed_logins.pop(ip, None)


async def failed_login_prune_loop() -> None:
    while True:
        await asyncio.sleep(300)
        try:
            _prune_failed_logins()
        except Exception as exc:  # noqa: BLE001
            log.warning("limpeza de tentativas de login falhou: %s", exc)


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        startup_backup()
    except Exception as exc:  # noqa: BLE001
        log.warning("backup automático falhou: %s", exc)
    init_db()
    if (GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET) and not GOOGLE_ENABLED:
        log.warning("Login com Google desativado: defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET.")
    if GOOGLE_ENABLED and not ADMIN_EMAILS:
        with db() as _conn:
            has_invited = _conn.execute("SELECT 1 FROM invited_emails LIMIT 1").fetchone() is not None
        if not has_invited:
            log.warning("ADMIN_EMAILS vazio e ninguém convidado: login com Google ficará indisponível"
                        " até definir ADMIN_EMAILS.")
    if not APP_PIN and not GOOGLE_ENABLED:
        log.warning("Nem APP_PIN nem login com Google configurados: o login pelo navegador ficará indisponível.")
    if APP_PIN == PUBLISHED_PIN:
        log.warning("O APP_PIN em uso é o que vinha de exemplo no repositório, que é público: qualquer pessoa pode entrar. Troque-o.")
    if not API_TOKEN:
        log.warning("API_TOKEN não definido: os endpoints de widget ficarão indisponíveis.")
    if GOOGLE_ENABLED and not ADMIN_EMAILS:
        log.warning("ADMIN_EMAILS vazio: /api/backup só pode ser usado com o token de API.")
    task = asyncio.create_task(alert_loop()) if ALERT_INTERVAL > 0 else None
    backup_task = asyncio.create_task(backup_loop()) if BACKUP_KEEP > 0 else None
    prune_task = asyncio.create_task(failed_login_prune_loop())
    calendar_task = asyncio.create_task(calendar_loop()) if CALENDAR_INTERVAL > 0 else None
    yield
    if task:
        task.cancel()
    prune_task.cancel()
    if backup_task:
        backup_task.cancel()
    if calendar_task:
        calendar_task.cancel()


app = FastAPI(title="Orbita", version=APP_VERSION, lifespan=lifespan, docs_url="/api/docs", redoc_url=None,
              openapi_url="/api/openapi.json")


@app.exception_handler(OverflowError)
@app.exception_handler(UnicodeEncodeError)
async def odd_value(_: Request, exc: Exception):
    """Número grande demais para o banco ou texto que não é texto: é erro de quem pediu, não do servidor."""
    return JSONResponse({"detail": "Valor inválido."}, status_code=422)


class BodyLimit:
    """Recusa pedidos grandes antes de guardá-los na memória: o contêiner tem 256 MB."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        limit = MAX_IMPORT_BYTES if scope["path"] == "/api/planner/import" else MAX_BODY_BYTES
        too_big = JSONResponse({"detail": "Conteúdo grande demais."}, status_code=413, headers={"Connection": "close"})
        length = dict(scope["headers"]).get(b"content-length", b"0")
        if not length.isdigit() or int(length) > limit:
            return await too_big(scope, receive, send)
        seen, answered = 0, False

        async def counted():
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:  # enviado aos pedaços, sem dizer o tamanho
                raise HTTPException(413, "Conteúdo grande demais.")
            return message

        async def reply(message):
            nonlocal answered
            if seen <= limit:
                return await send(message)
            if not answered:  # a rota transforma a recusa em erro 400: responde o motivo certo
                answered = True
                await too_big(scope, receive, send)
        await self.app(scope, counted, reply)


@app.middleware("http")
async def no_cache_api(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
    return response


app.add_middleware(BodyLimit)  # por último: é o primeiro a ver o pedido


# ---------------------------------------------------------------------------
# Modelos de entrada
# ---------------------------------------------------------------------------
class LoginIn(BaseModel):
    pin: str


class SyncItem(BaseModel):
    client_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    action: Literal["play", "pause", "stop_end", "stop_pause", "company", "personal", "personal_pause", "personal_stop"]
    item_id: Optional[int] = None  # plano escolhido, em "company" e "personal"
    ts: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$")
    note: Optional[str] = Field(None, max_length=500)
    owner: Optional[str] = Field(None, max_length=300)  # conta que estava aberta no aparelho na hora do toque
    manual: bool = False  # horário informado pela pessoa


class SyncIn(BaseModel):
    events: list[SyncItem] = Field(max_length=500)


class EventIn(BaseModel):
    event_type: Literal["start", "pause", "resume", "stop"]
    time: str = Field(description="HH:MM ou HH:MM:SS, ou timestamp ISO completo")
    note: Optional[str] = None


class TaskIn(BaseModel):
    item_id: Optional[int] = None  # vazio: "Sem plano"
    time: str = Field(description="HH:MM ou HH:MM:SS")
    end: Optional[str] = None      # só nos projetos pessoais


class EventPatch(BaseModel):
    time: Optional[str] = None
    event_type: Optional[Literal["start", "pause", "resume", "stop"]] = None
    note: Optional[str] = None


class SessionPatch(BaseModel):
    tag: Optional[str] = None
    note: Optional[str] = None


class HolidayIn(BaseModel):
    date: date
    name: str = Field(min_length=1, max_length=80)

    @field_validator("date")
    @classmethod
    def _date(cls, v):
        if not 1970 <= v.year <= 2100:
            raise ValueError("Use uma data entre 1970 e 2100")
        return v


class InviteIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def _email(cls, v):
        v = v.strip().lower()
        if "@" not in v or " " in v or v.startswith("@") or v.endswith("@"):
            raise ValueError("E-mail inválido")
        return v


class SettingsIn(BaseModel):
    weekday_targets: Optional[list[int]] = None
    targets_for_past: bool = False  # a carga vale também para os dias já passados
    lunch_goal_minutes: Optional[int] = Field(None, ge=0, le=600)
    pause_alert_minutes: Optional[int] = Field(None, ge=1, le=1440)
    max_continuous_minutes: Optional[int] = Field(None, ge=60, le=2880)
    tags: Optional[list[str]] = None
    default_tag: Optional[str] = None
    webhook_url: Optional[str] = None
    webhook_format: Optional[Literal["ntfy", "json"]] = None

    @field_validator("weekday_targets")
    @classmethod
    def _targets(cls, v):
        if v is not None and (len(v) != 7 or any(x < 0 or x > 1440 for x in v)):
            raise ValueError("weekday_targets precisa de 7 valores entre 0 e 1440 minutos")
        return v

    @field_validator("webhook_url")
    @classmethod
    def _url(cls, v):
        if v and not v.startswith(("http://", "https://")):
            raise ValueError("webhook_url precisa começar com http:// ou https://")
        if v and not _is_safe_webhook_url(v):
            raise ValueError(
                "webhook_url precisa apontar para um host público — endereços internos,"
                " locais ou privados não são aceitos."
            )
        return v


def _csv_safe(value: str) -> str:
    """Evita injeção de fórmula: um valor começando com =, +, -, @ ou tab é
    interpretado como fórmula pelo Excel/Google Sheets ao abrir o CSV. Como
    tags, observações e nomes de feriado são texto livre informado pelos
    próprios usuários, prefixamos com um apóstrofo nesses casos."""
    if value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def check_day(work_date: str) -> date:
    """O dia escrito como AAAA-MM-DD, entre 1970 e 2100."""
    try:
        day = date.fromisoformat(work_date)
    except ValueError:
        day = None
    if not day or day.isoformat() != work_date or not 1970 <= day.year <= 2100:
        raise HTTPException(422, "Data inválida (use YYYY-MM-DD)")
    return day


def resolve_ts(work_date: str, value: str) -> str:
    day, value = check_day(work_date), value.strip()
    try:
        if "T" in value or len(value) > 8:
            ts = datetime.strptime(value.replace(" ", "T"), TS_FMT if value.count(":") == 2 else "%Y-%m-%dT%H:%M")
            if not 0 <= (ts.date() - day).days <= 2:  # a jornada pode virar a noite, não cair em outra semana
                raise HTTPException(422, "Esse horário é de outro dia.")
            return fmt_ts(ts)
        parts = [int(p) for p in value.split(":")]
        while len(parts) < 3:
            parts.append(0)
        h, m, s = parts
        base = datetime.fromisoformat(work_date)
        return fmt_ts(base.replace(hour=h, minute=m, second=s))
    except (ValueError, TypeError):
        raise HTTPException(422, f"Horário inválido: {value!r}")


# ---------------------------------------------------------------------------
# Rotas: autenticação
# ---------------------------------------------------------------------------
@app.post("/api/login")
def login(body: LoginIn, request: Request, response: Response):
    ip = request.client.host if request.client else "?"
    recent = [t for t in _failed_logins.get(ip, []) if time.time() - t < 900]
    if len(recent) >= 8:
        raise HTTPException(429, "Muitas tentativas. Aguarde alguns minutos.")
    if not APP_PIN or not hmac.compare_digest(body.pin.encode(), APP_PIN.encode()):
        recent.append(time.time())
        _failed_logins[ip] = recent
        time.sleep(0.6)
        raise HTTPException(401, "PIN incorreto")
    _failed_logins.pop(ip, None)
    set_session(response, "pin")
    return {"ok": True, "owner": "pin"}


@app.post("/api/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/auth/config")
def auth_config():
    """Público: diz à tela de login quais métodos mostrar."""
    return {"pin": bool(APP_PIN), "google": GOOGLE_ENABLED}


@app.get("/api/me")
def me(ident: tuple[str, str] = Depends(identity)):
    who, owner = ident
    if owner.startswith("google:"):
        return {"via": "google", "email": owner[7:], "owner": owner, "admin": owner[7:] in ADMIN_EMAILS,
                "holidays": can_edit_holidays(owner)}
    return {"via": owner if who == "web" else who, "email": None, "owner": owner, "admin": False, "holidays": True}


def _redirect_uri(request: Request) -> str:
    base = PUBLIC_URL or str(request.base_url).rstrip("/")
    return f"{base}/api/auth/google/callback"


def _login_error(code: str) -> RedirectResponse:
    resp = RedirectResponse(f"/?auth_error={code}", status_code=303)
    resp.delete_cookie(OAUTH_COOKIE, path="/api/auth/google")
    return resp


def google_exchange_code(code: str, verifier: str, redirect_uri: str) -> dict:
    """Troca o código pelo id_token direto com o Google (via TLS) e devolve as claims.

    Como o id_token chega diretamente do endpoint de token do Google, o OpenID Connect
    (Core §3.1.3.7) permite validar só as claims, sem checar a assinatura.
    """
    data = urllib.parse.urlencode({
        "code": code, "client_id": GOOGLE_CLIENT_ID, "client_secret": GOOGLE_CLIENT_SECRET,
        "redirect_uri": redirect_uri, "grant_type": "authorization_code", "code_verifier": verifier,
    }).encode()
    req = urllib.request.Request(GOOGLE_TOKEN_URL, data=data,
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=10) as r:
        token = json.load(r)
    return json.loads(_b64d(token["id_token"].split(".")[1]))


@app.get("/api/auth/google/login", include_in_schema=False)
def google_login(request: Request, main: bool = False):
    if not GOOGLE_ENABLED:
        return _login_error("config")
    # O Google devolve sempre para PUBLIC_URL, e o cookie de verificação só vale no endereço em que nasceu: quem abriu por
    # outro endereço vai antes para o principal. `main` marca que já foi, para um proxy que troca o Host não virar um vaivém.
    if PUBLIC_URL and not main and request.url.netloc.lower() != urllib.parse.urlsplit(PUBLIC_URL).netloc.lower():
        return RedirectResponse(f"{PUBLIC_URL}/api/auth/google/login?main=1", status_code=302)
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    challenge = _b64e(hashlib.sha256(verifier.encode()).digest())
    params = {
        "client_id": GOOGLE_CLIENT_ID, "redirect_uri": _redirect_uri(request), "response_type": "code",
        "scope": "openid email", "state": state, "nonce": nonce, "prompt": "select_account",
        "code_challenge": challenge, "code_challenge_method": "S256",
    }
    with db() as conn:
        authorized = ADMIN_EMAILS | {r["email"] for r in conn.execute("SELECT email FROM invited_emails")}
    if len(authorized) == 1:
        params["login_hint"] = next(iter(authorized))
    resp = RedirectResponse(f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}", status_code=302)
    payload = f"{state}.{nonce}.{verifier}.{int(time.time()) + 600}"
    # SameSite=Lax: o cookie precisa voltar no redirecionamento vindo do Google
    resp.set_cookie(OAUTH_COOKIE, f"{payload}.{_sign(payload)}", max_age=600, httponly=True,
                    samesite="lax", secure=COOKIE_SECURE, path="/api/auth/google")
    return resp


@app.get("/api/auth/google/callback", include_in_schema=False)
def google_callback(request: Request, code: Optional[str] = None, state: Optional[str] = None,
                    error: Optional[str] = None):
    if not GOOGLE_ENABLED:
        return _login_error("config")
    if error:
        return _login_error("denied")
    try:
        c_state, c_nonce, verifier, exp, sig = request.cookies.get(OAUTH_COOKIE, "").split(".")
    except ValueError:
        return _login_error("state")
    if (not hmac.compare_digest(sig, _sign(f"{c_state}.{c_nonce}.{verifier}.{exp}"))
            or int(exp) < time.time() or not state or not hmac.compare_digest(state, c_state) or not code):
        return _login_error("state")
    try:
        claims = google_exchange_code(code, verifier, _redirect_uri(request))
    except (urllib.error.URLError, KeyError, ValueError, IndexError) as exc:
        log.warning("falha na troca do código OAuth: %s", exc)
        return _login_error("token")
    email = str(claims.get("email", "")).lower()
    valid = (
        claims.get("iss") in ("accounts.google.com", "https://accounts.google.com")
        and claims.get("aud") == GOOGLE_CLIENT_ID
        and int(claims.get("exp", 0)) > time.time()
        and claims.get("nonce") == c_nonce
    )
    if not valid:
        return _login_error("token")
    if not claims.get("email_verified") or not _is_invited(email):
        log.warning("login Google recusado para %s", email or "?")
        return _login_error("email")
    log.info("login Google: %s", email)
    resp = RedirectResponse("/", status_code=303)
    resp.delete_cookie(OAUTH_COOKIE, path="/api/auth/google")
    set_session(resp, f"google:{email}")
    return resp


@app.get("/api/health")
def health():
    return {"ok": True, "version": APP_VERSION, "time": fmt_ts(now_local()), "tz": TZ_NAME}


# ---------------------------------------------------------------------------
# Rotas: ações rápidas e status (widget / PWA)
# ---------------------------------------------------------------------------
STATE_ICON = {"idle": "○", "working": "▶", "paused": "❚❚", "closed": "■"}
STATE_LABEL = {"idle": "Não iniciado", "working": "Trabalhando", "paused": "Em pausa", "closed": "Encerrado"}


def compact_status(p: dict) -> dict:
    exit_hm = p["expected_exit"][11:16] if p["expected_exit"] else None
    parts = [f"Falta o fim da jornada de {date.fromisoformat(p['work_date']):%d/%m}"] if p["missing_end"] else [f"{STATE_ICON[p['state']]} {STATE_LABEL[p['state']]}", hm(p["worked_seconds"])]
    if exit_hm and p["remaining_seconds"] > 0:
        parts.append(f"sai {exit_hm}")
    elif p["target_minutes"] and not p["missing_end"]:
        parts.append(f"saldo {hm(p['balance_seconds'], signed=True)}")
    return {
        "state": p["state"],
        "state_label": STATE_LABEL[p["state"]],
        "work_date": p["work_date"],
        "worked": hm(p["worked_seconds"]),
        "worked_seconds": p["worked_seconds"],
        "pause": hm(p["pause_seconds"]),
        "pause_seconds": p["pause_seconds"],
        "balance": hm(p["balance_seconds"], signed=True),
        "balance_seconds": p["balance_seconds"],
        "target": hm(p["target_minutes"] * 60),
        "expected_exit": exit_hm,
        "expected_exit_with_lunch": p["expected_exit_with_lunch"][11:16] if p["expected_exit_with_lunch"] else None,
        "last_event": (
            {"type": p["last_event"]["type"], "time": p["last_event"]["ts"][11:19]} if p["last_event"] else None
        ),
        "tag": p["tag"],
        "alerts": [a["message"] for a in p["alerts"]],
        "text": " · ".join(parts),
    }


def _render(p: dict, full: bool, plain: bool):
    if plain:  # texto curto, ideal para toast do HTTP Shortcuts / Tasker
        return PlainTextResponse(compact_status(p)["text"])
    return p if full else compact_status(p)


@app.get("/api/status")
def status(full: bool = False, plain: bool = False, ident: tuple[str, str] = Depends(status_identity)):
    who, owner = ident
    with db() as conn:
        p = current_payload(conn, owner)
    if who == "web":  # a tela confere se ainda é a conta dela
        p["owner"] = owner
    return _render(p, full, plain)


def _action(action: str, who: str, owner: str, note: Optional[str], full: bool, plain: bool = False):
    with db(write=True) as conn:
        try:
            p = apply_action(conn, owner, action, "api" if who == "api" else "web", note)
        except HTTPException as exc:
            if plain:
                return PlainTextResponse(f"⚠ {exc.detail}", status_code=exc.status_code)
            raise
    return _render(p, full, plain)


@app.api_route("/api/action/play", methods=["POST", "GET"])
def action_play(note: Optional[str] = None, full: bool = False, plain: bool = False,
                ident: tuple[str, str] = Depends(identity)):
    who, owner = ident
    return _action("play", who, owner, note, full, plain)


@app.api_route("/api/action/pause", methods=["POST", "GET"])
def action_pause(note: Optional[str] = None, full: bool = False, plain: bool = False,
                ident: tuple[str, str] = Depends(identity)):
    who, owner = ident
    return _action("pause", who, owner, note, full, plain)


@app.api_route("/api/action/stop", methods=["POST", "GET"])
def action_stop(
    mode: Optional[Literal["end", "pause"]] = Query(None, description="end = encerrar dia | pause = apenas pausa"),
    note: Optional[str] = None,
    full: bool = False,
    plain: bool = False,
    ident: tuple[str, str] = Depends(identity),
):
    """Trava de segurança: sem `mode` explícito nada é gravado e a API pede confirmação."""
    who, owner = ident
    if mode is None:
        return JSONResponse(
            status_code=409,
            content={
                "detail": "Confirmação necessária: você está encerrando o expediente de hoje ou fazendo apenas uma pausa?",
                "needs_confirmation": True,
                "options": {"end": "/api/action/stop?mode=end", "pause": "/api/action/stop?mode=pause"},
            },
        )
    return _action("stop_end" if mode == "end" else "stop_pause", who, owner, note, full, plain)


@app.post("/api/sync")
def sync(body: SyncIn, ident: tuple[str, str] = Depends(identity)):
    """Recebe a fila de marcações feitas sem internet, em ordem de horário."""
    _, owner = ident
    now = now_local()
    results = []
    with db(write=True) as conn:
        for item in sorted(body.events, key=lambda e: e.ts):
            try:
                if not 1970 <= parse_ts(item.ts).year <= 2100:
                    raise ValueError
            except ValueError:
                results.append({"client_id": item.client_id, "status": "invalid", "reason": "Horário inválido"})
                continue
            if item.owner and item.owner != owner:  # outra conta entrou neste aparelho: a fila dela espera por ela
                results.append({"client_id": item.client_id, "status": "other"})
                continue
            if item.action not in ACTION_MAP:
                results.append(sync_task(conn, owner, item.client_id, item.action, item.ts, item.item_id, now))
                continue
            results.append(sync_event(conn, owner, item.client_id, item.action, item.ts, item.note, now, item.manual))
        status_payload = current_payload(conn, owner, now)
    return {"results": results, "status": status_payload, "owner": owner}


@app.get("/api/conflicts")
def list_conflicts(ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM sync_conflicts WHERE owner = ? AND dismissed = 0 ORDER BY ts", (owner,)
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/conflicts/{conflict_id}/dismiss")
def dismiss_conflict(conflict_id: int, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db() as conn:
        conn.execute("UPDATE sync_conflicts SET dismissed = 1 WHERE id = ? AND owner = ?", (conflict_id, owner))
    return {"ok": True}


# ---------------------------------------------------------------------------
# Rotas: dias, eventos e edição manual
# ---------------------------------------------------------------------------
def _next_day(ts: str) -> str:
    return fmt_ts(parse_ts(ts) + timedelta(days=1))


def _fit(evs: list[dict], moment: dict, value: str, work_date: str, near: Optional[str] = None) -> dict:
    """Coloca uma marcação na jornada. "01:30" numa jornada que virou a noite é do dia seguinte: vale o dia em que
    a sequência fecha, começando pelo mais perto do horário de antes (`near`). Devolve a marcação com `ts`."""
    first = resolve_ts(work_date, value)
    options = [first]
    if len(value.strip()) <= 8 and "T" not in value:
        options.append(_next_day(first))
        if near:
            options.sort(key=lambda t: abs(parse_ts(t) - parse_ts(near)))
    error = None
    for n, ts in enumerate(options):
        out = sorted([*evs, {**moment, "ts": ts}], key=lambda e: (e["ts"], e["id"]))
        try:
            validate_sequence(out)
            if parse_ts(ts) > now_local() + timedelta(minutes=1):
                raise HTTPException(422, "Esse horário ainda não chegou.")
            if n and parse_ts(ts) - parse_ts(out[0]["ts"]) > timedelta(minutes=FORGOTTEN_MINUTES):
                raise HTTPException(422, "Esse horário fica longe demais do início da jornada.")
            return {**moment, "ts": ts}
        except HTTPException as exc:
            error = error or exc
    raise error


def _shared(conn: sqlite3.Connection, owner: str, session: dict) -> tuple[float, str]:
    """Segundos que a jornada divide com outras da conta, que contariam em dobro, e a data da primeira delas.
    A jornada em correção vale até a última marcação, para dar para montar o dia aos poucos; as outras, até agora se estiverem abertas."""
    evs, now, settings = session_events(conn, session["id"]), now_local(), get_settings(conn, owner)
    if not evs:
        return 0, ""
    last = parse_ts(evs[-1]["ts"])
    mine = [(a, b) for _, a, b in worklog.intervals(evs, last)]
    if evs[-1]["event_type"] != "stop":
        mine.append((last, last + timedelta(seconds=1)))
    day, total, where = date.fromisoformat(session["work_date"]), 0.0, ""
    for s in conn.execute("SELECT id, work_date FROM daily_sessions WHERE owner = ? AND id <> ? AND work_date BETWEEN ? AND ? ORDER BY work_date",
                          (owner, session["id"], (day - timedelta(days=3)).isoformat(), (day + timedelta(days=3)).isoformat())).fetchall():
        others = session_events(conn, s["id"])
        if not others:
            continue
        until = parse_ts(others[-1]["ts"]) if is_forgotten(others, now, settings) else now
        seconds = worklog.overlap(mine, [(a, b) for _, a, b in worklog.intervals(others, until)])
        total, where = total + seconds, where or (s["work_date"] if seconds else "")
    return total, where


def _refuse_overlap(conn: sqlite3.Connection, owner: str, session: dict, before: float) -> None:
    """Recusa a mudança que cruza outra jornada. Uma sobreposição antiga pode diminuir, nunca crescer."""
    after, where = _shared(conn, owner, session)
    if after > before:
        raise HTTPException(422, f"Esse horário cruza a jornada de {date.fromisoformat(where):%d/%m}, e as horas contariam em dobro. Confira as marcações dos dois dias.")


def _session_by_date(conn: sqlite3.Connection, owner: str, work_date: str, create: bool = False) -> Optional[dict]:
    check_day(work_date)
    row = conn.execute(
        "SELECT * FROM daily_sessions WHERE owner = ? AND work_date = ?", (owner, work_date)
    ).fetchone()
    if row:
        return dict(row)
    return get_or_create_session(conn, owner, work_date) if create else None


def _event_session_or_404(conn: sqlite3.Connection, owner: str, event_id: int) -> tuple[dict, dict]:
    """Busca o evento e a sessão-dona, garantindo que pertencem ao `owner` atual.
    Evento de outro usuário é tratado como inexistente (não vaza se existe ou não)."""
    ev = conn.execute("SELECT * FROM time_events WHERE id = ?", (event_id,)).fetchone()
    if not ev:
        raise HTTPException(404, "Evento não encontrado")
    ev = dict(ev)
    s = conn.execute("SELECT * FROM daily_sessions WHERE id = ?", (ev["session_id"],)).fetchone()
    s = dict(s) if s else None
    if not s or s["owner"] != owner:
        raise HTTPException(404, "Evento não encontrado")
    return ev, s


@app.get("/api/day/{work_date}")
def get_day(work_date: str, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db() as conn:
        s = _session_by_date(conn, owner, work_date) or {
            "work_date": work_date, "id": None, "tag": None, "note": None,
        }
        return day_payload(conn, owner, s)


# Colunas que patch_day pode alterar. SessionPatch só declara estes dois campos,
# então `k` nunca viria de fora disso — mas mantemos a lista explícita como
# segunda trava, para que uma mudança futura no modelo não vire um SQL
# arbitrário por engano.
_SESSION_PATCH_COLUMNS = {"tag", "note"}


@app.patch("/api/day/{work_date}")
def patch_day(work_date: str, body: SessionPatch, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db(write=True) as conn:
        s = _session_by_date(conn, owner, work_date, create=True)
        fields = body.model_dump(exclude_unset=True)
        for k, v in fields.items():
            if k not in _SESSION_PATCH_COLUMNS:
                raise HTTPException(400, f"Campo não permitido: {k}")
            conn.execute(f"UPDATE daily_sessions SET {k} = ?, updated_at = ? WHERE id = ?",
                         (v or None, fmt_ts(now_local()), s["id"]))
        s = _session_by_date(conn, owner, work_date)
        return day_payload(conn, owner, s)


@app.post("/api/day/{work_date}/events", status_code=201)
def add_event(work_date: str, body: EventIn, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db(write=True) as conn:
        s = _session_by_date(conn, owner, work_date, create=True)
        ts = _fit(session_events(conn, s["id"]), {"event_type": body.event_type, "id": 10**12}, body.time, work_date)["ts"]
        shared = _shared(conn, owner, s)[0]
        n = now_local()
        conn.execute(
            "INSERT INTO time_events (session_id, event_type, ts, source, note, original_ts, edited_at, created_at)"
            " VALUES (?, ?, ?, 'manual', ?, NULL, ?, ?)",
            (s["id"], body.event_type, ts, body.note, fmt_ts(n), fmt_ts(n)),
        )
        _refuse_overlap(conn, owner, s, shared)
        if body.event_type in ("start", "resume"):
            worklog.close_personal(conn, owner, ts, n)
        refresh_status(conn, s["id"])
        return day_payload(conn, owner, _session_by_date(conn, owner, work_date))


@app.patch("/api/events/{event_id}")
def patch_event(event_id: int, body: EventPatch, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db(write=True) as conn:
        ev, s = _event_session_or_404(conn, owner, event_id)
        new_type = body.event_type or ev["event_type"]
        rest = [e for e in session_events(conn, s["id"]) if e["id"] != event_id]
        if body.time and body.time != ev["ts"][11:]:
            new_ts = _fit(rest, {"event_type": new_type, "id": event_id}, body.time, s["work_date"], ev["ts"])["ts"]
        else:  # só a observação ou o tipo: a hora fica como está
            new_ts = ev["ts"]
            validate_sequence(sorted([*rest, {**ev, "event_type": new_type}], key=lambda e: (e["ts"], e["id"])))
        changed = new_ts != ev["ts"] or new_type != ev["event_type"]
        shared = _shared(conn, owner, s)[0]
        conn.execute(
            "UPDATE time_events SET ts = ?, event_type = ?, note = ?, original_ts = COALESCE(original_ts, ?),"
            " edited_at = ? WHERE id = ?",
            (new_ts, new_type, body.note if body.note is not None else ev["note"],
             ev["ts"] if changed else None, fmt_ts(now_local()), event_id),
        )
        if changed:
            _refuse_overlap(conn, owner, s, shared)
        refresh_status(conn, s["id"])
        return day_payload(conn, owner, _session_by_date(conn, owner, s["work_date"]))


def _day_span(conn: sqlite3.Connection, owner: str, work_date: str, session: Optional[dict], now: datetime) -> tuple[str, str]:
    """De quando a quando vão os registros de um dia: da meia-noite, ou do fim do turno da véspera que a passou,
    até a meia-noite seguinte, ou até o fim da jornada que a passou."""
    midnight = datetime.fromisoformat(work_date)
    settings = get_settings(conn, owner)

    def end(s: Optional[dict]) -> datetime:
        evs = session_events(conn, s["id"]) if s else []
        if not evs:
            return datetime.min
        still = replay_state(evs) in ("working", "paused") and not is_forgotten(evs, now, settings)
        return now if still else parse_ts(evs[-1]["ts"])
    eve = _session_by_date(conn, owner, (midnight - timedelta(days=1)).date().isoformat()) if work_date > "1970-01-01" else None
    return fmt_ts(max(midnight, end(eve))), fmt_ts(max(midnight + timedelta(days=1), end(session)))


@app.delete("/api/day/{work_date}/events")
def clear_day(work_date: str, ident: tuple[str, str] = Depends(identity)):
    """Apaga todas as marcações do dia de uma vez (sem validar sequência passo a
    passo, já que ao final não sobra nenhum evento para formar uma sequência)."""
    _, owner = ident
    with db(write=True) as conn:
        s = _session_by_date(conn, owner, work_date)
        now = now_local()
        low, high = _day_span(conn, owner, work_date, s, now)
        worklog.clear_day(conn, owner, low, high, now)
        if not s:
            return day_payload(conn, owner, {"work_date": work_date, "id": None, "tag": None, "note": None})
        conn.execute("DELETE FROM time_events WHERE session_id = ?", (s["id"],))
        refresh_status(conn, s["id"])
        return day_payload(conn, owner, _session_by_date(conn, owner, work_date))


@app.delete("/api/events/{event_id}")
def delete_event(event_id: int, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db(write=True) as conn:
        ev, s = _event_session_or_404(conn, owner, event_id)
        evs = [e for e in session_events(conn, s["id"]) if e["id"] != event_id]
        validate_sequence(evs)
        conn.execute("DELETE FROM time_events WHERE id = ?", (event_id,))
        refresh_status(conn, s["id"])
        return day_payload(conn, owner, _session_by_date(conn, owner, s["work_date"]))


# ---------------------------------------------------------------------------
# Em que plano estou trabalhando (app/worklog.py)
# ---------------------------------------------------------------------------
@app.get("/api/tasks/options")
def task_options(ident: tuple[str, str] = Depends(identity)):
    with db() as conn:
        return worklog.options(conn, ident[1], now_local().date())


def _task_times(conn: sqlite3.Connection, owner: str, day: str, body: TaskIn, personal: bool, own: tuple = (), until: Optional[str] = None) -> tuple[str, Optional[str]]:
    """`own`: as linhas do registro que está sendo corrigido, que não cruzam com ele mesmo; `until`: onde ele já terminava, para quem não informa o fim."""
    now, start = now_local(), resolve_ts(day, body.time)
    end = resolve_ts(day, body.end) if body.end and personal else None
    if end and end <= start:  # passou da meia-noite
        end = fmt_ts(parse_ts(end) + timedelta(days=1))
    if parse_ts(end or start) > now + timedelta(minutes=1):
        raise HTTPException(422, "Não é possível registrar um horário no futuro.")
    if personal:
        low = (date.fromisoformat(start[:10]) - timedelta(days=1)).isoformat()
        for s in conn.execute("SELECT id FROM daily_sessions WHERE owner = ? AND work_date BETWEEN ? AND ?", (owner, low, (end or start)[:10])).fetchall():
            for state, a, b in worklog.intervals(session_events(conn, s["id"]), now):
                if state == "working" and a < parse_ts(end or start) + timedelta(seconds=not end) and parse_ts(start) < b:
                    raise HTTPException(422, f"A jornada estava em andamento das {a:%H:%M} às {b:%H:%M}. Marque a pausa da empresa antes.")
        other = worklog.clash(conn, owner, start, end or (until if until and until > start else None), now, own)
        if other:
            title, a, b = other
            when = f"das {a[11:16]} às {b[11:16]}" if b else f"em andamento desde as {a[11:16]}"
            raise HTTPException(422, f"Esse horário cruza com {title}, {when}. Corrija um dos dois antes.")
    return start, end


@app.post("/api/day/{work_date}/tasks", status_code=201)
def add_task(work_date: str, body: TaskIn, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    check_day(work_date)
    with db(write=True) as conn:
        pick = worklog.item(conn, owner, body.item_id)
        if body.item_id is not None and not pick:
            raise HTTPException(404, "Plano não encontrado")
        personal = bool(pick and pick["personal"])
        if personal and not body.end and work_date != now_local().date().isoformat():
            raise HTTPException(422, "Informe até que horas foi o projeto pessoal.")
        start, end = _task_times(conn, owner, work_date, body, personal)
        s = _session_by_date(conn, owner, work_date)
        evs = session_events(conn, s["id"]) if s else []
        if not personal and evs and start < evs[0]["ts"] and _next_day(start) <= evs[-1]["ts"]:
            start = _next_day(start)  # a jornada virou a noite
        now = now_local()
        task_id = worklog.add(conn, owner, start, "personal" if personal else "company", body.item_id, now)
        if end:
            worklog.add(conn, owner, end, "personal_stop", None, now)
        if personal:
            worklog.settle(conn, owner, task_id, end)
    return {"ok": True}


def _task_or_404(conn: sqlite3.Connection, owner: str, task_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM time_tasks WHERE id = ? AND owner = ?", (task_id, owner)).fetchone()
    if not row:
        raise HTTPException(404, "Registro não encontrado")
    return row


@app.put("/api/tasks/{task_id}")
def save_task(task_id: int, body: TaskIn, ident: tuple[str, str] = Depends(identity)):
    """Corrige o plano e os horários. Empresa e pessoal não se misturam: para trocar, exclua e inclua."""
    _, owner = ident
    with db(write=True) as conn:
        row = _task_or_404(conn, owner, task_id)
        personal, same = row["kind"] == "personal", body.item_id == row["item_id"]
        pick = worklog.item(conn, owner, body.item_id)
        if not same and (row["kind"] not in ("company", "personal") or (body.item_id is not None and not pick)
                         or bool(pick and pick["personal"]) != personal):
            raise HTTPException(422, "Escolha um plano do mesmo grupo.")
        closing = worklog.end_row(conn, owner, row) if personal else None
        start, end = _task_times(conn, owner, row["ts"][:10], body, personal, (task_id, closing["id"]) if closing else (task_id,),
                                 worklog.next_ts(conn, owner, row) if personal else None)
        conn.execute("UPDATE time_tasks SET ts = ? WHERE id = ?", (start, task_id))
        if not same:
            conn.execute("UPDATE time_tasks SET item_id = ?, title = ?, category = ?, color = ? WHERE id = ?",
                         (pick and pick["id"], pick and pick["title"], pick and pick["category"], pick and pick["color"], task_id))
        if closing and end:
            conn.execute("UPDATE time_tasks SET ts = ? WHERE id = ?", (end, closing["id"]))
        elif end:
            worklog.add(conn, owner, end, "personal_stop", None, now_local())
        if personal:
            worklog.settle(conn, owner, task_id, end)
    return {"ok": True}


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db(write=True) as conn:
        row = _task_or_404(conn, owner, task_id)
        closing = worklog.end_row(conn, owner, row) if row["kind"] == "personal" else None
        conn.execute("DELETE FROM time_tasks WHERE id IN (?, ?)", (task_id, closing["id"] if closing else task_id))
    return {"ok": True}


# ---------------------------------------------------------------------------
# Relatórios
# ---------------------------------------------------------------------------
def build_report(conn: sqlite3.Connection, owner: str, start: date, end: date, tag: Optional[str]) -> dict:
    if end < start:
        raise HTTPException(422, "Período inválido")
    if start.year < 1970 or end.year > 2100:
        raise HTTPException(422, "Use datas entre 1970 e 2100.")
    if (end - start).days > 400:
        raise HTTPException(422, "Período máximo: 400 dias")
    now = now_local()
    today = now.date()
    settings = get_settings(conn, owner)
    hol, off = holidays_between(conn, start, end), planner.days_off(conn, owner, start, end)
    sessions = {
        r["work_date"]: dict(r)
        for r in conn.execute(
            "SELECT * FROM daily_sessions WHERE owner = ? AND work_date BETWEEN ? AND ?",
            (owner, start.isoformat(), end.isoformat()),
        )
    }
    days = []
    d = start
    while d <= end:
        iso = d.isoformat()
        s = sessions.get(iso)
        target = target_minutes_for(d, settings, hol, off)
        if s:
            evs = session_events(conn, s["id"])
            calc = journey(evs, now, target, settings)
            first = evs[0]["ts"][11:16] if evs else None
            last = evs[-1]["ts"][11:16] if evs and calc["state"] == "closed" else None
        else:
            calc = {"worked_seconds": 0, "pause_seconds": 0, "state": "idle", "missing_end": False}
            first = last = None
        future = d > today
        include = (not tag) or (s is not None and s.get("tag") == tag)
        worked = calc["worked_seconds"]
        balance = 0 if future or calc["missing_end"] else worked - target * 60
        days.append({
            "date": iso,
            "weekday": WEEKDAYS_PT[d.weekday()],
            "is_weekend": d.weekday() >= 5,
            "holiday": hol.get(iso),
            "day_off": off.get(iso),
            "tag": s.get("tag") if s else None,
            "note": s.get("note") if s else None,
            "state": calc["state"],
            "missing_end": calc["missing_end"],
            "first_in": first,
            "last_out": last,
            "worked_seconds": worked,
            "pause_seconds": calc["pause_seconds"],
            "target_minutes": target,
            "balance_seconds": balance,
            "future": future,
            "included": include,
        })
        d += timedelta(days=1)

    work = worklog.summary(conn, owner, start.isoformat(), end.isoformat(), now, {x["date"] for x in days if x["included"]} if tag else None,
                           lambda evs: is_forgotten(evs, now, settings))
    for x in days:
        x["personal_seconds"], x["personal_pause_seconds"] = work["days"].get(x["date"], [0, 0])

    inc = [x for x in days if x["included"] and not x["future"]]
    worked_days = [x for x in inc if x["worked_seconds"] > 0]
    total_worked = sum(x["worked_seconds"] for x in inc)
    bank = sum(x["balance_seconds"] for x in inc)
    above = sum(1 for x in worked_days if x["target_minutes"] > 0 and x["balance_seconds"] > 0)
    above_free = sum(1 for x in worked_days if x["target_minutes"] == 0)
    avg = total_worked / len(worked_days) if worked_days else 0
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "tag": tag,
        "summary": {
            "days_worked": len(worked_days),
            "total_worked_seconds": total_worked,
            "total_worked": hm(total_worked),
            "average_seconds": int(avg),
            "average": hm(avg),
            "bank_seconds": bank,
            "bank": hm(bank, signed=True),
            "days_above_target": above,
            "days_on_off_days": above_free,
            "expected_seconds": sum(x["target_minutes"] * 60 for x in inc if not x["missing_end"]),
            "missing_end": sum(x["missing_end"] for x in inc),
        },
        "days": days,
        "plans": work["plans"],
    }


@app.get("/api/report")
def report(
    start: date, end: date, tag: Optional[str] = None, ident: tuple[str, str] = Depends(identity),
):
    _, owner = ident
    with db() as conn:
        return build_report(conn, owner, start, end, tag or None)


def _month_range(month: str) -> tuple[date, date]:
    try:
        y, m = (int(x) for x in month.split("-"))
        first = date(y, m, 1)
        if not 1970 <= y <= 2100:
            raise ValueError
    except (ValueError, TypeError):
        raise HTTPException(422, "Mês inválido (use YYYY-MM)")
    nxt = date(y + (m == 12), m % 12 + 1, 1)
    return first, nxt - timedelta(days=1)


@app.get("/api/export/csv")
def export_csv(month: str, tag: Optional[str] = None, ident: tuple[str, str] = Depends(identity)):
    """Espelho de ponto do mês. Separador ';' e BOM UTF-8 para abrir direto no Excel pt-BR."""
    _, owner = ident
    start, end = _month_range(month)
    with db() as conn:
        rep = build_report(conn, owner, start, end, tag or None)
        ev_rows = conn.execute(
            "SELECT s.work_date, e.event_type, e.ts, e.note FROM time_events e"
            " JOIN daily_sessions s ON s.id = e.session_id"
            " WHERE s.owner = ? AND s.work_date BETWEEN ? AND ? ORDER BY e.ts",
            (owner, start.isoformat(), end.isoformat()),
        ).fetchall()
    by_day: dict[str, list] = {}
    for r in ev_rows:
        by_day.setdefault(r["work_date"], []).append(r)
    labels = {"start": "Entrada", "pause": "Pausa", "resume": "Retorno", "stop": "Saída"}

    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    w.writerow(["Data", "Dia", "Tipo", "Etiqueta", "Marcações", "Trabalhado", "Pausas", "Meta",
                "Saldo", "Trabalhado (h decimal)", "Saldo (h decimal)", "Observação"])
    for d in rep["days"]:
        if not d["included"]:
            continue
        kind = _csv_safe(f"Feriado: {d['holiday']}") if d["holiday"] else "Folga" if d["day_off"] else "Fim de semana" if d["is_weekend"] else "Útil"
        marks = " | ".join(f"{labels[r['event_type']]} {r['ts'][11:19]}" for r in by_day.get(d["date"], []))
        notes = ["Falta o fim da jornada"] if d["missing_end"] else []
        notes += [d["note"]] if d["note"] else []
        notes += [f"{r['ts'][11:16]} {r['note']}" for r in by_day.get(d["date"], []) if r["note"]]
        w.writerow([
            date.fromisoformat(d["date"]).strftime("%d/%m/%Y"), d["weekday"], kind,
            _csv_safe(d["tag"] or ""), _csv_safe(marks),
            hm(d["worked_seconds"]), hm(d["pause_seconds"]), hm(d["target_minutes"] * 60),
            hm(d["balance_seconds"], signed=True),
            f"{d['worked_seconds'] / 3600:.2f}".replace(".", ","),
            f"{d['balance_seconds'] / 3600:.2f}".replace(".", ","),
            _csv_safe(" / ".join(notes)),
        ])
    s = rep["summary"]
    w.writerow([])
    w.writerow(["Total trabalhado", s["total_worked"]])
    w.writerow(["Média diária", s["average"]])
    w.writerow(["Banco de horas", s["bank"]])
    w.writerow(["Dias acima da meta", s["days_above_target"]])
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="espelho-ponto-{month}.csv"'},
    )


@app.get("/api/backup")
def backup(_: str = Depends(require_admin)):
    """Cópia consistente do SQLite via API de backup (seguro com o app rodando)."""
    fd, tmp = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    _copy_db(tmp)
    stamp = now_local().strftime("%Y%m%d-%H%M")
    return FileResponse(tmp, filename=f"orbita-backup-{stamp}.db", media_type="application/x-sqlite3",
                        background=BackgroundTask(os.unlink, tmp))


@app.get("/api/backups")
def list_backups(_: str = Depends(require_admin)):
    """As cópias diárias guardadas no servidor, da mais nova para a mais antiga."""
    return {"keep": BACKUP_KEEP, "files": [{"name": f.name, "date": f.name[7:17], "size": f.stat().st_size} for f in backup_files()]}


@app.get("/api/backups/{name}")
def download_backup(name: str, _: str = Depends(require_admin)):
    found = next((f for f in backup_files() if f.name == name), None)
    if not found:
        raise HTTPException(404, "Backup não encontrado")
    return FileResponse(found, filename=name, media_type="application/x-sqlite3")


@app.get("/api/users")
def list_users(_: str = Depends(require_admin)):
    """Lista quem pode entrar com Google: administradores (ADMIN_EMAILS, fixo
    por variável de ambiente) e convidados (gerenciados aqui mesmo). Cada
    convidado só enxerga os seus próprios dados — convidar alguém não dá
    acesso aos dados de mais ninguém."""
    with db() as conn:
        invited = [dict(r) for r in conn.execute(
            "SELECT email, invited_by, created_at FROM invited_emails ORDER BY created_at"
        )]
    seen = {r["email"] for r in invited}
    admins = [{"email": e, "invited_by": None, "created_at": None} for e in sorted(ADMIN_EMAILS) if e not in seen]
    out = admins + invited
    return [{**r, "admin": r["email"] in ADMIN_EMAILS} for r in out]


@app.post("/api/users", status_code=201)
def invite_user(body: InviteIn, request: Request, who: str = Depends(require_admin)):
    owner = current_owner(request, who)
    inviter = owner[7:] if owner.startswith("google:") else owner
    with db() as conn:
        conn.execute(
            "INSERT INTO invited_emails (email, invited_by, created_at) VALUES (?, ?, ?) "
            "ON CONFLICT(email) DO NOTHING",
            (body.email, inviter, fmt_ts(now_local())),
        )
    return {"ok": True}


@app.delete("/api/users/{email}")
def remove_user(email: str, _: str = Depends(require_admin)):
    email = email.strip().lower()
    if email in ADMIN_EMAILS:
        raise HTTPException(400, "Este e-mail é administrador (ADMIN_EMAILS) — não pode ser removido por aqui.")
    with db() as conn:
        conn.execute("DELETE FROM invited_emails WHERE email = ?", (email,))
        agents.forget(conn, f"google:{email}")
        planner.forget_calendar(conn, f"google:{email}")
        planner.forget_routines(conn, f"google:{email}")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Configurações e feriados
# ---------------------------------------------------------------------------
@app.get("/api/settings")
def read_settings(ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db() as conn:
        return {**get_settings(conn, owner), "timezone": TZ_NAME}


def _target_history(conn: sqlite3.Connection, owner: str, new: list[int]) -> list[dict]:
    """Uma carga nova vale de hoje em diante: a de antes fica guardada para os dias já passados."""
    s, today = get_settings(conn, owner), now_local().date()
    past, until = s["target_history"], (today - timedelta(days=1)).isoformat()
    if new == s["weekday_targets"] or (past and past[-1]["until"] == until):  # segunda correção do mesmo dia
        return past
    if not conn.execute("SELECT 1 FROM daily_sessions WHERE owner = ? AND work_date <= ? LIMIT 1", (owner, until)).fetchone():
        return past  # conta nova: não há passado a preservar
    return [*past, {"until": until, "targets": s["weekday_targets"]}]


@app.put("/api/settings")
def write_settings(body: SettingsIn, ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    data = body.model_dump(exclude_unset=True)
    for_past = data.pop("targets_for_past", False)
    if "tags" in data and data["tags"] is not None:
        data["tags"] = [t.strip()[:30] for t in data["tags"] if t.strip()][:20]
    with db(write=True) as conn:
        if data.get("weekday_targets") is not None:
            data["target_history"] = [] if for_past else _target_history(conn, owner, data["weekday_targets"])
        for k, v in data.items():
            if v is None:
                continue
            conn.execute(
                "INSERT INTO settings (owner, key, value) VALUES (?, ?, ?)"
                " ON CONFLICT(owner, key) DO UPDATE SET value = excluded.value",
                (owner, k, json.dumps(v)),
            )
        return {**get_settings(conn, owner), "timezone": TZ_NAME}


@app.post("/api/settings/test-webhook")
def test_webhook(ident: tuple[str, str] = Depends(identity)):
    _, owner = ident
    with db() as conn:
        s = get_settings(conn, owner)
    if not s.get("webhook_url"):
        raise HTTPException(422, "Configure a URL do webhook primeiro.")
    failed = send_webhook(s["webhook_url"], s["webhook_format"], "Orbita", "Notificação de teste do Orbita ✔", "test")
    if failed:
        raise HTTPException(502, f"O teste não chegou: {failed}. Confira o endereço.")
    return {"ok": True}


@app.get("/api/holidays")
def list_holidays(year: Optional[int] = None, _: str = Depends(require_auth)):
    with db() as conn:
        if year:
            rows = conn.execute("SELECT * FROM holidays WHERE date LIKE ? ORDER BY date", (f"{year}-%",))
        else:
            rows = conn.execute("SELECT * FROM holidays ORDER BY date")
        return [dict(r) for r in rows]


@app.get("/api/days-off")
def list_days_off(ident: tuple[str, str] = Depends(identity)):
    """Feriados e folgas deste ano e do próximo: o aparelho usa para saber a meta sem internet."""
    _, owner = ident
    year = now_local().year
    start, end = date(year, 1, 1), date(year + 1, 12, 31)
    with db() as conn:
        days = {**planner.days_off(conn, owner, start, end), **holidays_between(conn, start, end)}
    return [{"date": d, "name": days[d]} for d in sorted(days)]


@app.post("/api/holidays", status_code=201)
def add_holiday(body: HolidayIn, _: str = Depends(require_holidays)):
    with db() as conn:
        conn.execute(
            "INSERT INTO holidays (date, name) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET name = excluded.name",
            (body.date.isoformat(), body.name.strip()),
        )
        return dict(conn.execute("SELECT * FROM holidays WHERE date = ?", (body.date.isoformat(),)).fetchone())


@app.delete("/api/holidays/{holiday_id}")
def delete_holiday(holiday_id: int, _: str = Depends(require_holidays)):
    with db() as conn:
        conn.execute("DELETE FROM holidays WHERE id = ?", (holiday_id,))
    return {"ok": True}


# ---------------------------------------------------------------------------
# Planner (app/planner): mesmas contas, mesmo banco, tabelas próprias
# ---------------------------------------------------------------------------
def planner_hours(conn: sqlite3.Connection, owner: str, start: str, end: str) -> dict:
    """Por dia, [segundos trabalhados, segundos da meta], vazio se não houve trabalho no período; em `missing`, os
    dias em que falta informar o fim da jornada, fora dessa conta;
    por plano, [segundos da empresa, segundos pessoais] desde o começo."""
    days = build_report(conn, owner, date.fromisoformat(start), date.fromisoformat(end), None)["days"]
    rows = {d["date"]: [d["worked_seconds"], d["target_minutes"] * 60] for d in days if not d["missing_end"]}
    used = any(worked for worked, _ in rows.values())
    now, settings = now_local(), get_settings(conn, owner)
    missing = [d["date"] for d in days if d["missing_end"]]
    return {"targets": settings["weekday_targets"],
            "days": {k: v for k, v in rows.items() if any(v)} if used else {},
            **({"missing": missing} if missing else {}),
            "plans": worklog.item_totals(conn, owner, now, lambda evs: is_forgotten(evs, now, settings))}


def planner_workdays(conn: sqlite3.Connection, owner: str, start: str) -> dict:
    """Para sugerir treinos na semana: os dias sem meta (`rest`) e a hora de saída de hoje (`leave`), prevista ou real."""
    first, today = date.fromisoformat(start), now_local().date().isoformat()
    last, settings = first + timedelta(days=6), get_settings(conn, owner)
    hol = holidays_between(conn, first, last)
    days = [first + timedelta(days=n) for n in range(7)]
    leave = None
    if start <= today <= last.isoformat():
        d = _agent_day(conn, owner, None)
        ts = d["last_event"]["ts"] if d["state"] == "closed" else d["expected_exit_with_lunch"] or d["expected_exit"]
        leave = ts and ("24:00" if ts[:10] > today else ts[11:16])
    return {"rest": [d.isoformat() for d in days if not target_minutes_for(d, settings, hol)], "leave": leave}


# lê os links .ics das agendas de reuniões; a trava contra a rede interna é a mesma dos webhooks
calendars = planner.Calendars(db, lambda: now_local(), TZ, lambda url: _is_safe_webhook_url(url))
app.include_router(planner.create_router(db, identity, lambda: now_local(), planner_hours, planner_workdays, calendars), prefix="/api/planner")


# ---------------------------------------------------------------------------
# Agentes de IA (app/agents.py): chaves por pessoa e consulta em /mcp
# ---------------------------------------------------------------------------
def _agent_day(conn: sqlite3.Connection, owner: str, work_date: Optional[str]) -> dict:
    """O dia pedido ou a jornada atual, como em active_session, mas sem criar nada."""
    if work_date is None:
        row = conn.execute("SELECT work_date FROM daily_sessions WHERE owner = ? AND status IN ('working','paused')"
                           " ORDER BY work_date DESC LIMIT 1", (owner,)).fetchone()
        work_date = row["work_date"] if row else now_local().date().isoformat()
    d = day_payload(conn, owner, _session_by_date(conn, owner, work_date) or {"work_date": work_date})
    return {**d, "state_text": STATE_PT[d["state"]], "worked": hm(d["worked_seconds"]), "pause": hm(d["pause_seconds"]),
            "target": hm(d["target_minutes"] * 60), "balance": hm(d["balance_seconds"], signed=True),
            "exit": (d["expected_exit"] or "")[11:16] or None, "exit_lunch": (d["expected_exit_with_lunch"] or "")[11:16] or None}


def _agent_report(conn: sqlite3.Connection, owner: str, start: date, end: date) -> dict:
    r = build_report(conn, owner, start, end, None)
    days = [{**d, "worked_hm": hm(d["worked_seconds"]), "balance_hm": hm(d["balance_seconds"], signed=True)} for d in r["days"]]
    return {**r, "days": days}


app.include_router(agents.create_router(db, identity, allowed_subject, lambda: now_local(), _agent_day, _agent_report, APP_VERSION))


# ---------------------------------------------------------------------------
# Frontend estático (PWA) — montado por último para não sombrear a API
# ---------------------------------------------------------------------------
@app.get("/sw.js", include_in_schema=False)
def service_worker():
    return FileResponse(STATIC_DIR / "sw.js", media_type="application/javascript",
                        headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})


class RevalidatedStatic(StaticFiles):
    """O navegador guarda os arquivos, mas confere a cada uso se mudaram (304 se iguais)."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


if STATIC_DIR.exists():
    app.mount("/", RevalidatedStatic(directory=STATIC_DIR, html=True), name="static")
