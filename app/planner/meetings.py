"""Agenda de reuniões: lê o link .ics que a pessoa publicou (Outlook, Google) e guarda os horários.

Só leitura. As reuniões ficam numa tabela à parte das datas do Planner, e o link, que dá acesso à agenda, nunca volta pela API.
"""
from __future__ import annotations

import hashlib
import logging
import re
import sqlite3
import threading
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import icalendar
import recurring_ical_events

from .. import outbound

log = logging.getLogger("ponto")

DAYS_BACK, DAYS_AHEAD = 62, 183  # o que fica guardado em volta de hoje
MAX_BYTES, MAX_MEETINGS, MAX_REDIRECTS = 10_000_000, 5000, 3
TIMEOUT, TOTAL = 20, 30  # segundos: por leitura e para tudo, com os redirecionamentos

SCHEMA = """
CREATE TABLE IF NOT EXISTS planner_calendars (
    owner       TEXT PRIMARY KEY,
    url         TEXT NOT NULL,                        -- secreto: quem tem o link vê a agenda
    synced_at   TEXT,                                 -- última leitura que deu certo
    error       TEXT NOT NULL DEFAULT '',             -- por que a última tentativa falhou
    from_date   TEXT NOT NULL DEFAULT '',             -- período guardado
    until_date  TEXT NOT NULL DEFAULT '',
    digest      TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS planner_meetings (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    owner    TEXT NOT NULL,
    title    TEXT NOT NULL,
    place    TEXT NOT NULL DEFAULT '',
    start    TEXT NOT NULL,                           -- YYYY-MM-DDTHH:MM, hora local
    end      TEXT NOT NULL,                           -- dia inteiro: 00:00 do dia seguinte ao último
    all_day  INTEGER NOT NULL DEFAULT 0 CHECK (all_day IN (0, 1))
);
CREATE INDEX IF NOT EXISTS planner_idx_meetings ON planner_meetings(owner, start);
"""


class Unavailable(Exception):
    """Não deu para ler a agenda; a mensagem é a que a pessoa vê e nunca traz o link."""


# ---------------------------------------------------------------- buscar
def clean_url(url: str) -> str:
    url = re.sub(r"^webcals?://", "https://", url.strip(), flags=re.I)
    parts = urllib.parse.urlsplit(url)  # ValueError num endereço malformado
    if parts.scheme.lower() != "https" or not parts.hostname:
        raise ValueError("Use o link do calendário, que começa com https://.")
    if re.search(r"/calendar\.html?$", parts.path, re.I):
        raise ValueError("Esse é o link HTML. Copie o link ICS, que termina em .ics.")
    return url


_opener = outbound.opener()  # não segue redirecionamento: cada destino é conferido antes


def fetch(url: str, is_safe: Callable[[str], bool]) -> bytes:
    try:
        with outbound.time_limit(TOTAL):
            return _fetch(url, is_safe)
    except TimeoutError:
        raise Unavailable("O calendário não respondeu.") from None


def _fetch(url: str, is_safe: Callable[[str], bool]) -> bytes:
    for _ in range(MAX_REDIRECTS + 1):
        if urllib.parse.urlsplit(url).scheme.lower() != "https" or not is_safe(url):
            raise Unavailable("Não encontrei esse endereço na internet. Confira o link.")
        request = urllib.request.Request(url, headers={"User-Agent": "Orbita", "Accept": "text/calendar, */*;q=0.5"})
        try:
            with _opener.open(request, timeout=TIMEOUT) as response:
                body = response.read(MAX_BYTES + 1)
        except urllib.error.HTTPError as exc:
            target = exc.headers.get("Location")
            if exc.code in (301, 302, 303, 307, 308) and target:
                url = urllib.parse.urljoin(url, target)
                continue
            if exc.code in (401, 403, 404, 410):
                raise Unavailable("O calendário recusou o link. Ele pode ter sido cancelado: publique de novo e troque aqui.") from None
            raise Unavailable(f"O calendário respondeu com erro {exc.code}.") from None
        except (OSError, ValueError):  # sem resposta, certificado, conexão cortada
            raise Unavailable("O calendário não respondeu.") from None
        except Exception:  # noqa: BLE001 — resposta HTTP malformada (http.client.HTTPException)
            raise Unavailable("O calendário não respondeu.") from None
        if len(body) > MAX_BYTES:
            raise Unavailable("Essa agenda é grande demais para ler.")
        return body
    raise Unavailable("O link redireciona vezes demais.")


