"""Em que plano do Planner a pessoa está trabalhando, e o tempo em projetos pessoais.

Fica numa tabela própria, ao lado das marcações da empresa: nada daqui entra na jornada, no saldo nem no espelho.
Cada linha vale do seu horário em diante:
  company         o plano da empresa passa a ser este (sem item: "Sem plano"); as horas trabalhadas vão para ele
  personal        começa a contar o tempo de um projeto pessoal
  personal_pause  pausa o projeto pessoal
  personal_stop   encerra o projeto pessoal; iniciar ou retomar a jornada também encerra
O tempo pessoal nunca soma junto com o da empresa: enquanto a jornada está em andamento, ele não conta.
"""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta
from typing import Callable, Iterable, Optional

SCHEMA = """
CREATE TABLE IF NOT EXISTS time_tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner       TEXT    NOT NULL,
    ts          TEXT    NOT NULL,                     -- YYYY-MM-DDTHH:MM:SS (hora local)
    kind        TEXT    NOT NULL CHECK (kind IN ('company', 'personal', 'personal_pause', 'personal_stop')),
    item_id     INTEGER,                              -- planner_plan_items.id; o item pode ser excluído depois
    title       TEXT,                                 -- nome, categoria e cor de quando foi escolhido
    category    TEXT,
    color       TEXT,
    created_at  TEXT    NOT NULL,
    client_id   TEXT    UNIQUE                        -- id gerado no aparelho
);
CREATE INDEX IF NOT EXISTS idx_tasks_owner_ts ON time_tasks(owner, ts);
"""
PERSONAL = ("personal", "personal_pause", "personal_stop")
NEXT = {"start": "working", "resume": "working", "pause": "paused", "stop": "closed"}
Span = tuple[datetime, datetime]
Check = Callable[[list[dict]], bool]  # jornada esquecida aberta: main.is_forgotten


def init(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)


def _ts(text: str) -> datetime:
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%S")


