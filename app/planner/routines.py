"""Rotinas com meta por semana (academia, corrida): o que foi feito, a meta de cada semana e o convite para repor.

A semana vai de segunda a domingo. As sugestões de horário são calculadas na tela (static/routines.js) e nunca gravadas.
"""
from __future__ import annotations

import sqlite3
from datetime import date, timedelta

from . import models as m
from .store import Conflict, Store, event_days, shift

LIMIT = 30  # rotinas por pessoa
INVITE_DAYS = 3  # o convite para repor vale de segunda a quarta

SCHEMA = """
CREATE TABLE IF NOT EXISTS planner_routines (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    owner     TEXT NOT NULL,
    name      TEXT NOT NULL,
    color     TEXT NOT NULL,
    goal      INTEGER NOT NULL CHECK (goal BETWEEN 1 AND 7),   -- vezes por semana, daqui para a frente
    minutes   INTEGER NOT NULL,
    prefer    TEXT NOT NULL DEFAULT 'any' CHECK (prefer IN ('any', 'morning', 'lunch', 'evening')),
    paused    INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
    since     TEXT NOT NULL,                                   -- dia em que começou ou voltou da pausa
    position  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS planner_idx_routines ON planner_routines(owner, position);
CREATE TABLE IF NOT EXISTS planner_routine_goals (             -- a meta que valia a partir de cada semana; 0 = em pausa
    routine_id  INTEGER NOT NULL REFERENCES planner_routines(id) ON DELETE CASCADE,
    week        TEXT NOT NULL,                                 -- a segunda-feira
    goal        INTEGER NOT NULL CHECK (goal BETWEEN 0 AND 7),
    PRIMARY KEY (routine_id, week)
);
CREATE TABLE IF NOT EXISTS planner_routine_marks (
    routine_id  INTEGER NOT NULL REFERENCES planner_routines(id) ON DELETE CASCADE,
    date        TEXT NOT NULL,
    start       TEXT,                                          -- HH:MM; vazio quando a pessoa não disse
    minutes     INTEGER NOT NULL,
    PRIMARY KEY (routine_id, date)
);
CREATE TABLE IF NOT EXISTS planner_routine_makeups (           -- resposta ao convite para repor, por semana
    routine_id  INTEGER NOT NULL REFERENCES planner_routines(id) ON DELETE CASCADE,
    week        TEXT NOT NULL,
    accepted    INTEGER NOT NULL CHECK (accepted IN (0, 1)),
    PRIMARY KEY (routine_id, week)
);
"""


def monday(iso: str) -> str:
    return shift(iso, -date.fromisoformat(iso).weekday())


def reduced(goal: int, off: int) -> int:
    """Meta da semana com dias dispensados: proporcional, com meio arredondado para cima."""
    return (2 * goal * (7 - off) + 7) // 14


def forget(conn: sqlite3.Connection, owner: str) -> None:
    conn.execute("DELETE FROM planner_routines WHERE owner = ?", (owner,))


