/* Linha do dia: da entrada até a saída prevista, em porcentagens de 0 a 100.
   `payload` = { events, target_minutes }. `left` = minutos que faltam, para cima. */
"use strict";
globalThis.dayLine = (payload, now = new Date()) => {
  const events = payload.events || [], ms = (ts) => new Date(ts).getTime(), target = payload.target_minutes * 60000;
  if (!events.length) return { state: "empty", start: null, end: null, now: 0, left: 0, pauses: [], hours: [] };
  const last = events[events.length - 1], start = ms(events[0].ts), closed = last.event_type === "stop";
  // relógio do aparelho atrasado: agora nunca vem antes da última marcação
  const current = closed ? ms(last.ts) : Math.max(now.getTime(), ms(last.ts));
  let worked = 0;
  const gaps = [];
  events.forEach((e, i) => {
    const from = ms(e.ts), to = i + 1 < events.length ? ms(events[i + 1].ts) : current;
    if (e.event_type === "start" || e.event_type === "resume") worked += Math.max(0, to - from);
    else if (to > from) gaps.push({ from, to, away: e.event_type === "stop" });
  });
  const missing = closed || !target ? 0 : Math.max(0, target - worked);
  const end = current + missing, span = Math.max(1, end - start);
  const at = (t) => Math.min(100, Math.max(0, ((t - start) / span) * 100));
  const hours = [], tick = new Date(start);
  tick.setMinutes(0, 0, 0);
  for (let t = tick.getTime() + 3600000; t < end; t += 3600000) if (t > start) hours.push({ at: at(t), past: t < current });
  return {
    state: closed ? "closed" : !target ? "free" : !missing ? "done" : last.event_type === "pause" ? "paused" : "working",
    start, end, now: missing ? at(current) : 100, left: Math.ceil(missing / 60000),
    pauses: gaps.map((g) => ({ from: at(g.from), to: at(g.to), away: g.away })), hours,
  };
};
