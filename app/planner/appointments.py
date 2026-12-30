"""Compromissos com horário criados no próprio Orbita. Na tela, aparecem junto das reuniões lidas do link .ics, que ficam em meetings.py."""
from __future__ import annotations

import sqlite3

from . import models as m
from .store import Conflict, Store, shift

LIMIT = 5000  # por pessoa: o mesmo teto do arquivo de importação

SCHEMA = """
CREATE TABLE IF NOT EXISTS planner_appointments (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    owner  TEXT NOT NULL,
    title  TEXT NOT NULL,
    place  TEXT NOT NULL DEFAULT '',
    date   TEXT NOT NULL,                             -- YYYY-MM-DD
    start  TEXT NOT NULL,                             -- HH:MM, hora local
    end    TEXT NOT NULL                              -- HH:MM; 00:00 é a meia-noite que fecha o dia
);
CREATE INDEX IF NOT EXISTS planner_idx_appointments ON planner_appointments(owner, date);
"""


def forget(conn: sqlite3.Connection, owner: str) -> None:
    conn.execute("DELETE FROM planner_appointments WHERE owner = ?", (owner,))


class Appointments:
    def __init__(self, store: Store):
        self.s = store

    @staticmethod
    def _row(r: sqlite3.Row) -> dict:
        return {k: r[k] for k in ("id", "title", "place", "date", "start", "end")}

    def all(self) -> list[dict]:
        return [self._row(r) for r in self.s._all("planner_appointments", order="date, start, id")]

    def save(self, body: m.AppointmentIn, row_id: int | None = None) -> dict:
        if row_id is None and self.s.conn.execute("SELECT COUNT(*) FROM planner_appointments WHERE owner = ?", (self.s.owner,)).fetchone()[0] >= LIMIT:
            raise Conflict(f"São no máximo {LIMIT} compromissos. Exclua os antigos para criar outros.")
        row_id = self.s._save("planner_appointments", row_id, body.model_dump())
        return self._row(self.s._own("planner_appointments", row_id))

    def between(self, start: str, end: str) -> list[dict]:
        """No formato das reuniões, com o `id`, que só os compromissos daqui têm."""
        return [{"id": r["id"], "title": r["title"], "place": r["place"], "start": f"{r['date']}T{r['start']}",
                 "end": f"{shift(r['date'], 1) if r['end'] == '00:00' else r['date']}T{r['end']}", "all_day": False}
                for r in self.s._all("planner_appointments", "date BETWEEN ? AND ?", (start, end), "date, start, id")]
