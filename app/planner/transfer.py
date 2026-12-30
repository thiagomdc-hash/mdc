"""Exportar e importar os dados do Planner de uma conta. O arquivo não leva ids nem o dono."""
from __future__ import annotations

from . import models as m
from .appointments import Appointments
from .routines import Routines
from .rules import BIRTHDAY
from .store import DEFAULT_TYPES, Conflict, Store


def _clean(value):
    """Tira ids, em qualquer nível."""
    if isinstance(value, list):
        return [_clean(v) for v in value]
    if isinstance(value, dict):
        return {k: _clean(v) for k, v in value.items() if k not in ("id", "type_id", "kind", "business_days")}
    return value


def export_data(store: Store) -> dict:
    names = {t["id"]: t["name"] for t in store.types()}
    events = [store._event(r) for r in store._all("planner_events", order="start_date, end_date, id")]
    periods = store._all("planner_work_periods", order="start_date, end_date, id")
    plans = [{"year": row["year"], **store._plan(row)}
             for row in store._all("planner_plan_categories", order="year, position, id")]
    return {
        "version": 1,
        "settings": store.settings(),
        "types": _clean(store.types()),
        "events": [{**_clean(e), "type": names.get(e["type_id"])} for e in events],
        "work_periods": [{"name": r["name"], "start": r["start_date"], "end": r["end_date"]} for r in periods],
        "plans": _clean(plans),
        "routines": Routines(store, "").export(),
        "appointments": _clean(Appointments(store).all()),
    }


def import_data(store: Store, data: m.Transfer) -> dict:
    """Grava tudo na transação aberta; qualquer erro desfaz tudo."""
    if store._all("planner_events", order="id") or store._all("planner_plan_categories") or store._all("planner_routines") or Appointments(store).all():
        raise Conflict("Só dá para importar numa conta sem datas, sem planos, sem rotinas e sem compromissos.")
    store.save_settings(data.settings)
    known = {t["name"]: t for t in store.types()}
    ids = {}
    for position, t in enumerate(data.types):
        old = known.get(t.name)
        saved = store.save_type(old["id"], m.TypeIn(**t.model_dump())) if old else store.add_type(m.TypeIn(**t.model_dump()))
        store._update("planner_types", saved["id"], position=position)
        ids[t.name] = saved["id"]
    if data.types:  # um tipo inicial que não veio no arquivo foi excluído na conta de origem
        for name, _, kind in DEFAULT_TYPES:
            if name in known and name not in ids and not kind and name != BIRTHDAY[0]:  # arquivos até a 1.7.10 não trazem Aniversário
                store.delete("planner_types", known[name]["id"])
    ids = {t["name"]: t["id"] for t in store.types()}
    for e in data.events:
        if e.type is not None and e.type not in ids:
            raise ValueError(f"A data “{e.title}” usa o tipo “{e.type}”, que não está no arquivo.")
        store.save_event(m.EventIn(title=e.title, note=e.note, start=e.start, end=e.end, status=e.status,
                                   type_id=ids.get(e.type), no_target=e.no_target, yearly=e.yearly))
    have = {(r["name"], r["start_date"], r["end_date"]) for r in store._all("planner_work_periods", order="id")}
    for w in data.work_periods:
        if (w.name, w.start, w.end) not in have:
            store.save_period(w)
    seen = set()
    for plan in data.plans:
        if (plan.year, plan.name) in seen:
            raise ValueError(f"A categoria “{plan.name}” aparece duas vezes em {plan.year}.")
        seen.add((plan.year, plan.name))
        store.add_plan(plan.model_copy(update={"position": None}))
    Routines(store, "").restore(data.routines)
    for a in data.appointments:
        Appointments(store).save(a)
    return {"events": len(data.events), "plans": len(data.plans), "items": sum(len(p.items) for p in data.plans)}
