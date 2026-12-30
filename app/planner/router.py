"""Rotas do Planner, com o banco, o login e o relógio recebidos do Ponto.

Sem `from __future__ import annotations`: o FastAPI não resolveria os tipos definidos dentro de create_router.
"""
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import date, timedelta
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query

from .. import worklog
from . import meetings
from . import models as m
from .appointments import Appointments
from .routines import Routines, monday
from .store import Conflict, NotFound, Store, shift
from .transfer import export_data, import_data


def create_router(db: Callable, identity: Callable, now_local: Callable, hours: Callable, workdays: Callable, calendars: meetings.Calendars) -> APIRouter:
    """Do Ponto: `hours(conn, dono, início, fim)` traz as horas e as metas de cada dia; `workdays`, os dias sem meta
    e a hora de saída de hoje."""
    router = APIRouter(tags=["planner"])

    @contextmanager
    def store(owner: str) -> Iterator[Store]:
        """Uma transação por pedido; os erros de regra viram resposta HTTP e desfazem tudo."""
        try:
            with db() as conn:
                conn.execute("BEGIN IMMEDIATE")
                yield Store(conn, owner)
        except NotFound:
            raise HTTPException(404, "Não encontrado.") from None
        except Conflict as exc:
            raise HTTPException(409, str(exc)) from None
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        except sqlite3.IntegrityError as exc:
            if "UNIQUE" not in str(exc):
                raise
            raise HTTPException(409, "Já existe um com esse nome.") from None

    def owner(ident: tuple[str, str] = Depends(identity)) -> str:
        return ident[1]

    Owner = Annotated[str, Depends(owner)]
    RowId = Annotated[int, Path(ge=1, le=2**62)]
    Key = Annotated[Optional[str], Header(alias="Idempotency-Key", min_length=1, max_length=64)]

    def once(who: str, key: Optional[str], make: Callable[[Store], Any]) -> Any:
        """Grava uma vez só por chave: se a resposta se perdeu e a tela repetiu o pedido, devolve a mesma resposta."""
        with store(who) as s:
            return s.once(key, now_local(), lambda: make(s))

    def today() -> str:
        return now_local().date().isoformat()

    @router.get("/today")
    def get_today(_: Owner):
        return {"today": today()}

    @router.get("/year/{year}")
    def get_year(year: m.Year, who: Owner):
        with store(who) as s:
            data = s.year(year, today())
            return {**data, "routines": Routines(s, today()).all(), "ponto": hours(s.conn, who, data["start"], data["end"]), "calendar": calendars.info(s.conn, who)}

    @router.put("/settings")
    def put_settings(body: m.SettingsIn, who: Owner):
        with store(who) as s:
            return s.save_settings(body)

    # ---------------------------------------------------------------- agenda de reuniões
    def agenda(who: str, start: str, end: str) -> dict:
        with store(who) as s:
            week, holidays = monday(start), s.holidays(int(start[:4]))
            ponto = workdays(s.conn, who, week)
            rest = {*ponto["rest"], *(h["date"] for h in holidays if h["kind"] == "holiday" and week <= h["date"] <= shift(week, 6))}
            return {"today": today(), "start": start, "end": end, "routines": {**Routines(s, today()).week(week), "rest": sorted(rest), "leave": ponto["leave"]},
                    "calendar": calendars.info(s.conn, who),
                    "meetings": sorted(meetings.between(s.conn, who, start, end) + Appointments(s).between(start, end), key=lambda r: (r["start"], r["end"])),
                    "dates": [e for e in s.between(start, end)[0] if e["status"] != "cancelled"], "holidays": [h for h in holidays if start <= h["date"] <= end]}

    @router.get("/agenda")
    def get_agenda(start: m.IsoDate, who: Owner, days: Annotated[int, Query(ge=1, le=31)] = 7):
        return agenda(who, start, (date.fromisoformat(start) + timedelta(days=days - 1)).isoformat())

    @router.get("/agenda/today")
    def get_agenda_today(who: Owner):
        """A semana inteira: as sugestões de treino de hoje dependem dos outros dias."""
        start = monday(today())
        return agenda(who, start, (date.fromisoformat(start) + timedelta(days=6)).isoformat())

    @router.put("/calendar")
    def put_calendar(body: m.CalendarIn, who: Owner):
        try:
            calendars.connect(who, body.url)
        except (meetings.Unavailable, ValueError) as exc:
            raise HTTPException(422, str(exc)) from None
        with store(who) as s:
            return calendars.info(s.conn, who)

    @router.post("/calendar/sync")
    def sync_calendar(who: Owner):
        calendars.sync(who)
        with store(who) as s:
            return calendars.info(s.conn, who)

    @router.delete("/calendar")
    def delete_calendar(who: Owner):
        with store(who) as s:
            meetings.forget(s.conn, who)
        return {"ok": True}

    # ---------------------------------------------------------------- compromissos
    @router.post("/appointments", status_code=201)
    def add_appointment(body: m.AppointmentIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: Appointments(s).save(body))

    @router.put("/appointments/{row_id}")
    def put_appointment(row_id: RowId, body: m.AppointmentIn, who: Owner):
        with store(who) as s:
            return Appointments(s).save(body, row_id)

    @router.delete("/appointments/{row_id}")
    def delete_appointment(row_id: RowId, who: Owner):
        with store(who) as s:
            s.delete("planner_appointments", row_id)
        return {"ok": True}

    # ---------------------------------------------------------------- rotinas
    @router.post("/routines", status_code=201)
    def add_routine(body: m.RoutineIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: Routines(s, today()).save(body))

    @router.put("/routines/{row_id}")
    def put_routine(row_id: RowId, body: m.RoutineIn, who: Owner):
        with store(who) as s:
            return Routines(s, today()).save(body, row_id)

    @router.put("/routines/{row_id}/marks/{day}")
    def put_mark(row_id: RowId, day: m.IsoDate, body: m.MarkIn, who: Owner):
        with store(who) as s:
            return Routines(s, today()).mark(row_id, day, body)

    @router.delete("/routines/{row_id}/marks/{day}")
    def delete_mark(row_id: RowId, day: m.IsoDate, who: Owner):
        with store(who) as s:
            Routines(s, today()).unmark(row_id, day)
        return {"ok": True}

    @router.put("/routines/{row_id}/makeup")
    def put_makeup(row_id: RowId, body: m.MakeupIn, who: Owner):
        with store(who) as s:
            Routines(s, today()).answer(row_id, body)
        return {"ok": True}

    # ---------------------------------------------------------------- tipos
    @router.post("/types", status_code=201)
    def add_type(body: m.TypeIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.add_type(body))

    @router.put("/types/{row_id}")
    def put_type(row_id: RowId, body: m.TypeIn, who: Owner):
        with store(who) as s:
            return s.save_type(row_id, body)

    @router.delete("/types/{row_id}")
    def delete_type(row_id: RowId, who: Owner):
        with store(who) as s:
            return {"event_ids": s.delete_type(row_id)}

    # ---------------------------------------------------------------- datas
    @router.post("/events", status_code=201)
    def add_event(body: m.EventIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.save_event(body))

    @router.put("/events/{row_id}")
    def put_event(row_id: RowId, body: m.EventIn, who: Owner):
        with store(who) as s:
            return s.save_event(body, row_id)

    # ---------------------------------------------------------------- períodos de trabalho
    @router.post("/work-periods", status_code=201)
    def add_period(body: m.WorkPeriodIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.save_period(body))

    @router.put("/work-periods/{row_id}")
    def put_period(row_id: RowId, body: m.WorkPeriodIn, who: Owner):
        with store(who) as s:
            return s.save_period(body, row_id)

    # ---------------------------------------------------------------- planos
    @router.post("/plans", status_code=201)
    def add_plan(body: m.PlanIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.add_plan(body))

    @router.post("/plans/carry", status_code=201)
    def carry(body: m.CarryIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.carry(body.year))

    @router.put("/plans/{row_id}")
    def put_plan(row_id: RowId, body: m.PlanPatch, who: Owner):
        with store(who) as s:
            return s.save_plan(row_id, body)

    @router.post("/plans/{row_id}/items", status_code=201)
    def add_item(row_id: RowId, body: m.ItemIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.add_item(row_id, body))

    @router.put("/plan-items/{row_id}")
    def put_item(row_id: RowId, body: m.ItemPatch, who: Owner):
        with store(who) as s:
            item = s.save_item(row_id, body)
            if item["personal"]:
                worklog.release(s.conn, who, row_id, now_local())
            return item

    @router.post("/plan-items/{row_id}/subitems", status_code=201)
    def add_subitem(row_id: RowId, body: m.SubitemIn, who: Owner, key: Key = None):
        return once(who, key, lambda s: s.add_subitem(row_id, body))

    @router.put("/plan-subitems/{row_id}")
    def put_subitem(row_id: RowId, body: m.SubitemIn, who: Owner):
        with store(who) as s:
            return s.save_subitem(row_id, body)

    # ---------------------------------------------------------------- exclusões sem regra própria
    def add_delete(path: str, table: str) -> None:
        def remove(row_id: RowId, who: Owner):
            with store(who) as s:
                s.delete(table, row_id)
            return {"ok": True}
        router.add_api_route(f"/{path}/{{row_id}}", remove, methods=["DELETE"], name=f"delete_{table}")

    for path, table in (("events", "planner_events"), ("work-periods", "planner_work_periods"),
                        ("plans", "planner_plan_categories"), ("plan-items", "planner_plan_items"),
                        ("plan-subitems", "planner_plan_subitems"), ("routines", "planner_routines")):
        add_delete(path, table)

    # ---------------------------------------------------------------- levar e trazer
    @router.get("/export")
    def export(who: Owner):
        with store(who) as s:
            return export_data(s)

    @router.post("/import")
    def import_(body: m.Transfer, who: Owner, key: Key = None):
        return once(who, key, lambda s: import_data(s, body))

    return router