def _text(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%S")


# ---------------------------------------------------------------- planos
def _items(conn: sqlite3.Connection, owner: str) -> list[dict]:
    return [dict(r) for r in conn.execute(
        "SELECT i.id, i.title, i.status, i.start_date, i.end_date, c.name AS category, c.color, i.personal, c.year"
        " FROM planner_plan_items i JOIN planner_plan_categories c ON c.id = i.category_id"
        " WHERE i.owner = ? ORDER BY c.year, c.position, c.id, i.position, i.id", (owner,))]


def item(conn: sqlite3.Connection, owner: str, item_id: Optional[int]) -> Optional[dict]:
    return next((i for i in _items(conn, owner) if i["id"] == item_id), None) if item_id is not None else None


def options(conn: sqlite3.Connection, owner: str, today: date) -> list[dict]:
    """Os planos que dá para escolher: os deste ano e os que passam por hoje, menos os feitos e os parados."""
    day = today.isoformat()
    return [{"id": i["id"], "title": i["title"], "category": i["category"], "color": i["color"], "personal": bool(i["personal"])}
            for i in _items(conn, owner) if i["status"] not in ("done", "stopped")
            and (i["year"] == today.year or (i["start_date"] and i["start_date"] <= day <= i["end_date"]))]


# ---------------------------------------------------------------- leitura
def rows(conn: sqlite3.Connection, owner: str, low: str = "", high: str = "9999") -> list[dict]:
    """As linhas de `low` a `high`, mais as vizinhas que ainda valem dentro do intervalo, com o nome de hoje do plano."""
    marks = ",".join("?" * len(PERSONAL))
    ids: set[int] = {r["id"] for r in conn.execute("SELECT id FROM time_tasks WHERE owner = ? AND ts >= ? AND ts < ?", (owner, low, high))}
    for sql, args in (("kind = 'company' AND ts < ? ORDER BY ts DESC, id DESC", (low,)),
                      (f"kind IN ({marks}) AND ts < ? ORDER BY ts DESC, id DESC", (*PERSONAL, low)),
                      (f"kind IN ({marks}) AND ts >= ? ORDER BY ts, id", (*PERSONAL, high))):
        found = conn.execute(f"SELECT id FROM time_tasks WHERE owner = ? AND {sql} LIMIT 1", (owner, *args)).fetchone()
        if found:
            ids.add(found["id"])
    if not ids:
        return []
    items = _items(conn, owner)
    by_id = {i["id"]: i for i in items}
    by_name = {(i["category"], i["title"]): i for i in items}  # excluído e desfeito: volta com outro id
    out = []
    for r in conn.execute("SELECT * FROM time_tasks WHERE owner = ? ORDER BY ts, id", (owner,)):
        if r["id"] not in ids:
            continue
        live = by_id.get(r["item_id"]) or (by_name.get((r["category"], r["title"])) if r["item_id"] is not None else None) or {}
        out.append({"id": r["id"], "ts": r["ts"], "kind": r["kind"], "client_id": r["client_id"],
                    "item_id": live.get("id", r["item_id"]), "title": live.get("title", r["title"]),
                    "category": live.get("category", r["category"]), "color": live.get("color", r["color"])})
    return out


def around(conn: sqlite3.Connection, owner: str, work_date: str) -> list[dict]:
    """O que a tela de um dia precisa, com folga para jornadas que viram a meia-noite."""
    day = date.fromisoformat(work_date)
    return rows(conn, owner, (day - timedelta(days=1)).isoformat(), (day + timedelta(days=2)).isoformat())


# ---------------------------------------------------------------- contas
def intervals(events: Iterable[dict], now: datetime) -> list[tuple[str, datetime, datetime]]:
    """Trechos da jornada: (estado, de, até). O trecho aberto vai até `now`."""
    out, state, last = [], None, None
    for e in events:
        at = _ts(e["ts"])
        if state in ("working", "paused") and at > last:
            out.append((state, last, at))
        state, last = NEXT[e["event_type"]], at
    if state in ("working", "paused") and now > last:
        out.append((state, last, now))
    return out


def personal_spans(tasks: list[dict], worked: list[Span], now: datetime) -> list[tuple[dict, datetime, datetime]]:
    """Trechos de projeto pessoal, sem o que cair em cima da jornada em andamento."""
    mine = [t for t in tasks if t["kind"] in PERSONAL]
    out = []
    for n, t in enumerate(mine):
        if t["kind"] != "personal":
            continue
        start, end = _ts(t["ts"]), _ts(mine[n + 1]["ts"]) if n + 1 < len(mine) else now
        if any(a <= start < b for a, b in worked):
            continue
        end = min([end, *(a for a, _ in worked if a > start)])
        if end > start:
            out.append((t, start, end))
    return out


def overlap(spans: Iterable[Span], others: Iterable[Span]) -> float:
    others = list(others)
    return sum(max(0.0, (min(b, d) - max(a, c)).total_seconds()) for a, b in spans for c, d in others)


def split_company(tasks: list[dict], worked: list[Span]) -> list[tuple[Optional[dict], float]]:
    """As horas da empresa por plano: cada trecho trabalhado vai para o plano que valia nele."""
    picks = [t for t in tasks if t["kind"] == "company"]
    edges = [datetime.min, *(_ts(t["ts"]) for t in picks), datetime.max]
    out = []
    for n, pick in enumerate([None, *picks]):
        seconds = overlap(worked, [(edges[n], edges[n + 1])])
        if seconds:
            out.append((pick if pick and pick["title"] is not None else None, seconds))
    return out


def summary(conn: sqlite3.Connection, owner: str, start: str, end: str, now: datetime, included: Optional[set[str]] = None,
            forgotten: Check = lambda _: False) -> dict:
    """Horas por plano dos dias de `start` a `end`: { plans: [...], days: { dia: [pessoal, pessoal dentro da pausa] } }.
    A jornada esquecida não dá horas a plano nenhum até a pessoa informar o fim."""
    events: dict[int, list[dict]] = {}
    days: dict[int, str] = {}
    before = (date.fromisoformat(start) - timedelta(days=1)).isoformat()  # jornada da véspera que virou a noite
    for r in conn.execute(
            "SELECT s.id, s.work_date, e.event_type, e.ts FROM daily_sessions s JOIN time_events e ON e.session_id = s.id"
            " WHERE s.owner = ? AND s.work_date BETWEEN ? AND ? ORDER BY e.ts, e.id", (owner, before, end)):
        events.setdefault(r["id"], []).append(dict(r))
        days[r["id"]] = r["work_date"]
    tasks = rows(conn, owner, before)
    missing = {k for k, v in events.items() if forgotten(v)}
    parts = {k: intervals(v, _ts(v[-1]["ts"]) if k in missing else now) for k, v in events.items()}
    totals: dict[tuple, dict] = {}

    def add(pick: Optional[dict], personal: bool, seconds: float) -> None:
        key = (personal, pick and (pick["item_id"], pick["title"]))
        row = totals.setdefault(key, {"item_id": pick and pick["item_id"], "title": pick and pick["title"], "category": pick and pick["category"],
                                      "color": pick and pick["color"], "personal": personal, "seconds": 0})
        row["seconds"] += seconds

    for k, spans in parts.items():
        if days[k] >= start and k not in missing and (included is None or days[k] in included):
            for pick, seconds in split_company(tasks, [(a, b) for state, a, b in spans if state == "working"]):
                add(pick, False, seconds)
    worked = sorted((a, b) for spans in parts.values() for state, a, b in spans if state == "working")
    paused = [(a, b) for spans in parts.values() for state, a, b in spans if state == "paused"]
    per_day: dict[str, list[float]] = {}
    for t, a, b in personal_spans(tasks, worked, now):
        day = a.date().isoformat()
        if start <= day <= end and (included is None or day in included):
            add(t, True, (b - a).total_seconds())
            sums = per_day.setdefault(day, [0, 0])
            sums[0] += (b - a).total_seconds()
            sums[1] += overlap([(a, b)], paused)
    plans = sorted(totals.values(), key=lambda p: (p["personal"], p["title"] is None, -p["seconds"]))
    if all(p["title"] is None for p in plans):  # ninguém escolheu plano: não há o que separar
        plans = []
    return {"plans": [{**p, "seconds": int(p["seconds"])} for p in plans],
            "days": {k: [int(a), int(b)] for k, (a, b) in per_day.items()}}


def item_totals(conn: sqlite3.Connection, owner: str, now: datetime, forgotten: Check = lambda _: False) -> dict[str, list[int]]:
    """Por item, [segundos da empresa, segundos pessoais], desde o começo."""
    first = conn.execute("SELECT MIN(ts) AS ts FROM time_tasks WHERE owner = ?", (owner,)).fetchone()["ts"]
    if not first:
        return {}
    out: dict[str, list[int]] = {}
    start = (date.fromisoformat(first[:10]) - timedelta(days=1)).isoformat()  # jornada que já vinha da véspera
    for p in summary(conn, owner, start, "9999-12-31", now, forgotten=forgotten)["plans"]:
        if p["item_id"] is not None:
            out.setdefault(str(p["item_id"]), [0, 0])[p["personal"]] += p["seconds"]
    return out


# ---------------------------------------------------------------- gravação
def running(conn: sqlite3.Connection, owner: str, ts: str) -> Optional[dict]:
    """O projeto pessoal que está contando (ou em pausa) no horário `ts`."""
    row = conn.execute("SELECT * FROM time_tasks WHERE owner = ? AND kind <> 'company' AND ts <= ? ORDER BY ts DESC, id DESC LIMIT 1",
                       (owner, ts)).fetchone()
    return dict(row) if row and row["kind"] != "personal_stop" else None


def add(conn: sqlite3.Connection, owner: str, ts: str, kind: str, item_id: Optional[int], now: datetime,
        client_id: Optional[str] = None) -> int:
    pick = item(conn, owner, item_id) if kind in ("company", "personal") else None
    title = pick["title"] if pick else "Projeto pessoal" if kind == "personal" else None  # excluído antes do envio: o tempo não se perde
    return conn.execute("INSERT INTO time_tasks (owner, ts, kind, item_id, title, category, color, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (owner, ts, kind, pick and pick["id"], title, pick and pick["category"], pick and pick["color"], _text(now), client_id)).lastrowid


def release(conn: sqlite3.Connection, owner: str, item_id: int, now: datetime) -> None:
    """O item virou pessoal: se era o plano da empresa neste momento, as próximas horas ficam sem plano. As já feitas não mudam."""
    last = conn.execute("SELECT item_id FROM time_tasks WHERE owner = ? AND kind = 'company' AND ts <= ? ORDER BY ts DESC, id DESC LIMIT 1",
                        (owner, _text(now))).fetchone()
    if last and last["item_id"] == item_id:
        add(conn, owner, _text(now), "company", None, now)


def close_personal(conn: sqlite3.Connection, owner: str, ts: str, now: datetime) -> None:
    """A jornada começou ou voltou: o projeto pessoal termina aqui."""
    if running(conn, owner, ts):
        add(conn, owner, ts, "personal_stop", None, now)


def _next(conn: sqlite3.Connection, owner: str, row: sqlite3.Row) -> Optional[sqlite3.Row]:
    return conn.execute("SELECT * FROM time_tasks WHERE owner = ? AND kind <> 'company' AND (ts > ? OR (ts = ? AND id > ?)) ORDER BY ts, id LIMIT 1",
                        (owner, row["ts"], row["ts"], row["id"])).fetchone()


def end_row(conn: sqlite3.Connection, owner: str, row: sqlite3.Row) -> Optional[sqlite3.Row]:
    """A pausa ou o fim que fecha uma linha 'personal'."""
    nxt = _next(conn, owner, row)
    return nxt if nxt and nxt["kind"] != "personal" else None


def next_ts(conn: sqlite3.Connection, owner: str, row: sqlite3.Row) -> Optional[str]:
    """Até quando vai uma linha 'personal': a pausa, o fim ou o começo de outro projeto. Nada, se ainda está em andamento."""
    nxt = _next(conn, owner, row)
    return nxt["ts"] if nxt else None


def clash(conn: sqlite3.Connection, owner: str, start: str, end: Optional[str], now: datetime, skip: tuple = ()) -> Optional[tuple[str, str, Optional[str]]]:
    """O projeto pessoal que o trecho de `start` a `end` cortaria: (nome, de, até). Encostar pode, e a pausa de um projeto
    pode receber outro. Sem `end`, o trecho fica aberto e encerra o que estiver em andamento. `skip`: linhas do próprio registro."""
    mine = [r for r in conn.execute("SELECT id, ts, kind, title FROM time_tasks WHERE owner = ? AND kind <> 'company' ORDER BY ts, id", (owner,))
            if r["id"] not in skip]
    high, last = end or max(start, _text(now)), None
    for n, r in enumerate(mine):
        after = mine[n + 1]["ts"] if n + 1 < len(mine) else None
        if r["kind"] == "personal":
            last = (r["title"], r["ts"], after)
            if after is None and end is None and r["ts"] <= start:
                continue  # em andamento: termina onde o novo começa
            if r["ts"] < high and start < (after or _text(now)) and (after is None or after > r["ts"]):
                return last
        elif start < r["ts"] < high:  # a pausa ou o fim de outro encerraria este
            return (last[0], last[1], r["ts"]) if last else ("outro projeto", r["ts"], r["ts"])
    return None


def settle(conn: sqlite3.Connection, owner: str, task_id: int, end: Optional[str]) -> None:
    """Registros que encostam têm o mesmo horário, e aí vale a ordem do id: o fim do anterior antes, o começo do próximo depois."""
    start = conn.execute("SELECT ts FROM time_tasks WHERE id = ?", (task_id,)).fetchone()["ts"]
    if conn.execute("SELECT 1 FROM time_tasks WHERE owner = ? AND kind IN ('personal_pause', 'personal_stop') AND ts = ? AND id > ?",
                    (owner, start, task_id)).fetchone():
        conn.execute("UPDATE time_tasks SET id = (SELECT MAX(id) + 1 FROM time_tasks) WHERE id = ?", (task_id,))
    # o próximo começa na hora em que este acaba: o começo dele já é o fim deste
    if end and conn.execute("SELECT 1 FROM time_tasks WHERE owner = ? AND kind = 'personal' AND ts = ?", (owner, end)).fetchone():
        conn.execute("DELETE FROM time_tasks WHERE owner = ? AND kind IN ('personal_pause', 'personal_stop') AND ts = ?", (owner, end))


def clear_day(conn: sqlite3.Connection, owner: str, low: str, high: str, now: datetime) -> None:
    """Apaga os registros de `low` até `high`, sem mudar as horas dos outros dias. O projeto pessoal sai inteiro ou fica
    inteiro, conforme onde começou, e o plano que valia no fim continua valendo dali em diante."""
    plan = "SELECT * FROM time_tasks WHERE owner = ? AND kind = 'company' AND ts < ? ORDER BY ts DESC, id DESC LIMIT 1"
    was, last = conn.execute(plan, (owner, low)).fetchone(), conn.execute(plan, (owner, high)).fetchone()
    gone, inside = [], False
    for r in conn.execute("SELECT id, ts, kind FROM time_tasks WHERE owner = ? ORDER BY ts, id", (owner,)).fetchall():
        if r["kind"] == "personal":
            inside = low <= r["ts"] < high
        if inside if r["kind"] != "company" else low <= r["ts"] < high:
            gone.append((r["id"],))
    after = conn.execute("SELECT 1 FROM time_tasks WHERE owner = ? AND kind = 'company' AND ts = ?", (owner, high)).fetchone()
    if last and (last["id"],) in gone and high <= _text(now) and not after and last["item_id"] != (was and was["item_id"]):
        gone.remove((last["id"],))
        conn.execute("UPDATE time_tasks SET ts = ? WHERE id = ?", (high, last["id"]))
    conn.executemany("DELETE FROM time_tasks WHERE id = ?", gone)
