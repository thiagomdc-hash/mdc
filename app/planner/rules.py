"""Feriados nacionais e dias úteis. Módulo puro: não acessa banco nem relógio."""
from __future__ import annotations

from collections.abc import Collection
from datetime import date, timedelta

FIXED = (
    (1, 1, "Confraternização Universal"),
    (4, 21, "Tiradentes"),
    (5, 1, "Dia do Trabalho"),
    (9, 7, "Independência"),
    (10, 12, "Nossa Senhora Aparecida"),
    (11, 2, "Finados"),
    (11, 15, "Proclamação da República"),
    (11, 20, "Consciência Negra"),
    (12, 25, "Natal"),
)
# dias em relação à Páscoa
MOVABLE = (
    (-48, "Carnaval", True),
    (-47, "Carnaval", True),
    (-46, "Quarta-feira de Cinzas", True),
    (-2, "Sexta-feira Santa", False),
    (60, "Corpus Christi", True),
)


def easter(year: int) -> date:
    """Domingo de Páscoa (algoritmo gregoriano anônimo)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    m = (32 + 2 * e + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * m) // 451
    month, day = divmod(h + m - 7 * n + 114, 31)
    return date(year, month, day + 1)


def holidays_br(year: int) -> list[dict]:
    """Feriados nacionais do ano, em ordem de data; `optional` = ponto facultativo."""
    base = easter(year)
    days = [(date(year, m, d), name, False) for m, d, name in FIXED]
    days += [(base + timedelta(days=n), name, optional) for n, name, optional in MOVABLE]
    return [{"date": d.isoformat(), "name": name, "optional": optional} for d, name, optional in sorted(days)]


def business_days(start: date, end: date, local: Collection[str] = frozenset()) -> int:
    """Segundas a sextas que não são feriado, com as duas pontas incluídas.

    Facultativo conta como dia útil, a não ser que esteja em `local`.
    """
    off = set(local)
    for year in range(start.year, end.year + 1):
        off.update(h["date"] for h in holidays_br(year) if not h["optional"])
    days = (start + timedelta(days=n) for n in range((end - start).days + 1))
    return sum(d.weekday() < 5 and d.isoformat() not in off for d in days)
