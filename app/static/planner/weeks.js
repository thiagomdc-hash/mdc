/* Semanas do ano no Cronograma dos planos (puro). */
import { daysBetween, plural, shortDate, toNumber, weekday, yearProgress } from "./calendar.js";

/** `start` = dia 1º de janeiro, `base` = primeiro dia da primeira semana (números de dia). */
export function weekGrid(year, weekStart) {
  const start = toNumber(`${year}-01-01`), offset = (weekday(`${year}-01-01`) - weekStart + 7) % 7, base = start - offset;
  const days = yearProgress(year, `${year}-01-01`).total;
  const index = (n) => Math.floor((n - base) / 7);
  return { start, days, base, count: Math.ceil((days + offset) / 7), index, of: (date) => index(toNumber(date)) };
}

/** Situação para o prazo: "done", "late" ou "open". */
export const itemState = (item, today) => (item.status === "done" ? "done" : item.end && item.end < today ? "late" : "open");
export function subState(item, sub, today) {
  if (sub.done) return "done";
  const end = sub.end || item.end;
  return end && end < today && item.status !== "done" ? "late" : "open";
}

/** Cor de cada semana entre `start` e `end`: "done", "late", "doing", "next" ou "" fora do prazo. */
export function spanColors(start, end, state, grid, today) {
  const from = grid.of(start), to = grid.of(end), now = grid.of(today);
  return Array.from({ length: grid.count }, (_, w) => (w < from || w > to ? "" : state !== "open" ? state : w > now ? "next" : "doing"));
}

/** Em item com subitens a cor vem deles; semana sem subitem usa a do item. */
export function weekColors(item, grid, today) {
  const state = itemState(item, today), own = spanColors(item.start, item.end, state, grid, today);
  const subs = item.subitems.filter((s) => s.start).map((s) => spanColors(s.start, s.end, subState(item, s, today), grid, today));
  if (state === "done" || !subs.length) return own;
  return own.map((color, w) => color && (["late", "doing", "next", "done"].find((c) => subs.some((s) => s[w] === c)) || color));
}

// ------------------------------------------------------------ prazos por extenso
export const lateText = (today, end) => plural(daysBetween(end, today), "dia", "dias");
export const remainingText = (kind, start, end, today, year) => {
  const left = daysBetween(today, end);
  return kind === "done" ? "Concluído" : kind === "late" ? `${lateText(today, end)} de atraso` : start > today ? `Começa ${shortDate(start, year)}` : left > 1 ? `Faltam ${left} dias` : left ? "Falta 1 dia" : "Termina hoje";
};