# ---------------------------------------------------------------- entender
def _place(text: str) -> str:
    """O lugar em poucas palavras: o endereço da chamada vira o nome do serviço."""
    known = next((name for mark, name in (("teams", "Teams"), ("meet.google", "Google Meet"), ("zoom.us", "Zoom"), ("webex", "Webex"))
                  if mark in text.lower()), "")
    plain = " ".join(re.sub(r"https?://\S+", " ", text).split()).strip(" ;,")
    if known == "Teams" and re.fullmatch(r"(microsoft )?teams( meeting)?|reunião (do|no) (microsoft )?teams", plain, re.I):
        plain = ""
    return (plain or known)[:120]


def _tame(cal: icalendar.Calendar) -> None:
    """Tira as repetições de hora em hora ou menores: não são reuniões e poderiam gerar milhões de linhas."""
    for event in [e for e in cal.walk("VEVENT") if "RRULE" in e]:
        rules = event["RRULE"]
        for rule in rules if isinstance(rules, list) else [rules]:
            if str((rule.get("FREQ") or [""])[0]).upper() in ("HOURLY", "MINUTELY", "SECONDLY"):
                del event["RRULE"]
                break
            for key in ("BYHOUR", "BYMINUTE", "BYSECOND"):
                rule.pop(key, None)


def parse(body: bytes, first: date, last: date, tz: ZoneInfo) -> list[dict]:
    """Reuniões entre as duas datas, com as repetições abertas, em hora local. As canceladas ficam de fora."""
    if b"BEGIN:VCALENDAR" not in body[:2000].upper():
        raise Unavailable("Esse link não traz um calendário. Copie o link ICS, que termina em .ics.")

    def local(value: date | datetime) -> datetime:
        if not isinstance(value, datetime):
            return datetime.combine(value, time())
        return (value.astimezone(tz) if value.tzinfo else value).replace(tzinfo=None, second=0, microsecond=0)

    try:
        cal = icalendar.Calendar.from_ical(body)
        _tame(cal)
        found = recurring_ical_events.of(cal, skip_bad_series=True).between(first - timedelta(days=2), last + timedelta(days=2))  # com folga: o corte exato, em hora local, vem abaixo
    except Exception as exc:  # noqa: BLE001 — a biblioteca pode falhar de muitos jeitos com um arquivo torto
        log.warning("agenda: não deu para ler o calendário (%s)", type(exc).__name__)
        raise Unavailable("Não consegui entender esse calendário.") from None
    out = {}
    for event in found:
        try:
            if str(event.get("STATUS", "")).upper() == "CANCELLED":
                continue
            start, end = event.start, event.end
            all_day = not isinstance(start, datetime)
            low, high = local(start), max(local(start), local(end))
        except Exception:  # noqa: BLE001 — um evento torto não derruba os outros
            continue
        if low.date() > last or high < datetime.combine(first, time()):
            continue
        row = {"title": " ".join(str(event.get("SUMMARY") or "").split())[:200] or "Sem título", "place": _place(str(event.get("LOCATION") or "")),
               "start": low.isoformat(timespec="minutes"), "end": high.isoformat(timespec="minutes"), "all_day": all_day}
        out[tuple(row.values())] = row
    return sorted(out.values(), key=lambda r: (r["start"], r["end"], r["title"]))[:MAX_MEETINGS]


