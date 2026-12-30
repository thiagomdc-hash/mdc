/* Tela Agenda: o relógio do dia ao lado da semana com horários; no celular, a faixa de dias, o relógio e a lista. */
import { INITIALS, MONTHS, WEEKDAYS, addDays, eventsOn, shortDate, weekday } from "./calendar.js";
import { $, esc, typeOf } from "./dom.js";
import { change, create, dateField, erase, field, show, showError, stop, text as need } from "./dialogs.js";
import { request } from "./api.js";

const { clock, count, plural, rows, span, stale } = globalThis.MEETINGS, RT = globalThis.ROUTINES;
export const HOUR = 50;
const SHORTEST = 24; // altura de uma hora; em minutos, o bloco mais baixo que cabe um nome

export const mondayOf = (date) => addDays(date, -((weekday(date) + 6) % 7));
const longDay = (date) => `${WEEKDAYS[weekday(date)]}, ${+date.slice(8)} de ${MONTHS[+date.slice(5, 7) - 1]}`;

/** Rotinas da semana aberta, com o que ainda está só no aparelho, e as sugestões de horário. */
export function routinesOf(week, now) {
  const w = RT.week(week.routines || { start: week.start, items: [], off: [], rest: [], leave: null }, week.start, week.at);
  return { w, sug: RT.suggest(w, week.meetings, now) };
}
/** Treinos do dia: os feitos com horário, as sugestões e, à parte, os feitos sem horário. */
function training({ w, sug }, date) {
  const timed = [], loose = [];
  for (const r of w.items) {
    const m = r.marks.find((x) => x.date === date), fit = sug[r.id].days[date];
    if (m?.start) { const from = RT.minutes(m.start); timed.push({ r, from, to: Math.min(1440, from + m.minutes), done: true }); } else if (m) loose.push(r);
    else if (fit) timed.push({ r, ...fit, urgent: sug[r.id].urgent });
  }
  return { timed, loose };
}

/** Segunda a sexta; sábado e domingo entram quando têm compromisso, data ou treino, são hoje ou estão escolhidos. */
export function weekDays(week, selected, now, routines = routinesOf(week, now)) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(week.start, i), d = globalThis.MEETINGS.day(week.meetings, date, now), t = training(routines, date);
    return { ...d, dates: eventsOn(week.dates || [], date), loose: t.loose, trained: t.timed, blocks: [...d.timed, ...t.timed].sort((a, b) => a.from - b.from || a.to - b.to) };
  });
  return days.filter((d, i) => i < 5 || d.blocks.length || d.allDay.length || d.dates.length || d.loose.length || d.isToday || d.date === selected);
}

/** Reuniões ao mesmo tempo ficam lado a lado: cada uma recebe a faixa e em quantas a largura se divide. */
export function lanes(timed) {
  const out = [];
  let group = [], end = -1;
  const close = () => { const n = Math.max(0, ...group.map((g) => g.lane + 1)); group.forEach((g) => { g.of = n; }); group = []; };
  for (const m of timed) {
    const bottom = Math.max(m.to, m.from + SHORTEST);
    if (m.from >= end) close();
    let lane = 0;
    while (group.some((g) => g.lane === lane && g.bottom > m.from)) lane++;
    const spot = { m, lane, bottom };
    group.push(spot); out.push(spot); end = Math.max(end, bottom);
  }
  close();
  return out;
}

/** Primeira hora do relógio, que mostra doze: das 8 às 20, a não ser que o dia comece antes ou termine depois. */
export function dialStart(timed) {
  if (!timed.length) return 8;
  const first = Math.floor(timed[0].from / 60), last = Math.ceil(Math.max(...timed.map((m) => m.to)) / 60);
  return first < 8 ? first : last > 20 ? Math.min(first, last - 12) : 8;
}

// ------------------------------------------------------------ relógio
const at = (hour, r) => { const g = (hour % 12) / 12 * 2 * Math.PI - Math.PI / 2; return `${(200 + r * Math.cos(g)).toFixed(1)} ${(200 + r * Math.sin(g)).toFixed(1)}`; };
const arc = (from, to, r) => `M${at(from, r)}A${r} ${r} 0 ${to - from > 6 ? 1 : 0} 1 ${at(to, r)}`;

