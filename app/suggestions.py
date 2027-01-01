"""Sugestões dos agentes de IA para o Planner: o agente propõe, a pessoa aprova ou recusa no Orbita.

Uma sugestão guarda só o que muda (`changes`), o valor de antes (`before`) e o texto que a pessoa lê (`rows`).
Nada chega ao Planner antes de aprovar; se o item mudou nesse meio-tempo, a sugestão não grava por cima.
"""
import json
import sqlite3
from datetime import date, timedelta
from typing import Any, Optional

from pydantic import ValidationError

from .planner import models as m
from .planner.rules import in_year
from .planner.store import Conflict, NotFound, Store

SCHEMA = """
CREATE TABLE IF NOT EXISTS agent_suggestions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT    NOT NULL,
    agent_id    INTEGER NOT NULL REFERENCES agent_keys(id) ON DELETE CASCADE,
    action      TEXT    NOT NULL,                     -- 'event.new', 'item.edit'...
    target      INTEGER,                              -- o que muda, ou o plano que recebe o subitem
    changes     TEXT    NOT NULL,
    before      TEXT    NOT NULL,
    kind        TEXT    NOT NULL,
    title       TEXT    NOT NULL,
    rows        TEXT    NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'refused', 'undone')),
    result      TEXT,                                 -- o que a aprovação gravou, para desfazer
    created_at  TEXT    NOT NULL,
    decided_at  TEXT
);
CREATE INDEX IF NOT EXISTS agent_idx_suggestions ON agent_suggestions(owner, status);
"""
MAX_PENDING = 50
WAITING = "Nada mudou ainda: a sugestão espera a aprovação da pessoa no Orbita."
CHANGED = "O item mudou depois desta sugestão. Recuse e peça de novo."
GONE = "O item desta sugestão não existe mais. Recuse e peça de novo."

EVENT_STATUS = {"tbd": "A definir", "ok": "Certo", "cancelled": "Não rolou", "unsure": "Em dúvida"}
PLAN_STATUS = {"todo": "Iniciar", "doing": "Andamento", "stopped": "Parado", "done": "Concluído"}
DECIDED = {"pending": "esperando aprovação", "approved": "aprovada", "refused": "recusada", "undone": "desfeita"}
REPEATS = {"nenhuma": False, "anual": True}
STATUS = {"event": EVENT_STATUS, "item": PLAN_STATUS, "sub": {}}
TABLES = {"event": "planner_events", "item": "planner_plan_items", "sub": "planner_plan_subitems"}
FIELDS = {  # nome no agente -> nome no Planner
    "event": {"titulo": "title", "inicio": "start", "fim": "end", "tipo": "type_id", "recorrencia": "yearly", "situacao": "status", "observacao": "note"},
    "item": {"titulo": "title", "inicio": "start", "prazo": "end", "situacao": "status", "observacao": "note"},
    "sub": {"titulo": "title", "inicio": "start", "prazo": "end", "feito": "done", "observacao": "note", "checklist": "checks"},
}


class BadArgument(ValueError):
    """Argumento errado: a explicação volta para o agente, que pode corrigir e tentar de novo."""