# ---------------------------------------------------------------- guardar
class Calendars:
    """Liga, desliga, atualiza e consulta a agenda de cada pessoa."""

    def __init__(self, db: Callable, now_local: Callable[[], datetime], tz: ZoneInfo, is_safe: Callable[[str], bool]):
        self.db, self.now, self.tz, self.is_safe = db, now_local, tz, is_safe
        self._turns = threading.Semaphore(3)  # poucas leituras por vez, no servidor inteiro: um calendário grande ocupa memória
        self._parsing = threading.Lock()  # abrir um calendário grande pesa: um de cada vez
        self._busy: set[str] = set()  # contas com uma leitura em andamento
        self._guard = threading.Lock()

    @contextmanager
    def _alone(self, owner: str) -> Iterator[bool]:
        """Uma leitura por conta. Diz se é a vez dela; se não for, não espera: uma agenda lenta só atrasa a si mesma."""
        with self._guard:
            free = owner not in self._busy
            self._busy.add(owner)
        try:
            yield free
        finally:
            if free:
                with self._guard:
                    self._busy.discard(owner)

    def _window(self) -> tuple[date, date]:
        today = self.now().date()
        return today - timedelta(days=DAYS_BACK), today + timedelta(days=DAYS_AHEAD)

    def _read(self, url: str, known: str = "") -> tuple[list[dict] | None, str]:
        """As reuniões, ou None se nada mudou desde a última leitura, e a marca do conteúdo."""
        with self._turns:
            body, (first, last) = fetch(url, self.is_safe), self._window()
            with self._parsing:
                # DTSTAMP muda a cada download, mesmo com a agenda igual
                digest = hashlib.sha256(f"{first}{self.tz}".encode() + re.sub(rb"(?m)^DTSTAMP[:;].*$", b"", body)).hexdigest()
                return (None if digest == known else parse(body, first, last, self.tz)), digest

    def _store(self, conn: sqlite3.Connection, owner: str, rows: list[dict] | None, digest: str) -> None:
        first, last = self._window()
        if rows is not None:
            conn.execute("DELETE FROM planner_meetings WHERE owner = ?", (owner,))
            conn.executemany("INSERT INTO planner_meetings (owner, title, place, start, end, all_day) VALUES (?, ?, ?, ?, ?, ?)",
                             [(owner, r["title"], r["place"], r["start"], r["end"], int(r["all_day"])) for r in rows])
        conn.execute("UPDATE planner_calendars SET synced_at = ?, error = '', from_date = ?, until_date = ?, digest = ? WHERE owner = ?",
                     (self.now().isoformat(timespec="seconds"), first.isoformat(), last.isoformat(), digest, owner))

    def connect(self, owner: str, url: str) -> None:
        """Só guarda o link depois de conseguir ler a agenda com ele."""
        url = clean_url(url)
        with self._alone(owner) as free:
            if not free:
                raise Unavailable("A sua agenda está sendo lida agora. Tente de novo em instantes.")
            rows, digest = self._read(url)
            with self.db() as conn:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute("INSERT INTO planner_calendars (owner, url) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET url = excluded.url", (owner, url))
                self._store(conn, owner, rows, digest)

    def sync(self, owner: str) -> None:
        """Lê de novo. Se falhar, as reuniões que já estavam continuam e a tela avisa. Se já estiver lendo, não faz nada."""
        with self._alone(owner) as free:
            if not free:
                return
            with self.db() as conn:
                row = conn.execute("SELECT url, digest FROM planner_calendars WHERE owner = ?", (owner,)).fetchone()
            if row is None:
                return
            rows, digest, error = None, "", ""
            try:
                rows, digest = self._read(row["url"], row["digest"])
            except Unavailable as exc:
                error = str(exc)
            with self.db() as conn:
                conn.execute("BEGIN IMMEDIATE")
                now = conn.execute("SELECT url FROM planner_calendars WHERE owner = ?", (owner,)).fetchone()
                if now is None or now["url"] != row["url"]:
                    return  # desligada enquanto lia
                if error:
                    conn.execute("UPDATE planner_calendars SET error = ? WHERE owner = ?", (error, owner))
                else:
                    self._store(conn, owner, rows, digest)

    def sync_all(self) -> None:
        with self.db() as conn:
            owners = [r["owner"] for r in conn.execute("SELECT owner FROM planner_calendars")]
        for owner in owners:
            try:
                self.sync(owner)
            except Exception as exc:  # noqa: BLE001 — a agenda de uma pessoa não atrapalha a das outras
                log.warning("agenda: atualização falhou (%s)", type(exc).__name__)

    def info(self, conn: sqlite3.Connection, owner: str) -> dict | None:
        r = conn.execute("SELECT * FROM planner_calendars WHERE owner = ?", (owner,)).fetchone()
        return r and {"host": urllib.parse.urlsplit(r["url"]).hostname, "synced_at": r["synced_at"], "error": r["error"],
                      "from": r["from_date"], "until": r["until_date"]}


def forget(conn: sqlite3.Connection, owner: str) -> None:
    """Desliga a agenda: apaga o link e as reuniões."""
    conn.execute("DELETE FROM planner_calendars WHERE owner = ?", (owner,))
    conn.execute("DELETE FROM planner_meetings WHERE owner = ?", (owner,))


def between(conn: sqlite3.Connection, owner: str, start: str, end: str) -> list[dict]:
    """Reuniões que tocam o período, com as duas datas incluídas."""
    after = (date.fromisoformat(end) + timedelta(days=1)).isoformat()
    rows = conn.execute("SELECT title, place, start, end, all_day FROM planner_meetings WHERE owner = ? AND start < ?"
                        " AND (end > ? OR start >= ?) ORDER BY start, end, title, id", (owner, after, f"{start}T00:00", start))
    return [{**dict(r), "all_day": bool(r["all_day"])} for r in rows]
