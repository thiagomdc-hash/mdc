from datetime import date

from app.planner.rules import business_days, holidays_br


def test_holidays_2027():
    h = {x["date"]: x for x in holidays_br(2027)}
    assert h["2027-03-26"]["name"] == "Sexta-feira Santa"
    assert all(h[d]["optional"] for d in ("2027-02-08", "2027-02-09", "2027-02-10", "2027-05-27"))
    assert not h["2027-11-20"]["optional"]
    assert list(h) == sorted(h) and len(h) == 14


def test_business_days():
    assert business_days(date(2026, 12, 1), date(2026, 12, 31)) == 22
    assert business_days(date(2026, 6, 29), date(2026, 12, 3)) == 110
    assert business_days(date(2026, 6, 29), date(2026, 12, 3), {"2026-10-28"}) == 109
    assert business_days(date(2027, 2, 8), date(2027, 2, 10)) == 3  # facultativo conta
    assert business_days(date(2026, 12, 31), date(2027, 1, 4)) == 2  # cruza o ano
