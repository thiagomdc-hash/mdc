/* Cronograma do mês ampliado (puro): linhas em ordem de início, com os intervalos livres e hoje. */
import { daysInMonth, iso, isWeekend } from "./calendar.js";
import { rulerRows } from "./ruler.js";

const monthRows = (events, holidays, year, month) => {
  const rows = rulerRows(events, year, month).map(({ event, from, to }) => ({ kind: "event", from, to, event, holiday: null }));
  const prefix = iso(year, month, 1).slice(0, 7);
  for (const h of holidays.filter((x) => x.date.startsWith(prefix))) {
    const day = +h.date.slice(8), same = rows.find((r) => r.kind === "event" && r.from === day && r.to === day);
    if (same) same.holiday = h.name;
    else rows.push({ kind: "holiday", from: day, to: day, name: h.name, date: h.date, optional: h.kind === "optional" });
  }
  return rows.sort((a, b) => a.from - b.from || b.to - a.to);
};

/** 0 = o mês ainda não começou; total + 1 = já acabou. */
const todayIn = (year, month, today) => {
  const total = daysInMonth(year, month);
  return today < iso(year, month, 1) ? 0 : today > iso(year, month, total) ? total + 1 : +today.slice(8);
};

export function timelineRows(events, holidays, year, month, today) {
  const total = daysInMonth(year, month), now = todayIn(year, month, today), out = [];
  let end = 0, pending = now >= 1 && now <= total;
  const markToday = () => { if (pending) { out.push({ kind: "today", day: now }); pending = false; } };
  const free = (from, to) => { if (from <= to) out.push({ kind: "free", from, to, days: to - from + 1 }); };
  const gap = (from, to) => {
    if (from > to) return;
    if (pending && now >= from && now <= to) { free(from, now - 1); markToday(); free(now + 1, to); } else free(from, to);
  };
  for (const row of monthRows(events, holidays, year, month)) {
    if (now <= end && now < row.from) markToday();
    gap(end + 1, row.from - 1);
    if (now < row.from) markToday();
    out.push(row);
    end = Math.max(end, row.to);
  }
  if (now <= end) markToday();
  gap(end + 1, total);
  return out;
}

/** Colunas da grade: facultativo não ganha fundo de feriado. */
export function dayColumns(events, holidays, year, month, today) {
  const rows = monthRows(events, holidays, year, month);
  const off = new Set(holidays.filter((h) => h.kind === "holiday").map((h) => h.date));
  return Array.from({ length: daysInMonth(year, month) }, (_, i) => {
    const day = i + 1, date = iso(year, month, day);
    return { day, kind: off.has(date) ? "holiday" : isWeekend(date) ? "weekend" : "work",
      marked: rows.some((r) => day >= r.from && day <= r.to), today: date === today };
  });
}