def init(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    # a situação "partial" virou "doing" na 1.7.26: sem isto, a sugestão que a viu pareceria vencida
    for col in ("changes", "before", "result"):
        conn.execute(f"UPDATE agent_suggestions SET {col} = replace({col}, ?, ?) WHERE {col} LIKE '%partial%'", ('"status": "partial"', '"status": "doing"'))


def explain(exc: Exception) -> str:
    """O erro em uma frase que a pessoa ou o agente entende."""
    if isinstance(exc, NotFound):
        return GONE
    if not isinstance(exc, ValidationError):
        return str(exc)
    err = exc.errors()[0]
    if err["type"] == "value_error":
        return str(err["ctx"]["error"])
    field = str(err["loc"][-1]) if err["loc"] else ""
    field = "checks" if field == "text" else field  # uma tarefa do checklist
    name = "categoria" if field == "name" else next((pt for names in FIELDS.values() for pt, en in names.items() if en == field), field)
    if err["type"] == "string_too_long":
        return f"'{name}' passa do limite de {err['ctx']['max_length']} letras."
    if err["type"] == "too_long":
        return f"'{name}' passa do limite de {err['ctx']['max_length']}."
    return f"'{name}' está vazio ou tem um valor inválido."


# ---------------------------------------------------------------- texto para a pessoa
def _br(iso: str) -> str:
    return "/".join(reversed(iso.split("-")))


def _period(start: Optional[str], end: Optional[str]) -> str:
    return "sem prazo" if not start else _br(start) if start == end else f"{_br(start)} a {_br(end)}"


def _row(label: Optional[str], new: str, old: Optional[str] = None) -> dict:
    return {"label": label, "old": old, "new": new}


def _subitem_text(sub: dict) -> str:
    notes = [t for t in (_period(sub["start"], sub["end"]) if sub["start"] else "", "feito" if sub["done"] else "") if t]
    return sub["title"] + (f" ({', '.join(notes)})" if notes else "")


def _long(label: str, new: str, old: Optional[str] = None) -> dict:
    """Texto que pode ter várias linhas: a tela mostra em bloco."""
    return {**_row(label, new, old), "block": True}


def _tasks(checks: list[dict]) -> str:
    return "\n".join(f"• {c['text']}" for c in checks)


def _rows(store: Store, what: str, new: dict, old: Optional[dict]) -> list[dict]:
    """O que a pessoa lê: na criação, tudo o que será gravado; na mudança, o antes e o depois."""
    types = {t["id"]: t["name"] for t in store.types()}
    texts = {
        "title": ("Título", str),
        "type_id": ("Tipo", lambda v: types.get(v, "sem tipo")),
        "yearly": ("Repete", lambda v: "todo ano" if v else "não"),
        "status": ("Situação", lambda v: STATUS[what][v]),
        "note": ("Observação", lambda v: v or "vazia"),
        "done": ("Feito", lambda v: "sim" if v else "não"),
    }
    out = []
    if old is None:
        if what == "item":
            out.append(_row(None, PLAN_STATUS[new.get("status", "todo")]))
        if new.get("start"):
            out.append(_row(None, _period(new["start"], new["end"])))
        if new.get("yearly"):
            out.append(_row(None, "todo ano"))
        out += [_row(texts[k][0], texts[k][1](new[k])) for k in ("type_id", "status", "note", "done")
                if new.get(k) and not (what == "item" and k == "status") and not (what == "sub" and k == "note")]
        for sub, of in [(new, "")] if what == "sub" else [(s, f" de {s['title']}") for s in new.get("subitems", [])]:
            out += [_long(f"Observações{of}", sub["note"])] if sub["note"] else []
            out += [_long(f"Checklist{of}", _tasks(sub["checks"]))] if sub["checks"] else []
        if new.get("subitems"):
            out.append(_row("Subitens", "; ".join(map(_subitem_text, new["subitems"]))))
        return out
    if "start" in new:
        out.append(_row("Data" if what == "event" else "Prazo", _period(new["start"], new["end"]), _period(old["start"], old["end"])))
    out += [_row(label, text(new[k]), text(old[k])) for k, (label, text) in texts.items() if k in new and not (what == "sub" and k == "note")]
    if what == "sub" and "note" in new:
        out.append(_long("Observações", new["note"] or "vazias", old["note"] or None))
    if "checks" in new:
        out.append(_long("Tarefas a acrescentar", _tasks(new["checks"][len(old["checks"]):])))
    return out


# ---------------------------------------------------------------- argumentos do agente
def _number(args: dict, name: str) -> int:
    value = args.get(name)
    if type(value) is not int or not 1 <= value <= 2**62:
        raise BadArgument(f"'{name}' precisa ser o número que a consulta devolve em 'id'.")
    return value


def _fields(store: Store, what: str, args: dict, extra: tuple = ()) -> dict:
    """Troca os nomes e os textos do agente pelos do Planner."""
    names, out = FIELDS[what], {}
    for name, value in args.items():
        if name in extra:
            continue
        if name not in names:
            raise BadArgument(f"Campo desconhecido: '{name}'. Use {', '.join((*extra, *names))}.")
        field = names[name]
        if field == "done":
            if type(value) is not bool:
                raise BadArgument("'feito' precisa ser true ou false.")
        elif field == "checks":
            if not isinstance(value, list) or not all(isinstance(t, str) for t in value):
                raise BadArgument("'checklist' precisa ser uma lista de textos, um por tarefa.")
            value = [{"text": " ".join(t.split()), "done": False} for t in value]
        elif value is None and field in ("note", "type_id", "start", "end"):
            value = "" if field == "note" else None
        elif not isinstance(value, str):
            raise BadArgument(f"'{name}' precisa ser um texto.")
        elif field in ("start", "end"):
            value = m._iso(value)
        elif field == "yearly":
            if value not in REPEATS:
                raise BadArgument(f"'recorrencia' precisa ser uma destas: {', '.join(REPEATS)}.")
            value = REPEATS[value]
        elif field == "status":
            value = next((k for k, label in STATUS[what].items() if label.casefold() == value.strip().casefold()), None)
            if value is None:
                raise BadArgument(f"'situacao' precisa ser uma destas: {', '.join(STATUS[what].values())}.")
        elif field == "type_id":
            types = store.types()
            value = next((t["id"] for t in types if t["name"].casefold() == value.strip().casefold()), None)
            if value is None:
                raise BadArgument(f"'tipo' precisa ser um destes: {', '.join(t['name'] for t in types)}.")
        out[field] = value
    return out


def _new_dates(what: str, new: dict) -> None:
    if what == "event":
        if not new.get("start"):
            raise BadArgument("'inicio' é obrigatório, no formato AAAA-MM-DD.")
        new["end"] = new.get("end") or new["start"]


def _moved_dates(what: str, new: dict, old: dict) -> None:
    """Início e fim andam juntos, para a comparação e o desfazer valerem para o período inteiro."""
    if not {"start", "end"} & new.keys():
        return
    if what == "event":
        if None in (new.get("start", ""), new.get("end", "")):
            raise BadArgument("Uma data não pode ficar sem 'inicio' nem 'fim'.")
        if "end" not in new:  # só o início: a duração continua a mesma
            length = date.fromisoformat(old["end"]) - date.fromisoformat(old["start"])
            new["end"] = (date.fromisoformat(new["start"]) + length).isoformat()
    elif new.get("end", "") is None and not new.get("start"):
        new["start"] = None  # sem prazo
    start, end = new.get("start", old["start"]), new.get("end", old["end"])
    new["start"], new["end"] = start or end, end or start
    if (new["start"], new["end"]) == (old["start"], old["end"]):
        del new["start"], new["end"]


def _title(args: dict) -> str:
    title = args.get("titulo")
    if not isinstance(title, str) or not title.strip():
        raise BadArgument("'titulo' é obrigatório.")
    return title.strip()


# ---------------------------------------------------------------- gravação no Planner
def _read(store: Store, what: str, row_id: int) -> dict:
    return {"event": store.event, "item": store.item, "sub": store.subitem}[what](row_id)


def _category(store: Store, year: int, name: str) -> Optional[dict]:
    return next((p for p in store.plans(year) if p["name"].casefold() == name.casefold()), None)


def _apply(store: Store, action: str, target: Optional[int], changes: dict) -> dict:
    """Grava e devolve o necessário para desfazer. Os formatos e as regras são os das telas do Planner."""
    what, how = action.split(".")
    category = None
    if how == "edit":
        full = {**_read(store, what, target), **changes}
        if what == "event":
            store.save_event(m.EventIn(**full), target)
        elif what == "item":
            store.save_item(target, m.ItemPatch(**full))
        else:
            store.save_subitem(target, m.SubitemIn(**full))
        after = {k: v for k, v in _read(store, what, target).items() if k in changes}
        return {"row": target, "after": after, "category": None}
    if what == "event":
        row_id = store.save_event(m.EventIn(**changes))["id"]
    elif what == "sub":
        row_id = store.add_subitem(target, m.SubitemIn(**changes))["id"]
    else:
        body = m.ItemIn(**changes["item"])
        plan = _category(store, changes["year"], changes["category"])
        if plan is None:
            plan = store.add_plan(m.PlanIn(year=changes["year"], name=changes["category"]))
            category = plan["id"]
        row_id = store.add_item(plan["id"], body)["id"]
    return {"row": row_id, "after": _read(store, what, row_id), "category": category}


def _stale(store: Store, row: sqlite3.Row) -> Optional[str]:
    """'gone' se o item sumiu, 'changed' se o que a sugestão altera já não é o que o agente viu."""
    what, how = row["action"].split(".")
    if row["target"] is None:
        return None
    try:
        now = _read(store, "item" if row["action"] == "sub.new" else what, row["target"])
    except NotFound:
        return "gone"
    return "changed" if how == "edit" and any(now[k] != v for k, v in json.loads(row["before"]).items()) else None


# ---------------------------------------------------------------- o agente propõe
def propose(conn: sqlite3.Connection, agent: dict, action: str, args: dict, now: str) -> dict:
    """Confere o pedido inteiro (gravando de teste e voltando atrás) e o deixa esperando."""
    conn.execute("BEGIN IMMEDIATE")
    store = Store(conn, agent["owner"])
    try:
        target, changes, before, kind, title, rows = _prepare(store, action, args, int(now[:4]))
        conn.execute("SAVEPOINT trial")
        _apply(store, action, target, changes)
        conn.execute("ROLLBACK TO trial")
    except NotFound:
        raise BadArgument("Não encontrei esse 'id'. Consulte de novo e use o número que vier em 'id'.") from None
    except (ValueError, Conflict) as exc:
        raise BadArgument(explain(exc)) from None
    text = json.dumps(changes, ensure_ascii=False, sort_keys=True)
    same = conn.execute("SELECT id FROM agent_suggestions WHERE agent_id = ? AND status = 'pending' AND action = ? AND target IS ? AND changes = ?",
                        (agent["id"], action, target, text)).fetchone()
    if same is None:
        if conn.execute("SELECT COUNT(*) FROM agent_suggestions WHERE agent_id = ? AND status = 'pending'", (agent["id"],)).fetchone()[0] >= MAX_PENDING:
            raise BadArgument(f"Já há {MAX_PENDING} sugestões esperando. Peça para a pessoa decidir essas antes.")
        new_id = conn.execute(
            "INSERT INTO agent_suggestions (owner, agent_id, action, target, changes, before, kind, title, rows, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (agent["owner"], agent["id"], action, target, text, json.dumps(before), kind, title, json.dumps(rows, ensure_ascii=False), now)).lastrowid
    else:
        new_id = same["id"]  # o agente repetiu o pedido
    return {"sugestao": new_id, "situacao": DECIDED["pending"], "mensagem": WAITING}


def _prepare(store: Store, action: str, args: dict, this_year: int) -> tuple:
    what, how = action.split(".")
    if how == "edit":
        target = _number(args, "id")
        old = _read(store, what, target)
        new = _fields(store, what, args, ("id",))
        if "title" in new:
            new["title"] = _title(args)
        if "note" in new:
            new["note"] = new["note"].strip()
        if "checks" in new:  # só acrescenta: o agente não tira, não muda e não desmarca o que já está lá
            seen = {c["text"].casefold() for c in old["checks"]}
            new["checks"] = old["checks"] + [c for c in new["checks"] if c["text"].casefold() not in seen]
        if what == "event" and old["yearly"] and new.get("yearly", True):  # o agente vê o dia no ano consultado; a repetição guarda o da primeira vez
            back = int((new.get("start") or new.get("end") or old["start"])[:4]) - int(old["start" if new.get("start") else "end"][:4])
            new = {k: in_year(v, int(v[:4]) - back) if k in ("start", "end") and v else v for k, v in new.items()}
        _moved_dates(what, new, old)
        new = {k: v for k, v in new.items() if v != old[k]}
        if not new:
            raise BadArgument("Nada muda com esse pedido: informe ao menos um campo com valor diferente do atual.")
        if "start" in new or "end" in new:  # o período é um valor só
            new = {**new, "start": new.get("start", old["start"]), "end": new.get("end", old["end"])}
        kind = {"event": "Mudar data", "item": "Mudar plano", "sub": "Mudar subitem"}[what]
        return target, new, {k: old[k] for k in new}, kind, old["title"], _rows(store, what, new, old)

    title = _title(args)
    if action == "event.new":
        new = _fields(store, what, args)
        _new_dates(what, new)
        birthday = next((t["name"] for t in store.types() if t["id"] == new.get("type_id")), "").casefold().startswith("aniversário")
        if birthday:  # aniversário se repete e está certo, a não ser que o agente diga outra coisa
            new = {"yearly": True, "status": "ok", **new}
        body = m.EventIn(**new).model_dump(exclude_unset=True)
        return None, body, {}, "Nova data", title, _rows(store, what, body, None)
    if action == "sub.new":
        target = _number(args, "plano_id")
        parent = store.item(target)
        body = m.SubitemIn(**_fields(store, what, args, ("plano_id",))).model_dump(exclude={"position"})
        return target, body, {}, f"Novo subitem em {parent['title']}", title, _rows(store, what, body, None)

    year, name, subs = args.get("ano", this_year), args.get("categoria"), args.get("subitens") or []
    if type(year) is not int or not 2000 <= year <= 2100:
        raise BadArgument("'ano' precisa ser um número entre 2000 e 2100.")
    if not isinstance(name, str) or not name.strip():
        raise BadArgument("'categoria' é obrigatória. Use uma das que a consulta de planos devolve, ou um nome novo.")
    if not isinstance(subs, list) or not all(isinstance(s, dict) for s in subs):
        raise BadArgument("'subitens' precisa ser uma lista, cada um com 'titulo'.")
    found = _category(store, year, name.strip())
    name = found["name"] if found else name.strip()
    new = _fields(store, what, args, ("categoria", "ano", "subitens"))
    new["subitems"] = [{**_fields(store, "sub", s), "title": _title(s)} for s in subs]
    body = m.ItemIn(**new).model_dump(exclude={"position": True, "personal": True, "subitems": {"__all__": {"position"}}})
    kind = f"Novo plano em {name}" + ("" if found else ", categoria nova")
    return None, {"year": year, "category": name, "item": body}, {}, kind, title, _rows(store, what, body, None)


def recent(conn: sqlite3.Connection, agent: dict) -> dict:
    rows = conn.execute("SELECT * FROM agent_suggestions WHERE agent_id = ? ORDER BY id DESC LIMIT 50", (agent["id"],))
    return {"sugestoes": [{"sugestao": r["id"], "pedido": f"{r['kind']}: {r['title']}", "situacao": DECIDED[r["status"]]} for r in rows]}


# ---------------------------------------------------------------- a pessoa decide
def pending(conn: sqlite3.Connection, owner: str) -> list[dict]:
    store = Store(conn, owner, create=False)
    rows = conn.execute("SELECT s.*, a.name AS agent FROM agent_suggestions s JOIN agent_keys a ON a.id = s.agent_id "
                        "WHERE s.owner = ? AND s.status = 'pending' ORDER BY s.id", (owner,)).fetchall()
    return [{"id": r["id"], "agent": r["agent"], "kind": r["kind"], "title": r["title"], "rows": json.loads(r["rows"]),
             "stale": _stale(store, r), "created_at": r["created_at"]} for r in rows]


def history(conn: sqlite3.Connection, owner: str, agent_id: int) -> list[dict]:
    if conn.execute("SELECT 1 FROM agent_keys WHERE id = ? AND owner = ?", (agent_id, owner)).fetchone() is None:
        raise NotFound
    return [{k: r[k] for k in ("id", "kind", "title", "status", "created_at", "decided_at")} for r in conn.execute(
        "SELECT * FROM agent_suggestions WHERE agent_id = ? AND status <> 'pending' ORDER BY decided_at DESC, id DESC LIMIT 100", (agent_id,))]


def _take(conn: sqlite3.Connection, owner: str, row_id: int, status: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM agent_suggestions WHERE id = ? AND owner = ?", (row_id, owner)).fetchone()
    if row is None:
        raise NotFound
    if row["status"] != status:
        raise Conflict(f"Esta sugestão já está {DECIDED[row['status']]}.")
    return row


def _decide(conn: sqlite3.Connection, row_id: int, status: str, now: str, result: Any = None) -> None:
    conn.execute("UPDATE agent_suggestions SET status = ?, decided_at = ?, result = COALESCE(?, result) WHERE id = ?",
                 (status, now, json.dumps(result) if result else None, row_id))


def approve_all(conn: sqlite3.Connection, owner: str, ids: list[int], now: str) -> dict:
    """Aprova uma a uma: a que não puder ser gravada fica esperando, com o motivo, e não impede as outras."""
    conn.execute("BEGIN IMMEDIATE")
    approved, failed = [], []
    for row_id in dict.fromkeys(ids):
        conn.execute("SAVEPOINT one")
        try:
            _approve(conn, owner, row_id, now)
            approved.append(row_id)
        except (NotFound, Conflict, sqlite3.IntegrityError) as exc:
            conn.execute("ROLLBACK TO one")
            failed.append({"id": row_id, "message": str(exc) if isinstance(exc, Conflict) else GONE})
        conn.execute("RELEASE one")
    return {"approved": approved, "failed": failed}


def approve(conn: sqlite3.Connection, owner: str, row_id: int, now: str) -> None:
    conn.execute("BEGIN IMMEDIATE")
    _approve(conn, owner, row_id, now)


def _approve(conn: sqlite3.Connection, owner: str, row_id: int, now: str) -> None:
    row, store = _take(conn, owner, row_id, "pending"), Store(conn, owner)
    stale = _stale(store, row)
    if stale:
        raise Conflict(GONE if stale == "gone" else CHANGED)
    try:
        result = _apply(store, row["action"], row["target"], json.loads(row["changes"]))
    except NotFound:  # o tipo da data foi excluído
        raise Conflict(GONE) from None
    except ValueError as exc:
        raise Conflict(explain(exc)) from None
    _decide(conn, row_id, "approved", now, result)


def refuse(conn: sqlite3.Connection, owner: str, ids: list[int], now: str) -> None:
    conn.executemany("UPDATE agent_suggestions SET status = 'refused', decided_at = ? WHERE id = ? AND owner = ? AND status = 'pending'",
                     [(now, i, owner) for i in ids])


def undo(conn: sqlite3.Connection, owner: str, row_id: int, now: str) -> None:
    """Volta ao que era, se ninguém mexeu depois da aprovação."""
    conn.execute("BEGIN IMMEDIATE")
    row, store = _take(conn, owner, row_id, "approved"), Store(conn, owner)
    done, (what, how) = json.loads(row["result"]), row["action"].split(".")
    try:
        current = _read(store, what, done["row"])
        if any(current[k] != v for k, v in done["after"].items()):
            raise Conflict("O item mudou depois da aprovação. Ajuste direto no Planner.")
        if how == "edit":
            _apply(store, row["action"], done["row"], json.loads(row["before"]))
        else:
            store.delete(TABLES[what], done["row"])
            if done["category"] and not any(p["id"] == done["category"] and p["items"] for p in store.plans(json.loads(row["changes"])["year"])):
                store.delete("planner_plan_categories", done["category"])
    except NotFound:
        raise Conflict("O item não existe mais.") from None
    except ValueError as exc:
        raise Conflict(explain(exc)) from None
    _decide(conn, row_id, "undone", now)
