"""Leitura e gravação do Planner. Toda consulta filtra pelo dono dos dados."""
from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any, Optional

from . import models as m
from .rules import BIRTHDAY, RESTFUL, business_days, holidays_br, next_year, occurrences

DEFAULT_TYPES = (
    ("Feriado", "#a84a39", "holiday"),
    ("Férias", "#111111", None),
    ("Passeio", "#4b678c", None),
    ("Prazo", "#a57d2f", None),
    ("Visita", "#43766c", None),
    ("Facultativo", "#847060", "optional"),
    (*BIRTHDAY, None),
)


class NotFound(Exception):
    """Não existe ou é de outra pessoa: para quem pede, dá no mesmo."""


class Conflict(Exception):
    """O pedido é válido, mas não combina com o que já está gravado."""


def shift(iso: str, days: int) -> str:
    return (date.fromisoformat(iso) + timedelta(days=days)).isoformat()


def days_off(conn: sqlite3.Connection, owner: str, start: date, end: date) -> dict[str, str]:
    """Dias marcados como folga, com o título da data."""
    return event_days(conn, owner, start, end, "no_target = 1")


def event_days(conn: sqlite3.Connection, owner: str, start: date, end: date, where: str) -> dict[str, str]:
    """Dias cobertos pelas datas que atendem à condição, com o título. Data cancelada não vale."""
    rows = conn.execute(
        f"SELECT title, start_date, end_date, yearly FROM planner_events WHERE owner = ? AND {where}"
        " AND status <> 'cancelled' AND start_date <= ? AND (end_date >= ? OR yearly = 1) ORDER BY start_date DESC, id DESC",
        (owner, end.isoformat(), start.isoformat()))
    out = {}
    for r in rows:
        for low, high in occurrences(r["start_date"], r["end_date"], start.isoformat(), end.isoformat()) if r["yearly"] else [(r["start_date"], r["end_date"])]:
            first, last = max(start, date.fromisoformat(low)), min(end, date.fromisoformat(high))
            out.update({(first + timedelta(days=n)).isoformat(): r["title"] for n in range((last - first).days + 1)})
    return out