/** O que o centro diz: [grande, embaixo, detalhe]. */
export function center(d) {
  if (!d.isToday) return d.timed.length ? [String(d.timed.length), d.timed.length === 1 ? "compromisso" : "compromissos", d.total ? span(d.total) : ""] : ["Livre", "sem compromissos", ""];
  if (!d.timed.length) return ["Livre", "sem compromissos hoje", ""];
  const free = `livre depois das ${clock(d.last)}`, tail = d.last >= 1440 ? "" : free;
  if (d.current.length) {
    const end = Math.min(...d.current.map((m) => m.to));
    return [span(end - d.now), "até terminar", d.upcoming ? `próximo às ${clock(d.upcoming.from)}` : tail];
  }
  return d.upcoming ? [span(d.upcoming.from - d.now), "até o próximo", tail] : ["Livre", "pelo resto do dia", ""];
}

/** `middle` troca o texto do centro quando a semana só tem rotinas. */
function dial(d, middle) {
  const first = dialStart(d.blocks), last = first + 12, [big, text, detail] = middle || center(d), now = d.now / 60;
  const ticks = Array.from({ length: 48 }, (_, i) => `<path class="${i % 4 ? "" : "h"}" d="M${at(i / 4, i % 4 ? 138 : 134)}L${at(i / 4, 144)}"/>`).join("");
  const hours = Array.from({ length: 12 }, (_, i) => { const [x, y] = at(first + i, 171).split(" "); return `<text class="hr" x="${x}" y="${+y + 5}">${first + i}</text>`; }).join("");
  // uma volta completa seria um arco vazio; reunião de poucos minutos ainda precisa aparecer
  const arcs = d.timed.map((m) => [Math.max(first, m.from / 60), Math.min(last - 0.02, Math.max(m.to, m.from + 5) / 60), m]).filter(([a, b]) => b > a)
    .map(([a, b, m]) => `<path class="ac ${m.state === "past" ? "past" : ""}" d="${arc(a, b, 119)}"><title>${esc(m.title)}</title></path>`).join("");
  const trained = d.trained.map((t) => [Math.max(first, t.from / 60), Math.min(last - 0.02, t.to / 60), t]).filter(([a, b]) => b > a)
    .map(([a, b, t]) => `<path class="${t.done ? "ac" : `sg ${t.urgent ? "ur" : ""}`}" style="stroke:${t.r.color}" d="${t.done ? arc(a, b, 119) : `${arc(a, b, 127)}L${at(b, 111)}A111 111 0 0 0 ${at(a, 111)}Z`}"><title>${esc(t.r.name)}${t.done ? "" : ", sugestão"}</title></path>`).join("");
  const hand = d.isToday && now >= first && now < last ? `<path class="hn" d="M${at(now, 108)}L${at(now, 150)}"/><circle class="pt" cx="${at(now, 150).split(" ")[0]}" cy="${at(now, 150).split(" ")[1]}" r="6.5"/>` : "";
  return `<svg class="re-c" viewBox="10 10 380 380" role="img" aria-label="${big} ${text}${detail ? `, ${detail}` : ""}"><circle class="rm" cx="200" cy="200" r="150"/><g class="tk">${ticks}</g>${arcs}${trained}${hours}${hand}<circle class="ce" cx="200" cy="200" r="94"/><text class="b1" x="200" y="${detail ? 190 : 200}">${big}</text><text class="b2" x="200" y="${detail ? 214 : 224}">${text}</text>${detail ? `<text class="b3" x="200" y="234">${detail}</text>` : ""}</svg>`;
}

