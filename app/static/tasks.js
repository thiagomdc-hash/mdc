/* Em que plano se trabalha e o tempo em projetos pessoais, com a mesma conta do servidor (app/worklog.py).
   `tasks` = [{ id, ts, kind: company | personal | personal_pause | personal_stop, item_id, title, color }]. */
"use strict";
globalThis.taskView = (payload, now = Date.now()) => {
  const ms = (ts) => new Date(ts).getTime(), NEXT = { start: "working", resume: "working", pause: "paused", stop: "closed" };
  const events = payload.events || [], tasks = payload.tasks || [], day = payload.work_date;
  const parts = events.map((e, i) => ({ state: NEXT[e.event_type], from: ms(e.ts), to: i + 1 < events.length ? ms(events[i + 1].ts) : Math.max(now, ms(e.ts)) }));
  const worked = parts.filter((p) => p.state === "working"), paused = parts.filter((p) => p.state === "paused");
  const mine = tasks.filter((t) => t.kind !== "company"), spans = [];
  mine.forEach((t, i) => {
    if (t.kind !== "personal") return;
    const from = ms(t.ts), close = mine[i + 1];
    if (worked.some((w) => w.from <= from && from < w.to)) return;
    const cut = Math.min(...worked.filter((w) => w.from > from).map((w) => w.from));
    const to = Math.min(close ? ms(close.ts) : Math.max(now, from), cut);
    if (to >= from) spans.push({ task: t, from, to, day: t.ts.slice(0, 10), end: close && close.kind !== "personal" && ms(close.ts) <= cut ? close : null });
  });
  const last = mine.at(-1), lastEvent = events.at(-1);
  // com a jornada em andamento, não há projeto pessoal contando
  const over = !last || last.kind === "personal_stop" || lastEvent && NEXT[lastEvent.event_type] === "working";
  const begun = over ? null : last.kind === "personal" ? last : mine.findLast((t) => t.kind === "personal");
  const sum = (list) => list.reduce((a, s) => a + (s.to - s.from) / 1000, 0);
  const ofDay = spans.filter((s) => s.day === (begun ? begun.ts.slice(0, 10) : day));
  const inPause = spans.reduce((a, s) => a + paused.reduce((b, p) => b + Math.max(0, Math.min(s.to, p.to) - Math.max(s.from, p.from)) / 1000, 0), 0);
  const planAt = (t) => tasks.findLast((x) => x.kind === "company" && ms(x.ts) <= t) || null, named = (t) => (t?.title ? t : null);

  // linha do tempo: marcações, projetos pessoais e trocas de plano no meio do trabalho
  const marks = events.map((e) => ({ at: ms(e.ts), event: e }));
  const low = events.length ? Math.min(ms(`${day}T00:00:00`), ms(events[0].ts)) : ms(`${day}T00:00:00`), high = Math.max(ms(`${day}T00:00:00`) + 86400000, lastEvent ? ms(lastEvent.ts) : 0);
  for (const t of tasks) {
    const at = ms(t.ts), same = events.some((e) => ms(e.ts) === at && e.event_type !== "pause");
    if (at < low || at >= high) continue;
    if (t.kind === "company" ? same || !worked.some((w) => w.from < at && at < w.to) : t.kind === "personal" ? !spans.some((s) => s.task === t) : same || !spans.some((s) => s.end === t)) continue;
    marks.push({ at, task: t });
  }
  marks.sort((a, b) => a.at - b.at || !!a.task - !!b.task);
  const entries = marks.map((m, i) => {
    const next = marks[i + 1], to = next ? next.at : Math.max(now, m.at), company = parts.findLast((p) => p.from <= m.at)?.state;
    const state = m.task?.kind === "personal" ? "personal" : company || "out", plan = state === "working" ? named(planAt(m.at)) : null;
    return { ...m, state, plan, seconds: (to - m.at) / 1000, live: !next };
  });
  return {
    company: named(planAt(now)), spans, entries,
    personal: begun ? { task: begun, paused: last.kind === "personal_pause", seconds: sum(ofDay) } : null,
    personalSeconds: sum(spans.filter((s) => s.day === day)), inPause,
  };
};
