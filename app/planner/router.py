"""Rotas do Planner, com o banco, o login e o relógio recebidos do Ponto.

Sem `from __future__ import annotations`: o FastAPI não resolveria os tipos definidos dentro de create_router.
"""
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path

from .. import worklog
from . import models as m
from .store import Conflict, NotFound, Store
from .transfer import export_data, import_data


def create_router(db: Callable, identity: Callable, now_local: Callable, hours: Callable) -> APIRouter:
    """`hours(conn, dono, início, fim)` traz do Ponto as horas e as metas de cada dia."""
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

    def today() -> str:
        return now_local().date().isoformat()

    @router.get("/today")
    def get_today(_: Owner):
        return {"today": today()}

    @router.get("/year/{year}")
    def get_year(year: m.Year, who: Owner):
        with store(who) as s:
            data = s.year(year, today())
            return {**data, "ponto": hours(s.conn, who, data["start"], data["end"])}

    @router.put("/settings")
    def put_settings(body: m.SettingsIn, who: Owner):
        with store(who) as s:
            return s.save_settings(body)

    # ---------------------------------------------------------------- tipos
    @router.post("/types", status_code=201)
    def add_type(body: m.TypeIn, who: Owner):
        with store(who) as s:
            return s.add_type(body)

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
    def add_event(body: m.EventIn, who: Owner):
        with store(who) as s:
            return s.save_event(body)

    @router.put("/events/{row_id}")
    def put_event(row_id: RowId, body: m.EventIn, who: Owner):
        with store(who) as s:
            return s.save_event(body, row_id)

    # ---------------------------------------------------------------- períodos de trabalho
    @router.post("/work-periods", status_code=201)
    def add_period(body: m.WorkPeriodIn, who: Owner):
        with store(who) as s:
            return s.save_period(body)

    @router.put("/work-periods/{row_id}")
    def put_period(row_id: RowId, body: m.WorkPeriodIn, who: Owner):
        with store(who) as s:
            return s.save_period(body, row_id)

    # ---------------------------------------------------------------- planos
    @router.post("/plans", status_code=201)
    def add_plan(body: m.PlanIn, who: Owner):
        with store(who) as s:
            return s.add_plan(body)

    @router.post("/plans/carry", status_code=201)
    def carry(body: m.CarryIn, who: Owner):
        with store(who) as s:
            return s.carry(body.year)

    @router.put("/plans/{row_id}")
    def put_plan(row_id: RowId, body: m.PlanPatch, who: Owner):
        with store(who) as s:
            return s.save_plan(row_id, body)

    @router.post("/plans/{row_id}/items", status_code=201)
    def add_item(row_id: RowId, body: m.ItemIn, who: Owner):
        with store(who) as s:
            return s.add_item(row_id, body)

    @router.put("/plan-items/{row_id}")
    def put_item(row_id: RowId, body: m.ItemPatch, who: Owner):
        with store(who) as s:
            item = s.save_item(row_id, body)
            if item["personal"]:
                worklog.release(s.conn, who, row_id, now_local())
            return item

    @router.post("/plan-items/{row_id}/subitems", status_code=201)
    def add_subitem(row_id: RowId, body: m.SubitemIn, who: Owner):
        with store(who) as s:
            return s.add_subitem(row_id, body)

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
                        ("plan-subitems", "planner_plan_subitems")):
        add_delete(path, table)

    # ---------------------------------------------------------------- levar e trazer
    @router.get("/export")
    def export(who: Owner):
        with store(who) as s:
            return export_data(s)

    @router.post("/import")
    def import_(body: m.Transfer, who: Owner):
        with store(who) as s:
            return import_data(s, body)

    return router
