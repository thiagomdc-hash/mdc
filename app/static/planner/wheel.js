/* Roda de um mês (puro): o que cada dia é e o desenho de cada marca. Centro em 0,0. */
import { between, daysInMonth, eventsOn, iso, isWeekend } from "./calendar.js";

/** Um registro por dia, na prioridade data > feriado > fim de semana > trabalho > comum. */
export function monthMarks(year, month, { events, holidays, workPeriods, today }) {
  const total = daysInMonth(year, month);
  const todayDay = today.slice(0, 7) === iso(year, month, 1).slice(0, 7) ? +today.slice(8) : -9;
  return Array.from({ length: total }, (_, i) => {
    const day = i + 1, date = iso(year, month, day);
    const event = eventsOn(events, date)[0] || null, holiday = holidays.find((h) => h.date === date) || null;
    const weekend = isWeekend(date), work = workPeriods.some((w) => between(date, w));
    const isToday = day === todayDay;
    const edge = event && (event.start === date || event.end === date);
    return {
      iso: date, day, event, holiday, weekend, work, today: isToday,
      kind: event ? "event" : holiday ? "holiday" : weekend ? "weekend" : work ? "work" : "plain",
      key: isToday || (Math.abs(day - todayDay) !== 1 && !!(day === 1 || (day % 5 === 0 && day < 31) || edge)),
    };
  });
}

/** Ponto a `radius` do centro; `turn` vai de 0 a 1, no sentido do relógio, a partir do alto. */
export function point(radius, turn) {
  const a = (turn - 0.25) * 2 * Math.PI;
  return [radius * Math.cos(a), radius * Math.sin(a)].map((v) => v.toFixed(2));
}
const at = (radius, turn) => point(radius, turn).join(" ");

/** Barra reta alinhada ao raio, com largura constante (2 × `half`). */
export function rod(inner, outer, turn, half) {
  const a = (turn - 0.25) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
  const p = (d, e) => `${(d * c - e * s).toFixed(2)} ${(d * s + e * c).toFixed(2)}`;
  return `M${p(inner, -half)}L${p(outer, -half)}L${p(outer, half)}L${p(inner, half)}Z`;
}

/** Faixa do anel entre duas posições. */
export function ring(inner, outer, from, to) {
  const big = to - from > 0.5 ? 1 : 0;
  return `M${at(outer, from)}A${outer} ${outer} 0 ${big} 1 ${at(outer, to)}L${at(inner, to)}A${inner} ${inner} 0 ${big} 0 ${at(inner, from)}Z`;
}

const dot = (turn, radius, r) => {
  const [x, y] = point(radius, turn).map(Number);
  return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
};

/** Desenho da marca do dia de índice `index` num mês de `total` dias. */
export function markPath(mark, index, total) {
  const t = (index + 0.5) / total;
  if (mark.kind === "event") return rod(74, 94, t, 4.6) + (mark.weekend ? dot(t, 84, 1.9) : "");
  if (mark.kind === "holiday") return rod(74, 94, t, 2.6);
  if (mark.kind === "weekend") return dot(t, 84, 4.1);
  return mark.kind === "work" ? rod(76, 92, t, 1.5) : rod(79, 89, t, 1);
}

/** Haste do pino de hoje. */
export const pinPath = (index, total) => rod(74, 104, (index + 0.5) / total, 5.4);