// ------------------------------------------------------------ semana
function grid(days, selected, notes) {
  const all = days.flatMap((d) => d.blocks);
  const first = Math.min(8, ...all.map((m) => Math.floor(m.from / 60))), last = Math.max(18, ...all.map((m) => Math.min(24, Math.ceil(Math.max(m.to, m.from + SHORTEST) / 60))));
  const y = (min) => (min / 60 - first) * HOUR, today = days.find((d) => d.isToday), n = days.length;
  const block = (date) => ({ m, lane, of }) => {
    const height = Math.max(m.to - m.from, SHORTEST) / 60 * HOUR - 3, low = height < 40;
    const place = `top:${(y(m.from) + 1).toFixed(1)}px;height:${height.toFixed(1)}px;left:${(lane / of * 100).toFixed(2)}%;width:calc(${(100 / of).toFixed(2)}% - ${lane + 1 === of ? 8 : 3}px)`;
    if (m.r) return `<button class="re-b rt ${m.done ? "" : `sg ${m.urgent ? "ur" : ""}`} ${low ? "lo" : ""}" data-a="${m.done ? "rt-open" : "rt-slot"}" data-v="${m.r.id}|${date}" title="${esc(m.r.name)}${m.done ? "" : ", sugestão"}" style="--c:${m.r.color};${place}"><b>${esc(m.r.name)}</b>${low ? `<span class="vh">${m.done ? "feito" : "sugestão"} às ${clock(m.from)}</span>` : `<small>${m.done ? `${clock(m.from)} a&nbsp;${clock(m.to % 1440)}` : "sugestão"}</small>`}</button>`;
    return `<button class="re-b ${m.state === "past" ? "past" : ""} ${low ? "lo" : ""}" data-a="meeting" data-v="${m.index}" title="${esc(m.title)}" style="${place}"><b>${esc(m.title)}</b>${low ? `<span class="vh">${clock(m.from)}</span>` : `<small>${clock(m.from)} a&nbsp;${clock(m.to % 1440)}</small>`}</button>`;
  };
  return `<div class="re-w" style="--n:${n}"><div class="re-h"><span></span>${days.map((d) => `<button data-a="day" data-v="${d.date}" aria-pressed="${d.date === selected}" class="${d.isToday ? "td" : ""}"><b>${+d.date.slice(8)}</b><span>${WEEKDAYS[weekday(d.date)].slice(0, 3)}<i>${WEEKDAYS[weekday(d.date)].slice(3)}</i></span></button>`).join("")}</div>${
    notes.some((x) => x) ? `<div class="re-n"><span></span>${notes.map((x) => `<div>${x}</div>`).join("")}</div>` : ""}<div class="re-g" style="height:${(last - first) * HOUR + 1}px"><div>${Array.from({ length: last - first + 1 }, (_, i) => `<span style="top:${i * HOUR - 8}px">${first + i}:00</span>`).join("")}</div>${days.map((d) => `<div class="${d.date === selected ? "on" : ""}" data-a="slot" data-v="${d.date}|${first * 60}">${lanes(d.blocks).map(block(d.date)).join("")}${d === today && d.now >= first * 60 && d.now <= last * 60 ? `<i class="re-now" style="top:${y(d.now).toFixed(1)}px"></i>` : ""}</div>`).join("")}</div></div>`;
}

const strip = (days, selected, holidays) => `<div class="re-s" style="--n:${days.length}">${days.map((d) => `<button data-a="day" data-v="${d.date}" aria-pressed="${d.date === selected}" aria-label="${longDay(d.date)}, ${[d.timed.length ? plural(d.timed.length) : "sem compromissos", ...[...d.trained.filter((t) => t.done).map((t) => t.r), ...d.loose].map((r) => `${esc(r.name)} feito`)].join(", ")}" class="${holidays.has(d.date) ? "h" : ""} ${d.isToday ? "td" : ""}"><small>${INITIALS[weekday(d.date)]}</small><b>${+d.date.slice(8)}</b><span>${[...d.timed.map(() => "<i></i>"), ...[...d.trained.filter((t) => t.done).map((t) => t.r), ...d.loose].map((r) => `<i style="background:${r.color}"></i>`)].slice(0, 7).join("")}</span></button>`).join("")}</div>`;

export const weekTitle = (state, now) => { const days = weekDays(state.week || { start: mondayOf(state.date), meetings: [] }, state.date, now); return `${+days[0].date.slice(8)} a ${+days.at(-1).date.slice(8)}`; };

const STEPS = "<ol class=\"re-p\"><li>No Outlook da web, abra <b>Configurações</b>, <b>Calendário</b>, <b>Calendários compartilhados</b>.</li><li>Em <b>Publicar um calendário</b>, escolha o calendário e <b>Pode exibir todos os detalhes</b>.</li><li>Toque em <b>Publicar</b> e copie o link <b>ICS</b>.</li></ol>";

