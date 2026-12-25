import test from "node:test";
import assert from "node:assert/strict";
import { businessDays, daysInMonth, eventsOn, weekday, yearProgress } from "../../app/static/planner/calendar.js";

const natal = [{ date: "2026-12-25", name: "Natal", kind: "holiday" }, { date: "2026-12-29", name: "Ponto facultativo", kind: "optional" }];

test("dias do mês e dia da semana não dependem do fuso", () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2026, 2), 28);
  const before = process.env.TZ;
  for (const tz of ["America/Sao_Paulo", "UTC", "Pacific/Kiritimati"]) {
    process.env.TZ = tz;
    assert.equal(weekday("2027-01-01"), 5, tz);
  }
  process.env.TZ = before ?? "";
});

test("dias úteis descontam fim de semana e feriado, mas não facultativo", () => {
  assert.equal(businessDays("2026-12-25", "2026-12-31", natal), 4);
  assert.equal(businessDays("2026-12-26", "2026-12-25", natal), 0);
});

test("datas do dia vão da mais curta para a mais longa", () => {
  const long = { id: 1, start: "2026-12-20", end: "2026-12-31" }, short = { id: 2, start: "2026-12-24", end: "2026-12-24" };
  assert.deepEqual(eventsOn([long, short], "2026-12-24").map((e) => e.id), [2, 1]);
  assert.deepEqual(eventsOn([long, short], "2027-01-01"), []);
});

test("progresso do ano", () => {
  assert.deepEqual(yearProgress(2026, "2026-12-24"), { state: "current", total: 365, passed: 358, left: 7 });
  assert.deepEqual(yearProgress(2027, "2026-12-24"), { state: "future", total: 365, passed: 0, left: 365 });
  assert.deepEqual(yearProgress(2025, "2026-12-24"), { state: "past", total: 365, passed: 365, left: 0 });
  assert.equal(yearProgress(2028, "2028-12-31").left, 0);
});
