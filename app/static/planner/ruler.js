/* Régua do mês (puro): onde fica cada data. */
import { daysInMonth, eventsInMonth, iso } from "./calendar.js";

/** Uma linha por data, em ordem de início. Barra com 5 dias ou mais no mês; nas menores, o nome
    fica ao lado, à esquerda se a data começar nos últimos 6 dias ou se o texto não couber à direita numa janela de 800 px (dia de 25 px). */
export function rulerRows(events, year, month) {
  const total = daysInMonth(year, month), first = iso(year, month, 1), last = iso(year, month, total);
  return eventsInMonth(events, year, month).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.id - b.id)).map((event) => {
    const from = event.start < first ? 1 : +event.start.slice(8), to = event.end > last ? total : +event.end.slice(8);
    const tight = from > total / 2 && (event.title || "").length * 7 + 100 > (total - to) * 25;
    return { event, from, to, style: to - from >= 4 ? "bar" : from > total - 6 || tight ? "tag-left" : "tag" };
  });
}