export function agendaHTML(state, now) {
  const { week, date } = state;
  if (!week) return '<div class="be"><p class="mut">Abrindo…</p></div>';
  const { calendar } = week, start = week.start;
  const back = date === now.date ? "" : '<button class="lk" data-a="today">Voltar a hoje</button>';
  const routines = routinesOf(week, now), { w, sug } = routines;
  const days = weekDays(week, date, now, routines), holidays = new Map(week.holidays.map((h) => [h.date, h]));
  const day = days.find((d) => d.date === date), total = days.reduce((a, d) => a + d.total, 0), n = days.reduce((a, d) => a + d.timed.length, 0);
  const note = (d) => [holidays.has(d.date) ? `<b>${esc(holidays.get(d.date).name)}</b>` : "", ...d.allDay.map((m) => `<button data-a="meeting" data-v="${m.index}" title="${esc(m.title)}">${esc(m.title)}</button>`),
    ...d.dates.filter((e) => e.title !== holidays.get(d.date)?.name).map((e) => `<button class="rt" style="--c:${typeOf(state.data, e.type_id).color}" data-a="date" data-v="${e.id}|${e.start}" title="${esc(e.title)}">${esc(e.title)}</button>`),
    ...d.loose.map((r) => `<button class="rt" style="--c:${r.color}" data-a="rt-open" data-v="${r.id}|${d.date}" title="${esc(r.name)}, feito">${esc(r.name)}</button>`)].join("");
  const out = calendar?.until && (start > calendar.until || addDays(start, 6) < calendar.from);
  const weekText = out ? `Reuniões guardadas de ${shortDate(calendar.from, 0)} a ${shortDate(calendar.until, 0)}` : n ? `${plural(n)}, ${span(total)}` : "Nenhum compromisso";
  const [made, goal] = RT.total(w), middle = calendar || n || !w.items.length ? null : [`${made} de ${goal}`, "feitos na semana", ""];
  const tip = calendar || week.meetings.length ? "" : '<p class="mut re-e"><span class="re-d">Clique num horário da semana para incluir um compromisso.</span><span class="re-m">Toque em + para incluir um compromisso.</span></p>';
  const mine = `${tip}<section class="re-r" aria-label="Rotinas"><header><h3>Rotinas${w.items.length ? ` de ${date === now.date ? "hoje" : `${WEEKDAYS[weekday(date)].toLowerCase()}, ${+date.slice(8)}`}` : ""}</h3><button class="lk" data-a="rt-new">+ Rotina</button></header>${w.items.length ? RT.rows(w, sug, date, now) : '<p class="mut">Academia, corrida, leitura: escolha quantas vezes por semana.</p>'}</section>${calendar ? "" : '<p class="re-l"><button class="lk" data-a="calendar">Ligar a agenda do Outlook</button></p>'}`;
  const alert = stale(calendar, now.date);
  return `<section class="bx kx"><header class="bh"><h2 class="re-d">Semana de ${+start.slice(8)} de ${MONTHS[+start.slice(5, 7) - 1]}</h2><span class="re-d">${weekText}</span><h2 class="re-m">${longDay(date)}</h2><span class="re-m r">${back ? "" : count(day)}</span>${back}</header>
    ${alert ? `<div class="pt-al a-wait"><span>${esc(alert)}</span><button class="pt-l" data-a="calendar">Trocar o link</button></div>` : ""}
    ${strip(days, date, holidays)}
    <div class="re-x"><div class="re-1 ${day.isToday ? "td" : ""}"><header class="re-d"><h3>${WEEKDAYS[weekday(date)]}, ${+date.slice(8)}</h3><span>${count(day)}</span></header>${note(day) ? `<div class="re-m re-t">${note(day)}</div>` : ""}${dial(day, middle)}${day.timed.length ? rows(day, true) : ""}${out ? `<p class="re-m pt-n">${weekText}.</p>` : ""}${mine}</div>${grid(days, date, days.map(note))}</div></section><div class="kz"></div>`;
}

// ------------------------------------------------------------ janelas
export function openMeeting(ctx, m) {
  const last = m.all_day && m.end > m.start ? addDays(m.end.slice(0, 10), -1) : m.end.slice(0, 10), day = m.start.slice(0, 10), same = day === last;
  const when = m.all_day ? (same ? "Dia inteiro" : `Até ${longDay(last).toLowerCase()}`) : `${m.start.slice(11)} a ${m.end.slice(11)}${same ? "" : ` de ${longDay(last).toLowerCase()}`}`;
  show(ctx, esc(m.title), `<p class="re-i">${longDay(day)}<br>${when}${m.place ? `<br>${esc(m.place)}` : ""}</p>`);
}