class Routines:
    def __init__(self, store: Store, today: str):
        self.s, self.conn, self.today = store, store.conn, today

    @staticmethod
    def _row(r: sqlite3.Row) -> dict:
        return {**{k: r[k] for k in ("id", "name", "color", "goal", "minutes", "prefer")}, "paused": bool(r["paused"])}

    def all(self) -> list[dict]:
        return [self._row(r) for r in self.s._all("planner_routines")]

    def _own(self, row_id: int) -> sqlite3.Row:
        return self.s._own("planner_routines", row_id)

    # ------------------------------------------------------------ criar, mudar, excluir
    def save(self, body: m.RoutineIn, row_id: int | None = None) -> dict:
        values = body.model_dump()
        values["paused"] = int(values["paused"])
        if row_id is None:
            have = self.s._all("planner_routines")
            if len(have) >= LIMIT:
                raise Conflict(f"São no máximo {LIMIT} rotinas. Exclua uma para criar outra.")
            row_id = self.s._insert("planner_routines", **values, since=self.today, position=max((r["position"] for r in have), default=-1) + 1)
        else:
            if self._own(row_id)["paused"] and not body.paused:
                values["since"] = self.today
            self.s._update("planner_routines", row_id, **values)
        self.conn.execute("INSERT OR REPLACE INTO planner_routine_goals VALUES (?, ?, ?)",
                          (row_id, monday(self.today), 0 if body.paused else body.goal))
        return self._row(self._own(row_id))

    # ------------------------------------------------------------ marcar
    def mark(self, row_id: int, day: str, body: m.MarkIn) -> dict:
        minutes = self._own(row_id)["minutes"] if body.minutes is None else body.minutes
        if day > self.today:
            raise ValueError("Esse dia ainda não chegou.")
        self.conn.execute("INSERT OR REPLACE INTO planner_routine_marks VALUES (?, ?, ?, ?)", (row_id, day, body.start, minutes))
        return {"date": day, "start": body.start, "minutes": minutes}

    def unmark(self, row_id: int, day: str) -> None:
        self._own(row_id)
        self.conn.execute("DELETE FROM planner_routine_marks WHERE routine_id = ? AND date = ?", (row_id, day))

    def answer(self, row_id: int, body: m.MakeupIn) -> None:
        """Aceita ou recusa repor nesta semana; sem resposta (None), o convite volta."""
        self._own(row_id)
        if body.week != monday(self.today):
            raise Conflict("Esse convite era de outra semana.")
        if body.accept is None:
            self.conn.execute("DELETE FROM planner_routine_makeups WHERE routine_id = ? AND week = ?", (row_id, body.week))
        elif body.accept and not self._item(self._own(row_id), body.week)["invite"]:
            raise Conflict("Esse convite não vale mais.")
        else:
            self.conn.execute("INSERT OR REPLACE INTO planner_routine_makeups VALUES (?, ?, ?)", (row_id, body.week, int(body.accept)))

    # ------------------------------------------------------------ a semana
    def _off(self, week: str) -> dict[str, str]:
        first = date.fromisoformat(week)
        return event_days(self.conn, self.s.owner, first, first + timedelta(days=6),
                          "(no_target = 1 OR type_id IN (SELECT id FROM planner_types WHERE pause_routines = 1))")

    def _marks(self, row_id: int, week: str) -> list[dict]:
        return [dict(r) for r in self.conn.execute(
            "SELECT date, start, minutes FROM planner_routine_marks WHERE routine_id = ? AND date BETWEEN ? AND ? ORDER BY date",
            (row_id, week, shift(week, 6)))]

    def _goal(self, row_id: int, week: str) -> int | None:
        """Meta que valia na semana; None antes de a rotina existir."""
        r = self.conn.execute("SELECT goal FROM planner_routine_goals WHERE routine_id = ? AND week <= ? ORDER BY week DESC LIMIT 1", (row_id, week)).fetchone()
        return r and r["goal"]

    def _item(self, r: sqlite3.Row, week: str) -> dict:
        goal, off, marks = self._goal(r["id"], week), len(self._off(week)), self._marks(r["id"], week)
        target = reduced(goal or 0, off)
        made = self.conn.execute("SELECT accepted FROM planner_routine_makeups WHERE routine_id = ? AND week = ?", (r["id"], week)).fetchone()
        room = target and target < 7 - off
        invite = 0
        if made is None and room and week == monday(self.today) and self.today < shift(week, INVITE_DAYS):
            last = shift(week, -7)
            if r["since"] <= last:  # a primeira semana, começada no meio, não conta como falha
                invite = max(0, reduced(self._goal(r["id"], last) or 0, len(self._off(last))) - len(self._marks(r["id"], last)))
        makeup = bool(made and made["accepted"] and room)
        return {**self._row(r), "target": target + makeup, "makeup": makeup, "invite": invite, "marks": marks,
                "state": "before" if goal is None else "off" if goal and not target else ""}

    def week(self, week: str) -> dict:
        return {"start": week, "off": sorted(self._off(week)),
                "items": [self._item(r, week) for r in self.s._all("planner_routines", "paused = 0")]}

    # ------------------------------------------------------------ levar e trazer
    def export(self) -> list[dict]:
        rows = lambda cols, table, r, order: [dict(x) for x in self.conn.execute(  # noqa: E731
            f"SELECT {cols} FROM {table} WHERE routine_id = ? ORDER BY {order}", (r["id"],))]
        return [{**{k: v for k, v in self._row(r).items() if k != "id"}, "since": r["since"],
                 "goals": rows("week, goal", "planner_routine_goals", r, "week"),
                 "marks": rows("date, start, minutes", "planner_routine_marks", r, "date"),
                 "makeups": [{**x, "accepted": bool(x["accepted"])} for x in rows("week, accepted", "planner_routine_makeups", r, "week")]}
                for r in self.s._all("planner_routines")]

    def restore(self, routines: list[m.TransferRoutine]) -> None:
        for position, r in enumerate(routines):
            row_id = self.s._insert("planner_routines", **r.model_dump(exclude={"goals", "marks", "makeups", "paused"}), paused=int(r.paused), position=position)
            for table, rows in (("goals", [(x.week, x.goal) for x in r.goals]), ("marks", [(x.date, x.start, x.minutes) for x in r.marks]),
                                ("makeups", [(x.week, int(x.accepted)) for x in r.makeups])):
                for x in rows:
                    self.conn.execute(f"INSERT OR REPLACE INTO planner_routine_{table} VALUES (?{', ?' * len(x)})", (row_id, *x))
