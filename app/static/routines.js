/* Rotinas da semana, usadas pelo Ponto e pela tela Agenda: o que foi feito, onde o próximo treino cabe e a lista com anéis.
   Marcar funciona sem internet: o último estado de cada rotina e dia fica no aparelho até o servidor receber. */
(function (root) {
  const QUEUE = "ponto-rotinas", KEEP = 21 * 864e5;
  const DAYS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
  const pad = (n) => String(n).padStart(2, "0");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const clock = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  const minutes = (time) => +time.slice(0, 2) * 60 + +time.slice(3, 5);
  const add = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const weekday = (date) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = segunda
  const mondayOf = (date) => add(date, -weekday(date));

  // ------------------------------------------------------------ fila do aparelho
  // { "id|data": { mark: {date,start,minutes} ou null, sent: quando o servidor recebeu } }
  const readQueue = () => { try { return JSON.parse(localStorage.getItem(QUEUE)) || {}; } catch { return {}; } };
  const writeQueue = (q) => { try { localStorage.setItem(QUEUE, JSON.stringify(q)); } catch { /* sem espaço: vale só o envio */ } };
  function put(id, date, mark) {
    const q = readQueue();
    for (const k of Object.keys(q)) if (q[k].sent && Date.now() - q[k].sent > KEEP) delete q[k];
    q[`${id}|${date}`] = { mark, at: Date.now() + Math.random() };
    writeQueue(q);
  }
  let flushing = null;
  /** Envia o que falta, só das rotinas desta conta (`ids`). Devolve { sent, error }; sem conexão, fica para depois. */
  function flush(ids) {
    return flushing ||= (async () => {
      const mine = new Set(ids.map(String)), out = { sent: 0, error: "" };
      for (;;) {
        const next = Object.entries(readQueue()).find(([k, e]) => !e.sent && mine.has(k.split("|")[0]));
        if (!next) return out;
        const [key, entry] = next, [id, date] = key.split("|"), ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 12000);
        let res;
        try {
          res = await fetch(`/api/planner/routines/${id}/marks/${date}`, { method: entry.mark ? "PUT" : "DELETE", credentials: "same-origin", signal: ctrl.signal,
            headers: { "Content-Type": "application/json" }, body: entry.mark ? JSON.stringify({ start: entry.mark.start, minutes: entry.mark.minutes }) : undefined });
        } catch { return out; } finally { clearTimeout(timer); }
        if (res.status === 401 || res.status === 429 || res.status >= 500) return out;
        const q = readQueue(), same = q[key]?.at === entry.at; // tocou de novo enquanto enviava: manda o estado novo
        if (res.ok) { out.sent++; if (same) q[key].sent = Date.now(); } else {
          const detail = (await res.json().catch(() => null))?.detail;
          out.error = typeof detail === "string" && res.status !== 404 ? detail : "Não foi possível marcar.";
          if (same) delete q[key];
        }
        writeQueue(q);
      }
    })().finally(() => { flushing = null; });
  }
  const waiting = (id, date) => { const e = readQueue()[`${id}|${date}`]; return !!e && !e.sent; };

  /** A semana pedida, com o que ainda está no aparelho. `at` = quando os dados foram buscados.
      Uma cópia de outra semana serve para marcar sem internet: as rotinas com a meta de sempre. */
  function week(data, start, at = 0) {
    const same = data.start === start, q = readQueue();
    const items = data.items.map((r) => {
      const marks = new Map(same ? r.marks.map((m) => [m.date, m]) : []);
      for (const [k, e] of Object.entries(q)) {
        const [id, date] = k.split("|");
        if (+id !== r.id || mondayOf(date) !== start || (e.sent && e.sent < at)) continue;
        if (e.mark) marks.set(date, e.mark); else marks.delete(date);
      }
      const own = same ? {} : { target: r.goal, makeup: false, invite: 0, state: "" };
      return { ...r, ...own, marks: [...marks.values()].sort((a, b) => (a.date < b.date ? -1 : 1)) };
    });
    return { start, items, off: same ? data.off : [], rest: same ? data.rest : [add(start, 5), add(start, 6)], leave: same ? data.leave : null };
  }

  // ------------------------------------------------------------ onde cabe
  const STEP = 15, GAP = 10; // começa em quarto de hora; folga em volta das reuniões
  const BANDS = { morning: [360, 480], lunch: [720, 840], evening: [1020, 1260] }, REST = [480, 1200];
  const REST_PART = { morning: [480, 720], lunch: [720, 840], evening: [1020, 1200] };

  function bandsOf(r, w, date, now) {
    if (w.rest.includes(date)) return [...(REST_PART[r.prefer] ? [REST_PART[r.prefer]] : []), REST];
    const evening = [date === now.date && w.leave ? minutes(w.leave) : BANDS.evening[0], BANDS.evening[1]];
    const all = { ...BANDS, evening };
    return r.prefer === "any" ? [all.evening, all.morning, all.lunch] : [all[r.prefer]];
  }
  function slot(r, w, date, busy, now) {
    for (const [low, high] of bandsOf(r, w, date, now)) {
      let from = Math.ceil(Math.max(low, date === now.date ? now.min : 0) / STEP) * STEP;
      while (from + r.minutes <= high) {
        const hit = busy.filter((b) => b.from - GAP < from + r.minutes && b.to + GAP > from);
        if (!hit.length) return { from, to: from + r.minutes };
        from = Math.max(from + STEP, Math.ceil((Math.max(...hit.map((b) => b.to)) + GAP) / STEP) * STEP);
      }
    }
    return null;
  }
  /** Escolhe `n` dias com o menor número de dias seguidos; no empate, os primeiros. */
  function spread(days, n, done) {
    let best = null, low = Infinity;
    const walk = (from, chosen) => {
      if (chosen.length === n) {
        const all = new Set([...done, ...chosen]), cost = [...all].filter((d) => all.has(add(d, 1))).length;
        if (cost < low) { low = cost; best = chosen; }
        return;
      }
      for (let i = from; i <= days.length - (n - chosen.length); i++) walk(i + 1, [...chosen, days[i]]);
    };
    walk(0, []);
    return best || [];
  }
  /** Sugestões da semana, uma por dia para cada rotina, até completar a meta: { id: { left, urgent, fits: {data: horário}, days: {…} } }.
      `meetings` = reuniões como vêm do servidor; `now` = { date, min } do aparelho. */
  function suggest(w, meetings, now) {
    const busy = {}, dates = Array.from({ length: 7 }, (_, i) => add(w.start, i)), out = {};
    for (const d of dates) {
      busy[d] = meetings.filter((m) => !m.all_day && m.start < `${add(d, 1)}T00:00` && m.end > `${d}T00:00`)
        .map((m) => ({ from: m.start < `${d}T00:00` ? 0 : minutes(m.start.slice(11)), to: m.end >= `${add(d, 1)}T00:00` ? 1440 : minutes(m.end.slice(11)) }));
      for (const r of w.items) for (const m of r.marks) if (m.date === d && m.start) busy[d].push({ from: minutes(m.start), to: minutes(m.start) + m.minutes });
    }
    for (const r of w.items) {
      const done = r.marks.map((m) => m.date), left = Math.max(0, r.target - done.length), fits = {}, days = {};
      const open = left ? dates.filter((d) => d >= now.date && !done.includes(d) && !w.off.includes(d)) : [];
      for (const d of open) { const s = slot(r, w, d, busy[d], now); if (s) fits[d] = s; }
      const able = Object.keys(fits);
      for (const d of spread(able, Math.min(left, able.length), done)) { days[d] = fits[d]; busy[d].push(fits[d]); }
      out[r.id] = { left, fits, days, urgent: left > 0 && open.length > 0 && open.length <= left };
    }
    return out;
  }

  // ------------------------------------------------------------ tela
  const point = (r, g) => `${(22 + r * Math.sin(g)).toFixed(2)} ${(22 - r * Math.cos(g)).toFixed(2)}`;
  /** Um gomo por vez da meta, cheio a cada treino; no centro, a marca do dia. */
  function ring(r, on) {
    const n = Math.max(1, r.target), gap = n > 1 ? 0.085 : 0.0001, part = 2 * Math.PI / n;
    const pieces = Array.from({ length: n }, (_, i) => { const a = i * part + gap, b = (i + 1) * part - gap; return `<path ${i < r.marks.length ? 'class="f"' : ""} d="M${point(18.5, a)}A18.5 18.5 0 ${b - a > Math.PI ? 1 : 0} 1 ${point(18.5, b)}"/>`; }).join("");
    return `<svg viewBox="0 0 44 44" aria-hidden="true">${pieces}<circle class="${on ? "o" : ""}" cx="22" cy="22" r="${on ? 12 : 11.2}"/>${on ? '<path class="k" d="M17 22.3l3.6 3.5 6.6-7.2"/>' : ""}</svg>`;
  }
  const hours = (s) => `${clock(s.from)} às ${clock(s.to % 1440)}`;
  const markText = (m) => (m.start ? hours({ from: minutes(m.start), to: minutes(m.start) + m.minutes }) : "sem horário");

  /** O que a linha diz no dia `date`: [texto, é para já?]. */
  function detail(r, s, date, now) {
    const mark = r.marks.find((m) => m.date === date), today = date === now.date;
    if (mark) return [`feito${today ? " hoje" : ""}, ${markText(mark)}`, false];
    if (r.state === "off") return ["dias de folga: não conta nesta semana", false];
    if (r.state === "before") return ["ainda não tinha começado", false];
    if (!s.left) return ["meta da semana completa", false];
    if (date < now.date) return ["não marcado", false];
    const here = s.days[date];
    if (here) return [`cabe das ${hours(here)}${s.urgent ? ", para fechar a semana" : ""}`, s.urgent];
    if (!s.fits[date]) return [`sem horário livre ${today ? "hoje" : "neste dia"}`, false];
    const next = Object.keys(s.days).find((d) => d > date);
    return [next ? `cabe ${DAYS[weekday(next)]}, ${hours(s.days[next])}` : `cabe das ${hours(s.fits[date])}`, false];
  }
  /** Lista com anéis. Os botões usam data-a: rt-mark, rt-open, rt-yes e rt-no. */
  function rows(w, sug, date, now) {
    const future = date > now.date;
    return `<ul class="rt-l">${w.items.map((r) => {
      const on = r.marks.some((m) => m.date === date), [text, strong] = detail(r, sug[r.id], date, now), v = `${r.id}|${date}`;
      const invite = r.invite && date === now.date ? `<div class="rt-i"><span>${r.invite === 1 ? "Faltou 1" : `Faltaram ${r.invite}`} na semana passada. <span>Repor ${r.invite === 1 ? "" : "1 "}nesta?</span></span><button type="button" class="pt-l" data-a="rt-yes" data-v="${r.id}">Repor</button><button type="button" class="pt-l" data-a="rt-no" data-v="${r.id}">Agora não</button></div>` : "";
      return `<li style="--c:${r.color}"><button type="button" class="rt-c" role="checkbox" aria-checked="${on}" aria-label="${esc(r.name)}, feito ${date === now.date ? "hoje" : `em ${date.slice(8)}/${date.slice(5, 7)}`}" data-a="rt-mark" data-v="${v}" ${future ? "disabled" : ""}>${ring(r, on)}</button><button type="button" class="rt-n" data-a="rt-open" data-v="${v}"><b>${esc(r.name)}</b><small class="${strong ? "s" : ""}">${text}${waiting(r.id, date) && root.navigator?.onLine === false ? ", esperando internet" : ""}</small></button><em>${r.state === "off" || r.state === "before" ? r.marks.length || "" : `${r.marks.length} de ${r.target}`}</em>${invite}</li>`;
    }).join("")}</ul>`;
  }
  /** Marca ou desmarca. Hoje, o treino termina agora; num dia passado, o horário fica em branco. */
  function toggle(w, id, date, now) {
    const r = w.items.find((x) => x.id === +id);
    if (!r || date > now.date) return;
    const on = r.marks.some((m) => m.date === date);
    put(r.id, date, on ? null : { date, start: date === now.date ? clock(Math.max(0, now.min - r.minutes)) : null, minutes: r.minutes });
  }
  const total = (w) => { const live = w.items.filter((r) => r.target); return [live.reduce((n, r) => n + Math.min(r.marks.length, r.target), 0), live.reduce((n, r) => n + r.target, 0)]; };
  root.ROUTINES = { DAYS, add, clock, minutes, mondayOf, week, suggest, spread, rows, detail, toggle, put, flush, waiting, total, hours };
})(globalThis);