const timeField = (id, label, value) => `<label>${label}<input id="${id}" type="time" value="${value}"></label>`;
/** Compromisso daqui: novo, a partir de um dia e de um horário em minutos, ou um da semana para mudar. */
export function openAppointment(ctx, { appointment: m, date, start, now }) {
  // sem horário escolhido: hoje, a próxima meia hora; noutro dia, às 9h
  const from = start ?? (now && date === now.date ? Math.min(1410, Math.ceil((now.min + 1) / 30) * 30) : 540);
  const a = m ? { title: m.title, place: m.place, date: m.start.slice(0, 10), start: m.start.slice(11), end: m.end.slice(11) } : { title: "", place: "", date, start: clock(from), end: clock((from + 60) % 1440 && Math.min(from + 60, 1439)) };
  show(ctx, m ? "Editar compromisso" : "Novo compromisso", `${field("ft", "Título", a.title)}${field("fn", "Lugar", a.place)}${dateField("fs", "Dia", a.date)}<div class="two2">${timeField("fh", "Início", a.start)}${timeField("fg", "Fim", a.end)}</div>`, {
    left: '<button type="button" class="btn" data-a="all-day">Dia inteiro</button>',
    save: async () => {
      const body = { title: need("#ft", "Dê um título."), place: $("#fn").value.trim(), date: $("#fs").value || stop("Escolha o dia."), start: $("#fh").value || stop("Escolha a hora de início."), end: $("#fg").value || stop("Escolha a hora em que termina.") };
      if (body.end <= body.start && body.end !== "00:00") stop("O fim precisa ser depois do início.");
      const done = m ? await change(`/appointments/${m.id}`, body, a, "Compromisso alterado.") : await create("/appointments", body, "Compromisso incluído.");
      const { state } = ctx; // mostra o dia em que ele ficou, mesmo que seja noutra semana
      if (mondayOf(body.date) !== state.week?.start) state.week = null;
      Object.assign(state, { date: body.date, year: +body.date.slice(0, 4) });
      return done;
    },
    remove: m && (() => erase(`/appointments/${m.id}`, "/appointments", a, "Compromisso excluído.")),
  });
  // mudar o início leva o fim junto, com a mesma duração
  const min = (v) => +v.slice(0, 2) * 60 + +v.slice(3), end = () => min($("#fg").value) || 1440;
  let length = Math.max(15, end() - min(a.start));
  $("#f").onchange = ({ target }) => {
    const begin = $("#fh").value; if (!begin) return;
    if (target.id === "fh") $("#fg").value = clock((min(begin) + length) % 1440 && Math.min(min(begin) + length, 1439));
    else if (target.id === "fg" && target.value && end() > min(begin)) length = end() - min(begin);
  };
}

export function openCalendar(ctx) {
  const calendar = ctx.state.week?.calendar || ctx.state.data.calendar;
  let confirmed = false;
  show(ctx, calendar ? "Agenda de reuniões" : "Ligar agenda de reuniões", `${calendar ? `<p class="mut">${esc(calendar.host)}, lida ${calendar.synced_at.slice(0, 10) === ctx.state.data.today ? "hoje" : `em ${calendar.synced_at.slice(0, 10).split("-").reverse().join("/")}`} às ${calendar.synced_at.slice(11, 16)}. Atualiza sozinha a cada 15 minutos.</p>` : ""}${field("fu", calendar ? "Novo link ICS" : "Link ICS do calendário", "", 2000)}<details class="re-q" ${calendar ? "" : "open"}><summary>Onde achar o link</summary>${STEPS}</details><p class="mut" style="margin-top:10px">Quem tem o link vê a sua agenda: não o mande a ninguém. Ele fica guardado no seu servidor, com o título, o horário e o local das reuniões.</p>`, {
    save: async () => {
      const url = $("#fu").value.trim();
      if (!url) { showError("Cole o link do calendário."); return null; }
      const go = $("#f .go"); go.textContent = "Lendo a agenda…"; // calendários grandes levam alguns segundos
      try { await request("PUT", "/calendar", { url }, 60000); } finally { go.textContent = "Salvar"; }
      ctx.state.week = null;
      return { message: calendar ? "Link trocado." : "Agenda ligada." };
    },
    remove: calendar && (async () => {
      if (!confirmed) { confirmed = true; showError("As reuniões somem do Orbita; no Outlook nada muda. Toque de novo para confirmar."); $("#f [data-a=del]").textContent = "Desligar agenda"; return null; }
      await request("DELETE", "/calendar");
      ctx.state.week = null;
      return { message: "Agenda desligada." };
    }),
  });
  if (calendar) $("#f [data-a=del]").textContent = "Desligar";
}