class Store:
    def __init__(self, conn: sqlite3.Connection, owner: str, create: bool = True):
        """`create=False` só lê: não prepara os ajustes e os tipos de uma conta nova."""
        self.conn, self.owner = conn, owner
        if create and conn.execute("INSERT OR IGNORE INTO planner_settings (owner) VALUES (?)", (owner,)).rowcount:
            conn.executemany(
                "INSERT INTO planner_types (owner, name, color, kind, position, pause_routines) VALUES (?, ?, ?, ?, ?, ?)",
                [(owner, name, color, kind, n, int(name in RESTFUL)) for n, (name, color, kind) in enumerate(DEFAULT_TYPES)],
            )

    # ------------------------------------------------------------ apoio
    def once(self, key: Optional[str], now: datetime, make: Callable[[], Any]) -> Any:
        """Com uma chave já usada por esta conta, devolve a resposta de antes sem gravar de novo. As chaves valem dois dias."""
        if key is None:
            return make()
        row = self.conn.execute("SELECT answer FROM planner_requests WHERE owner = ? AND key = ?", (self.owner, key)).fetchone()
        if row:
            return json.loads(row["answer"])
        answer = make()
        self.conn.execute("DELETE FROM planner_requests WHERE created_at < ?", ((now - timedelta(days=2)).isoformat(),))
        self.conn.execute("INSERT INTO planner_requests (owner, key, answer, created_at) VALUES (?, ?, ?, ?)",
                          (self.owner, key, json.dumps(answer, ensure_ascii=False), now.isoformat()))
        return answer

    def _own(self, table: str, row_id: int) -> sqlite3.Row:
        row = self.conn.execute(f"SELECT * FROM {table} WHERE id = ? AND owner = ?", (row_id, self.owner)).fetchone()
        if row is None:
            raise NotFound
        return row

    def _all(self, table: str, where: str = "1", args: tuple = (), order: str = "position, id") -> list[sqlite3.Row]:
        return self.conn.execute(
            f"SELECT * FROM {table} WHERE owner = ? AND ({where}) ORDER BY {order}", (self.owner, *args)).fetchall()

    def _insert(self, table: str, **values: Any) -> int:
        values["owner"] = self.owner
        marks = ", ".join("?" * len(values))
        return self.conn.execute(
            f"INSERT INTO {table} ({', '.join(values)}) VALUES ({marks})", tuple(values.values())).lastrowid

    def _update(self, table: str, row_id: int, **values: Any) -> None:
        sets = ", ".join(f"{k} = ?" for k in values)
        self.conn.execute(f"UPDATE {table} SET {sets} WHERE id = ? AND owner = ?",
                          (*values.values(), row_id, self.owner))

    def delete(self, table: str, row_id: int) -> None:
        self._own(table, row_id)
        self.conn.execute(f"DELETE FROM {table} WHERE id = ? AND owner = ?", (row_id, self.owner))

    def _place(self, table: str, parent: str, parent_id: int, row_id: int, position: Optional[int]) -> None:
        """Põe a linha na posição pedida (ou no fim) e renumera as irmãs."""
        ids = [r["id"] for r in self._all(table, f"{parent} = ? AND id <> ?", (parent_id, row_id))]
        ids.insert(len(ids) if position is None else position, row_id)
        self.conn.executemany(f"UPDATE {table} SET position = ? WHERE id = ?", [(n, i) for n, i in enumerate(ids)])

    # ------------------------------------------------------------ ajustes e tipos
    def settings(self) -> dict:
        row = self.conn.execute("SELECT * FROM planner_settings WHERE owner = ?", (self.owner,)).fetchone()
        return {"first_month": row["first_month"], "week_start": row["week_start"]}

    def save_settings(self, body: m.SettingsIn) -> dict:
        self.conn.execute("UPDATE planner_settings SET first_month = ?, week_start = ? WHERE owner = ?",
                          (body.first_month, body.week_start, self.owner))
        return self.settings()

    @staticmethod
    def _type(row: sqlite3.Row) -> dict:
        return {**{k: row[k] for k in ("id", "name", "color", "kind")}, "pause_routines": bool(row["pause_routines"])}

    def types(self) -> list[dict]:
        return [self._type(r) for r in self._all("planner_types")]

    def add_type(self, body: m.TypeIn) -> dict:
        last = self.conn.execute("SELECT COALESCE(MAX(position), -1) FROM planner_types WHERE owner = ?",
                                 (self.owner,)).fetchone()[0]
        type_id = self._insert("planner_types", name=body.name, color=body.color, position=last + 1,
                               pause_routines=int(body.name in RESTFUL if body.pause_routines is None else body.pause_routines))
        for event_id in body.event_ids:
            self._own("planner_events", event_id)
            self._update("planner_events", event_id, type_id=type_id)
        return self._type(self._own("planner_types", type_id))

    def save_type(self, type_id: int, body: m.TypeIn) -> dict:
        self._own("planner_types", type_id)
        extra = {} if body.pause_routines is None else {"pause_routines": int(body.pause_routines)}
        self._update("planner_types", type_id, name=body.name, color=body.color, **extra)
        return self._type(self._own("planner_types", type_id))

    def delete_type(self, type_id: int) -> list[int]:
        """Exclui o tipo e devolve as datas que ficaram sem ele, para poder desfazer."""
        if self._own("planner_types", type_id)["kind"]:
            raise Conflict("Este tipo controla os feriados e não pode ser excluído.")
        event_ids = [r["id"] for r in self._all("planner_events", "type_id = ?", (type_id,), "id")]
        self.delete("planner_types", type_id)
        return event_ids

    # ------------------------------------------------------------ datas e períodos
    @staticmethod
    def _event(row: sqlite3.Row) -> dict:
        return {"id": row["id"], "title": row["title"], "note": row["note"], "type_id": row["type_id"],
                "start": row["start_date"], "end": row["end_date"], "status": row["status"],
                "no_target": bool(row["no_target"]), "yearly": bool(row["yearly"])}

    def event(self, event_id: int) -> dict:
        return self._event(self._own("planner_events", event_id))

    def save_event(self, body: m.EventIn, event_id: Optional[int] = None) -> dict:
        if body.type_id is not None:
            self._own("planner_types", body.type_id)
        values = {"title": body.title, "note": body.note, "type_id": body.type_id, "status": body.status,
                  "start_date": body.start, "end_date": body.end}
        if body.no_target is not None:
            values["no_target"] = int(body.no_target)
        yearly = body.yearly if body.yearly is not None else bool(event_id and self._own("planner_events", event_id)["yearly"])
        if yearly and body.end >= next_year(body.start):
            raise ValueError("Uma data que se repete todo ano precisa durar menos de um ano.")
        values["yearly"] = int(yearly)
        event_id = self._save("planner_events", event_id, values)
        return self._event(self._own("planner_events", event_id))

    def _save(self, table: str, row_id: Optional[int], values: dict) -> int:
        if row_id is None:
            return self._insert(table, **values)
        self._own(table, row_id)
        self._update(table, row_id, **values)
        return row_id

    def _period(self, row: sqlite3.Row) -> dict:
        start, end = date.fromisoformat(row["start_date"]), date.fromisoformat(row["end_date"])
        return {"id": row["id"], "name": row["name"], "start": row["start_date"], "end": row["end_date"],
                "business_days": business_days(start, end, set(self._ponto_holidays(row["start_date"], row["end_date"])))}

    def save_period(self, body: m.WorkPeriodIn, period_id: Optional[int] = None) -> dict:
        period_id = self._save("planner_work_periods", period_id,
                               {"name": body.name, "start_date": body.start, "end_date": body.end})
        return self._period(self._own("planner_work_periods", period_id))

    def _ponto_holidays(self, start: str, end: str) -> dict[str, str]:
        """Feriados cadastrados no Ponto: uma lista só para todas as contas (somente leitura aqui)."""
        return {r["date"]: r["name"] for r in self.conn.execute(
            "SELECT date, name FROM holidays WHERE date BETWEEN ? AND ?", (start, end))}

    def holidays(self, year: int) -> list[dict]:
        out = {h["date"]: {"date": h["date"], "name": h["name"], "kind": "optional" if h["optional"] else "holiday"}
               for y in (year, year + 1) for h in holidays_br(y)}
        for day, name in self._ponto_holidays(f"{year}-01-01", f"{year + 1}-12-31").items():
            out[day] = {"date": day, "name": name, "kind": "holiday"}
        return [out[d] for d in sorted(out)]

    # ------------------------------------------------------------ planos
    @staticmethod
    def _subitem(row: sqlite3.Row) -> dict:
        return {"id": row["id"], "title": row["title"], "start": row["start_date"], "end": row["end_date"],
                "done": bool(row["done"]), "note": row["note"], "checks": json.loads(row["checks"])}

    @staticmethod
    def _details(body: m.SubitemIn) -> dict:
        """Observações e checklist, só o que veio no pedido."""
        out = {} if body.note is None else {"note": body.note}
        return out if body.checks is None else {
            **out, "checks": json.dumps([c.model_dump() for c in body.checks], ensure_ascii=False)}

    def _item(self, row: sqlite3.Row) -> dict:
        subs = self._all("planner_plan_subitems", "item_id = ?", (row["id"],))
        return {"id": row["id"], "title": row["title"], "note": row["note"], "status": row["status"], "personal": bool(row["personal"]),
                "start": row["start_date"], "end": row["end_date"], "subitems": [self._subitem(s) for s in subs]}

    def item(self, item_id: int) -> dict:
        return self._item(self._own("planner_plan_items", item_id))

    def subitem(self, sub_id: int) -> dict:
        return self._subitem(self._own("planner_plan_subitems", sub_id))

    def _plan(self, row: sqlite3.Row) -> dict:
        rows = self._all("planner_plan_items", "category_id = ?", (row["id"],))
        return {"id": row["id"], "name": row["name"], "color": row["color"],
                "items": [self._item(r) for r in rows]}

    def plans(self, year: int) -> list[dict]:
        return [self._plan(r) for r in self._all("planner_plan_categories", "year = ?", (year,))]

    def plans_crossing(self, year: int, low: str, high: str) -> list[dict]:
        """Planos de outros anos, só com os itens cujo prazo cai entre `low` e `high`."""
        found = []
        for row in self._all("planner_plan_categories", "year <> ?", (year,), "year, position, id"):
            plan = self._plan(row)
            plan["items"] = [i for i in plan["items"] if i["start"] and i["start"] <= high and i["end"] >= low]
            if plan["items"]:
                found.append({**plan, "year": row["year"]})
        return found

    def _free_color(self, year: int) -> str:
        used = [r["color"] for r in self._all("planner_plan_categories", "year = ?", (year,))]
        return min(m.PLAN_COLORS, key=used.count)

    def add_plan(self, body: m.PlanIn) -> dict:
        plan_id = self._insert("planner_plan_categories", year=body.year, name=body.name,
                               color=body.color or self._free_color(body.year))
        self._place("planner_plan_categories", "year", body.year, plan_id, body.position)
        for item in body.items:
            self.add_item(plan_id, item.model_copy(update={"position": None, "personal": body.personal if item.personal is None else item.personal}))
        return self._plan(self._own("planner_plan_categories", plan_id))

    def save_plan(self, plan_id: int, body: m.PlanPatch) -> dict:
        row = self._own("planner_plan_categories", plan_id)
        self._update("planner_plan_categories", plan_id, name=body.name, color=body.color or row["color"])
        return self._plan(self._own("planner_plan_categories", plan_id))

    def add_item(self, plan_id: int, body: m.ItemIn) -> dict:
        self._own("planner_plan_categories", plan_id)
        personal = body.personal
        if personal is None:
            siblings = self._all("planner_plan_items", "category_id = ?", (plan_id,))
            personal = bool(siblings and siblings[-1]["personal"])
        item_id = self._insert("planner_plan_items", category_id=plan_id, title=body.title, note=body.note, personal=int(personal),
                               status=body.status, start_date=body.start, end_date=body.end)
        self._place("planner_plan_items", "category_id", plan_id, item_id, body.position)
        for sub in body.subitems:
            self.add_subitem(item_id, sub.model_copy(update={"position": None}))
        return self.item(item_id)

    def save_item(self, item_id: int, body: m.ItemPatch) -> dict:
        row = self._own("planner_plan_items", item_id)
        subs = self._all("planner_plan_subitems", "item_id = ?", (item_id,))
        moved = 0
        if body.shift_subitems and row["start_date"] and body.start:
            moved = (date.fromisoformat(body.start) - date.fromisoformat(row["start_date"])).days
        for s in subs:
            if s["start_date"]:
                start, end = shift(s["start_date"], moved), shift(s["end_date"], moved)
                m.check_inside(s["title"], start, end, body.start, body.end)
                self._update("planner_plan_subitems", s["id"], start_date=start, end_date=end)
        self._update("planner_plan_items", item_id, title=body.title, note=body.note, status=body.status,
                     personal=row["personal"] if body.personal is None else int(body.personal), start_date=body.start, end_date=body.end)
        plan_id = row["category_id"]
        if body.plan_id not in (None, plan_id):
            target = self._own("planner_plan_categories", body.plan_id)
            if target["year"] != self._own("planner_plan_categories", plan_id)["year"]:
                raise ValueError("A categoria precisa ser do mesmo ano.")
            self._update("planner_plan_items", item_id, category_id=body.plan_id)
            self._place("planner_plan_items", "category_id", body.plan_id, item_id, body.position)
        elif body.position is not None:
            self._place("planner_plan_items", "category_id", plan_id, item_id, body.position)
        return self.item(item_id)

    def add_subitem(self, item_id: int, body: m.SubitemIn) -> dict:
        item = self._own("planner_plan_items", item_id)
        m.check_inside(body.title, body.start, body.end, item["start_date"], item["end_date"])
        sub_id = self._insert("planner_plan_subitems", item_id=item_id, title=body.title, start_date=body.start,
                              end_date=body.end, done=int(body.done), **self._details(body))
        self._place("planner_plan_subitems", "item_id", item_id, sub_id, body.position)
        return self._subitem(self._own("planner_plan_subitems", sub_id))

    def save_subitem(self, sub_id: int, body: m.SubitemIn) -> dict:
        row = self._own("planner_plan_subitems", sub_id)
        item = self._own("planner_plan_items", row["item_id"])
        m.check_inside(body.title, body.start, body.end, item["start_date"], item["end_date"])
        self._update("planner_plan_subitems", sub_id, title=body.title, start_date=body.start, end_date=body.end,
                     done=int(body.done), **self._details(body))
        if body.position is not None:
            self._place("planner_plan_subitems", "item_id", row["item_id"], sub_id, body.position)
        return self._subitem(self._own("planner_plan_subitems", sub_id))

    def can_carry(self, year: int) -> bool:
        if self._all("planner_plan_categories", "year = ?", (year,)):
            return False
        return self.conn.execute(
            "SELECT 1 FROM planner_plan_items i JOIN planner_plan_categories c ON c.id = i.category_id "
            "WHERE c.owner = ? AND c.year = ? AND i.status <> 'done' LIMIT 1", (self.owner, year - 1)).fetchone() is not None

    def carry(self, year: int) -> list[dict]:
        """Copia para `year` o que não terminou no ano anterior, sem prazos. O ano anterior não muda."""
        if not self.can_carry(year):
            raise Conflict("Este ano já tem planos ou não há pendências no ano anterior.")
        for plan in self.plans(year - 1):
            items = [m.ItemIn(title=i["title"], note=i["note"], status=i["status"], personal=i["personal"],
                              subitems=[m.SubitemIn(title=s["title"], note=s["note"], checks=[c for c in s["checks"] if not c["done"]])
                                        for s in i["subitems"] if not s["done"]])
                     for i in plan["items"] if i["status"] != "done"]
            if items:
                self.add_plan(m.PlanIn(year=year, name=plan["name"], color=plan["color"], items=items))
        return self.plans(year)

    # ------------------------------------------------------------ o ano
    def between(self, low: str, high: str) -> tuple[list[dict], list[dict]]:
        """Datas e períodos de trabalho que passam pelo intervalo. A data que se repete vem uma vez por ano, com o mesmo id
        e as datas daquele ano; `first` traz as da primeira vez, que são as gravadas."""
        crosses = ("start_date <= ? AND end_date >= ?", (high, low), "start_date, end_date, id")
        events = [self._event(r) for r in self._all("planner_events", "yearly = 0 AND " + crosses[0], *crosses[1:])]
        for row in self._all("planner_events", "yearly = 1 AND start_date <= ?", (high,), "id"):
            event = self._event(row)
            events += [{**event, "start": start, "end": end, "first": {"start": event["start"], "end": event["end"]}}
                       for start, end in occurrences(event["start"], event["end"], low, high)]
        return (sorted(events, key=lambda e: (e["start"], e["end"], e["id"])),
                [self._period(r) for r in self._all("planner_work_periods", *crosses)])

    def year(self, year: int, today: str) -> dict:
        settings = self.settings()
        first = settings["first_month"]
        start = date(year, first, 1)
        end = date(year + 1, first, 1) - timedelta(days=1)
        low, high = f"{year}-01-01", max(end.isoformat(), f"{year}-12-31")
        events, periods = self.between(low, high)
        return {
            "year": year, "today": today, "start": start.isoformat(), "end": end.isoformat(), "settings": settings,
            "types": self.types(), "holidays": self.holidays(year),
            "events": events,
            "work_periods": periods,
            "plans": self.plans(year), "other_plans": self.plans_crossing(year, start.isoformat(), end.isoformat()), "can_carry": self.can_carry(year),
        }
