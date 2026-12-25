/* Datas do Planner (puro): tudo em "AAAA-MM-DD", contado em dias UTC, sem fuso. */
export const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
export const INITIALS = "DSTQQSS";

export const pad = (n) => String(n).padStart(2, "0");
export const iso = (year, month, day) => `${year}-${pad(month)}-${pad(day)}`;
export const parts = (date) => date.split("-").map(Number);
export const toNumber = (date) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d) / 864e5; };
export const fromNumber = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
export const addDays = (date, n) => fromNumber(toNumber(date) + n);
/** Dias de `from` até `to`; negativo se `to` vier antes. */
export const daysBetween = (from, to) => toNumber(to) - toNumber(from);
export const weekday = (date) => (toNumber(date) + 4) % 7;
export const isWeekend = (date) => weekday(date) % 6 === 0;
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const monthOf = (date) => date.slice(0, 7);
export const capitalize = (s) => s[0].toUpperCase() + s.slice(1);
export const monthName = (month) => capitalize(MONTHS[month - 1]);
export const between = (date, x) => date >= x.start && date <= x.end;

/** "24/12", ou "24/12/2027" fora do ano mostrado. */
export const dayMonth = (date, year) => `${date.slice(8)}/${date.slice(5, 7)}${year && +date.slice(0, 4) !== year ? `/${date.slice(0, 4)}` : ""}`;
export const period = (x) => (x.end > x.start ? `${dayMonth(x.start)} a ${dayMonth(x.end)}` : dayMonth(x.start));
/** "24 dez", ou "31 mar 2027" fora do ano mostrado. */
export const shortDate = (date, year) => `${+date.slice(8)} ${MONTHS[+date.slice(5, 7) - 1].slice(0, 3)}${+date.slice(0, 4) === year ? "" : ` ${date.slice(0, 4)}`}`;
export const shortPeriod = (x, year) => (x.start === x.end ? shortDate(x.start, year) : `${shortDate(x.start, year)} a ${shortDate(x.end, year)}`);
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Segunda a sexta que não é feriado; facultativo conta como útil. */
export function businessDays(start, end, holidays) {
  const off = new Set(holidays.filter((h) => h.kind === "holiday").map((h) => h.date));
  let total = 0;
  for (let n = toNumber(start), last = toNumber(end); n <= last; n++) {
    const date = fromNumber(n);
    if (!isWeekend(date) && !off.has(date)) total++;
  }
  return total;
}

/** Datas que caem no dia, da mais curta para a mais longa. */
export const eventsOn = (events, date) => events.filter((e) => between(date, e))
  .sort((a, b) => daysBetween(a.start, a.end) - daysBetween(b.start, b.end));

/** O mesmo dia e mês em outro ano; 29 de fevereiro vira 28 quando o ano não é bissexto. */
export const inYear = (date, year) => (date.slice(5) === "02-29" && daysInMonth(year, 2) < 29 ? `${year}-02-28` : `${year}${date.slice(4)}`);
/** Com o ano começando em outro mês, uma data anual pode vir duas vezes, com o mesmo id: vale a do mês aberto. */
export const eventOf = (events, id, month = "") => {
  const same = events.filter((e) => e.id === +id);
  return same.find((e) => e.start.slice(0, 7) <= month && e.end.slice(0, 7) >= month) || same[0];
};
export const eventsInMonth = (events, year, month) =>
  events.filter((e) => e.start <= iso(year, month, daysInMonth(year, month)) && e.end >= iso(year, month, 1));

/** Hoje conta como dia passado; faltam os dias de amanhã até 31/12. */
export function yearProgress(year, today) {
  const first = toNumber(`${year}-01-01`), total = toNumber(`${year + 1}-01-01`) - first;
  const passed = Math.max(0, Math.min(total, toNumber(today) - first + 1));
  const now = +today.slice(0, 4);
  return { state: now === year ? "current" : now < year ? "future" : "past", total, passed, left: total - passed };
}
