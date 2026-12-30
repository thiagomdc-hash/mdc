/* Compromissos do dia, criados aqui ou lidos do Outlook (puro, sem DOM): o que já passou, a de agora e a próxima. Usado pelo Ponto e pela tela Agenda. */
(function (root) {
  const pad = (n) => String(n).padStart(2, "0");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const next = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const minutes = (stamp) => +stamp.slice(11, 13) * 60 + +stamp.slice(14, 16);
  const clock = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  /** 80 → "1 h 20"; 30 → "30 min". */
  const span = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${pad(min % 60)}` : ""}`);
  const plural = (n) => `${n} ${n === 1 ? "compromisso" : "compromissos"}`;

  /** Reuniões de um dia, em minutos desde a meia-noite; a que vira a noite aparece nos dois dias, cortada.
      `now` = { date, min } do aparelho. */
  function day(list, date, now) {
    const timed = [], allDay = [], after = `${next(date)}T00:00`, begin = `${date}T00:00`;
    list.forEach((m, index) => {
      if (m.start >= after || (m.end <= begin && m.start < begin)) return;
      if (m.all_day) { allDay.push({ ...m, index }); return; }
      timed.push({ ...m, index, from: m.start < begin ? 0 : minutes(m.start), to: m.end >= after ? 1440 : minutes(m.end) });
    });
    timed.sort((a, b) => a.from - b.from || a.to - b.to);
    const isToday = date === now.date;
    let upcoming = null;
    for (const m of timed) {
      m.state = date < now.date || (isToday && Math.max(m.to, m.from + 1) <= now.min) ? "past" : isToday && m.from <= now.min ? "now" : "ahead";
      if (isToday && m.state === "ahead" && !upcoming) { upcoming = m; m.next = true; }
    }
    // tempo em reunião: duas ao mesmo tempo contam uma vez
    let total = 0, edge = 0;
    for (const m of timed) { total += Math.max(0, m.to - Math.max(edge, m.from)); edge = Math.max(edge, m.to); }
    return { date, isToday, now: now.min, timed, allDay, total, upcoming, current: timed.filter((m) => m.state === "now"), last: edge };
  }

  const count = (d, label = plural(d.timed.length)) => (d.timed.length ? `${label}${d.total ? `, ${span(d.total)}` : ""}` : "");
  const side = (d, m) => (m.state === "past" ? "" : m.state === "now" ? "agora" : m.next ? `em ${span(m.from - d.now)}` : m.to > m.from ? span(m.to - m.from) : "");
  /** `open`: o nome vira botão, que abre o compromisso (tela Agenda). */
  const rows = (d, open = false) => `<ul class="rn-l">${d.timed.map((m) => `<li class="${m.state === "past" ? "past" : m.next || m.state === "now" ? "nx1" : ""}"><time>${clock(m.from)}</time><i></i><span><b>${open ? `<button type="button" data-a="meeting" data-v="${m.index}">${esc(m.title)}</button>` : esc(m.title)}</b><small>${[m.to > m.from ? `até ${m.to === 1440 ? "meia-noite" : clock(m.to)}` : "", esc(m.place)].filter(Boolean).join(", ")}</small></span><em>${side(d, m)}</em></li>`).join("")}</ul>`;
  /** "Agenda de hoje às 09:12", quando a última leitura falhou. */
  const stale = (calendar, today) => {
    if (!calendar?.error) return "";
    const [date, time] = (calendar.synced_at || "T").split("T");
    return `${calendar.error} Mostrando a agenda de ${date === today ? "hoje" : date.split("-").reverse().join("/")}, ${time.slice(0, 5)}.`;
  };
  root.MEETINGS = { day, rows, count, span, clock, plural, stale };
})(globalThis);
