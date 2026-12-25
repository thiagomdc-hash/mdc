"""Monta as rotas do Planner com o banco, o login e o relógio do Ponto."""
from __future__ import annotations

from collections.abc import Callable

from fastapi import APIRouter, Depends


def create_router(db: Callable, identity: Callable, now_local: Callable) -> APIRouter:
    router = APIRouter(tags=["planner"])

    @router.get("/today")
    def today(_: tuple = Depends(identity)):
        return {"today": now_local().date().isoformat()}

    return router
