/* Tela Ano: linha do ano, caixa de planos, doze rodas, régua do mês e mês ampliado. */
import { INITIALS, MONTHS, addDays, businessDays, daysBetween, daysInMonth, eventOf, eventsInMonth, eventsOn, iso, monthName, weekday, between, dayMonth, period, plural, shortDate, shortPeriod, yearProgress } from "./calendar.js";
import { $, $$, EVENT_STATUS, PLAN_STATUS, SEGMENT_ORDER, allPlans, carryButton, doneCount, esc, kindType, reducedMotion, typeOf, visibleEvents, visibleHolidays } from "./dom.js";
import { dayHours, itemHours, monthHours } from "./hours.js";
import { rulerRows } from "./ruler.js";
import { dayColumns, timelineRows } from "./timeline.js";
import { markPath, monthMarks, pinPath, point, ring, rod } from "./wheel.js";

export const monthKey = (year, month) => iso(year, month, 1).slice(0, 7);
const split = (key) => key.split("-").map(Number);
export const yearMonths = ({ data, year }) => Array.from({ length: 12 }, (_, i) => {
  const n = data.settings.first_month - 1 + i;
  return monthKey(year + Math.floor(n / 12), (n % 12) + 1);
});
/** Mês mostrado embaixo: o escolhido, se estiver no ano; senão o de hoje; senão o primeiro. */
export const currentMonth = (state) => {
  const months = yearMonths(state), now = state.data.today.slice(5, 7);
  return months.includes(state.month) ? state.month : months.find((m) => m.slice(5) === now && m.slice(0, 4) === state.data.today.slice(0, 4)) || months[0];
};

// ------------------------------------------------------------ peças do dia
const dayInfo = (state, date) => {
  const events = eventsOn(state.events, date), holiday = state.holidays.find((h) => h.date === date);
  return { events, holiday, names: [holiday?.name, ...events.map((e) => e.title)].filter(Boolean).join(", ") };
};
const dayLabel = (date, names) => `${+date.slice(8)} de ${MONTHS[+date.slice(5, 7) - 1]}${names ? `: ${names}` : ""}`;
const dayClass = (m) => ["d", m.weekend && "we", m.holiday && "h", m.event && "f", m.work && "w", m.today && "now"].filter(Boolean).join(" ");
const typeColor = (state, id) => typeOf(state.data, id).color;
/** Cores do dia em partes iguais, de dentro para fora: datas mais longas primeiro, feriado por último. Tipos iguais contam uma vez. */
const dayColors = (state, m) => {
  const { events, holiday } = dayInfo(state, m.iso);
  return [...new Set([...events.reverse().map((e) => typeColor(state, e.type_id)), ...(holiday ? ["var(--hol)"] : [])])];
};
/** Faixas de mesma altura ao longo da marca do dia, do raio `inner` ao `outer`. */
function dayStripes(id, colors, turn, inner, outer) {
  const [x1, y1] = point(inner, turn), [x2, y2] = point(outer, turn), n = colors.length;
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${
    colors.map((c, i) => [i, i + 1].map((k) => `<stop offset="${(k / n).toFixed(4)}" style="stop-color:${c}"/>`).join("")).join("")}</linearGradient>`;
}
const context = (state) => ({ events: state.events, holidays: state.holidays, workPeriods: state.data.work_periods, today: state.data.today });

// ------------------------------------------------------------ linha do ano e do mês
const progressLine = (passed, total, ticks, today, label) => `<div class="ln0" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><i style="left:${passed / total * 100}%"></i>${ticks.map((t) => `<u class="${t < passed ? "z" : ""}" style="left:${t / total * 100}%"></u>`).join("")}${today ? `<b style="left:max(10px,${passed / total * 100}%)"></b>` : ""}</div>`;
const remaining = (n) => (n === 1 ? "Falta 1 dia" : `Faltam ${n} dias`);

export function yearLine({ data, year }) {
  const p = yearProgress(year, data.today), first = `${year}-01-01`, now = p.state === "current", starts = daysBetween(data.today, first);
  const right = now ? (p.left ? remaining(p.left) : "Último dia do ano") : p.state === "past" ? "Ano encerrado" : starts === 1 ? "Começa amanhã" : `Começa em ${starts} dias`;
  const business = now && p.left ? `${businessDays(addDays(data.today, 1), `${year}-12-31`, data.holidays)} úteis` : "";
  return `<div class="tl"><div class="te"><span>${p.passed ? (p.passed === 1 ? "1 dia passou" : `${p.passed} dias passaram`) : ""}</span><p><strong>${right}</strong>${business ? `<span>${business}</span>` : ""}</p></div>${
    progressLine(p.passed, p.total, Array.from({ length: 11 }, (_, i) => daysBetween(first, iso(year, i + 2, 1))), now, `${p.passed} dias passados, ${p.left} pela frente`)}</div>`;
}

// ------------------------------------------------------------ caixa de planos
function plansBox(state) {
  const { plans } = state.data, items = plans.flatMap((p) => p.items), used = SEGMENT_ORDER.filter((s) => items.some((i) => i.status === s));
  const head = `<header class="bh"><h2>Planos</h2><span>${items.length ? `${items.filter((i) => i.status === "done").length} de ${items.length} concluídos` : ""}</span><p class="sl">${
    used.map((s) => `<span><i class="s-${s}"></i>${PLAN_STATUS[s]}</span>`).join("")}</p><button class="lk" data-a="plans" data-v="0">Ver tudo</button></header>`;
  if (!plans.length) return `<section class="bx">${head}<div class="be"><p class="mut">Nenhum plano em ${state.year}.</p>${carryButton(state)}</div></section>`;
  const cell = (p) => {
    const count = p.items.length ? `${doneCount(p)} de ${p.items.length}` : "Sem itens";
    const summary = SEGMENT_ORDER.map((s) => [p.items.filter((i) => i.status === s).length, PLAN_STATUS[s].toLowerCase()]).filter((x) => x[0]).map((x) => x.join(" ")).join(", ");
    const segments = [...p.items].sort((a, b) => SEGMENT_ORDER.indexOf(a.status) - SEGMENT_ORDER.indexOf(b.status));
    return `<button class="bc" data-a="plans" data-v="${p.id}" aria-label="${esc(p.name)}: ${count}${p.items.length ? ` concluídos. ${summary}` : ""}"><b>${esc(p.name)}</b><span class="sg2" aria-hidden="true">${
      segments.map((i) => `<i class="s-${i.status}" title="${esc(i.title)}: ${PLAN_STATUS[i.status]}"></i>`).join("") || '<i class="s-0"></i>'}</span><em>${count}</em></button>`;
  };
  return `<section class="bx">${head}<div class="bg" style="--n:${plans.length}">${plans.map(cell).join("")}</div></section>`;
}

// ------------------------------------------------------------ rodas
/** Seta para o dia em que um plano termina, dividida nas cores das categorias. */
function deadlineArrow(state, date, turn) {
  const ending = allPlans(state.data).flatMap((p) => p.items.filter((i) => i.end === date).map((i) => [p.color, i.title]));
  if (!ending.length) return "";
  const colors = [...new Set(ending.map((e) => e[0]))], half = 0.012;
  const base = (f) => point(65, turn + half * (2 * f - 1)).join(" ");
  const shape = colors.map((c, i) => `<path fill="${c}" d="M${point(71.5, turn).join(" ")}L${base(i / colors.length)}L${base((i + 1) / colors.length)}Z"/>`).join("");
  return `<g class="pz" data-p="${date}">${shape}<title>${dayLabel(date)}, ${ending.length > 1 ? "terminam" : "termina"}: ${esc(ending.map((e) => e[1]).join(", "))}</title></g>`;
}

function wheel(state, key, { big = false } = {}) {
  const [year, month] = split(key), marks = monthMarks(year, month, context(state)), total = marks.length;
  const selected = state.month === key, count = eventsInMonth(state.events, year, month).length;
  let days = "", over = "";
  marks.forEach((m, i) => {
    const turn = (i + 0.5) / total, [x, y] = point(106, turn), label = esc(dayLabel(m.iso, dayInfo(state, m.iso).names));
    const colors = m.event ? dayColors(state, m) : [], many = colors.length > 1, stripes = `dc${m.iso}`, paint = many ? `url(#${stripes})` : colors[0];
    if (many) days += dayStripes(stripes, colors, turn, m.today ? 76 : 74, m.today ? 91 : 94);
    days += `<g class="${dayClass(m)}" data-d="${m.iso}" ${m.event ? `style="--c:${paint}"` : ""}><path class="ht0" d="${ring(48, 98, i / total, (i + 1) / total)}"/><path class="k" d="${markPath(m, i, total)}"/><title>${label}</title></g>`;
    if (m.today) {
      const pin = `<path d="${pinPath(i, total)}"/><circle class="hc" cx="${x}" cy="${y}"/>`;
      const color = m.event ? paint : m.holiday ? "var(--hol)" : m.work && !m.weekend ? "var(--ink)" : "";
      over += `<g class="pn p0">${pin}</g><g class="pn">${pin}</g>`;
      if (color) over += `<path class="pm ${m.event || m.holiday ? "fb" : ""}" style="fill:${color}" d="${rod(76, 91, turn, m.event || m.holiday ? 2 : 1.3)}"/>`;
    }
    const near = Math.abs(daysBetween(m.iso, state.data.today)) === 1;
    over += `<text data-s="${m.iso}" class="dd ${m.event || m.holiday ? "on" : ""} ${m.key || near ? "" : "xx"} ${near ? "nb" : ""} ${m.today ? "hj" : ""}" x="${x}" y="${y}">${m.day}</text>${deadlineArrow(state, m.iso, turn)}`;
  });
  const past = !big && marks[total - 1].iso < state.data.today, name = monthName(month), hint = big ? "Dois cliques voltam ao ano" : "Dois cliques abrem o cronograma";
  return `<article class="${selected ? "on" : ""}"><svg class="v ${past ? "pv" : ""}" viewBox="-118 -118 236 236" role="group" aria-label="${name}${year === state.year ? "" : ` ${year}`}"><circle class="tr" r="96"/>${days}${over}<g class="sg ${selected ? "on" : ""}" data-v="${key}" role="button" tabindex="0" aria-label="${name}, ${plural(count, "data", "datas")}. ${hint}"><title>${hint}</title><circle class="cc" r="60"/><text class="mt" y="${count ? -8 : 0}">${big ? name : name.slice(0, 3)}</text>${count ? `<text class="n0" y="16">${plural(count, "data", "datas")}</text>` : ""}</g></svg></article>`;
}

function legend(state) {
  const { data, hidden } = state, months = yearMonths(state), from = `${months[0]}-01`, to = `${months[11]}-31`;
  return `<div class="row key">${data.types.map((t) => `<button style="--c:${t.color}" data-a="filter" data-v="${t.id}" aria-pressed="${!hidden.has(t.id)}"><i></i>${esc(t.name)}</button>`).join("")}${
    data.work_periods.filter((w) => w.end >= from && w.start <= to).map((w) => `<button data-a="work" data-v="${w.id}"><i class="ln"></i>${esc(w.name)}, ${plural(w.business_days, "dia útil", "dias úteis")}</button>`).join("")
  }<span class="wl"><i></i>Fim de semana</span>${allPlans(data).some((p) => p.items.some((i) => i.end)) ? '<span class="wl plk"><i></i>Fim de plano, na cor da categoria</span>' : ""}</div>`;
}

// ------------------------------------------------------------ mês ampliado
function monthTimeline(state, key) {
  const [year, month] = split(key), total = daysInMonth(year, month), { today } = state.data;
  const columns = dayColumns(state.events, state.holidays, year, month, today), now = columns.find((c) => c.today)?.day || 0;
  const strip = (cls, numbers) => `<span class="${cls}" aria-hidden="true">${columns.map((c) => {
    const key5 = (c.day === 1 || (c.day % 5 === 0 && c.day < 30) || c.day === total) && !(now && Math.abs(c.day - now) === 1);
    return `<u class="${[c.kind === "holiday" ? "fe1" : c.kind === "weekend" ? "we1" : "", c.today && "td", c.marked && "on", key5 && "m5"].filter(Boolean).join(" ")}">${numbers ? `<b>${c.day}</b>` : ""}</u>`;
  }).join("")}</span>`;
  // o fio é fino e cinza no que passou, grosso e preto do dia de hoje em diante
  const side = (day) => (iso(year, month, day) < today ? "pt" : "ft1");
  const rows = timelineRows(state.events, state.holidays, year, month, today).map((r) => {
    if (r.kind === "today") return `<div class="nh ft1"><i></i><span>Hoje, ${r.day}</span></div>`;
    if (r.kind === "free") return `<div class="ng ${side(r.to)}"><i></i><span>${plural(r.days, "dia livre", "dias livres")}<small>${r.from === r.to ? r.from : `${r.from} a ${r.to}`}</small></span></div>`;
    const e = r.event, old = iso(year, month, r.to) < today && key === today.slice(0, 7) ? "old" : "";
    const color = e ? typeColor(state, e.type_id) : kindType(state.data, r.optional ? "optional" : "holiday").color;
    const notes = e ? [e.end > e.start ? `${period(e)}, ${daysBetween(e.start, e.end) + 1} dias` : "", r.holiday !== e.title ? r.holiday : "", e.yearly ? "todo ano" : "", e.note] : [r.optional ? "Facultativo" : "Feriado"];
    return `<button class="ci ni ${side(r.from)} ${old}" style="--c:${color}" ${e ? `data-h="${e.id}" data-a="event" data-v="${e.id}"` : `data-a="new" data-v="${r.date}"`}><i></i><b class="cd">${r.from}${r.to > r.from ? `<small>a ${r.to}</small>` : ""}</b><span><b>${esc(e ? e.title : r.name)}</b><small>${esc(notes.filter(Boolean).join(", "))}</small></span>${
      e ? `<em class="es ${EVENT_STATUS[e.status][1]}">${EVENT_STATUS[e.status][0]}</em>` : ""}${strip("sq9")}<u class="bd" style="--f:${r.from};--t:${r.to}"></u></button>`;
  }).join("");
  return `<div class="gw" style="--n:${total}">${strip("gh", true)}<div class="gb"><div class="f5">${rows}</div>${strip("gd")}</div></div>`;
}

const firstDate = (state, key) => (state.data.today.startsWith(key) ? state.data.today : `${key}-01`);

function zoomed(state, key) {
  const months = yearMonths(state), i = months.indexOf(key), month = split(key)[1];
  const arrow = (to, sign, label) => `<button class="ar1" ${to ? `data-a="zoom-month" data-v="${to}"` : "disabled"} aria-label="${label}">${sign}</button>`;
  return `<div class="tw bw">${wheel(state, key, { big: true })}<section class="cr" aria-label="Cronograma de ${monthName(month)}"><header><button class="bk0" data-a="back" aria-label="Voltar ao ano" title="Voltar ao ano"><svg viewBox="0 0 32 20" width="32" height="20" aria-hidden="true"><path d="M27 10H1.6M7.6 4 1.6 10l6 6"/><circle cx="27.2" cy="10" r="3.9"/></svg></button><h3><span>Cronograma de </span>${MONTHS[month - 1]}</h3><span class="grow"></span>${
    arrow(months[i - 1], "‹", "Mês anterior")}${arrow(months[i + 1], "›", "Próximo mês")}<button class="lk" data-a="new" data-v="${firstDate(state, key)}">+ Data</button></header>${monthTimeline(state, key)}</section></div>`;
}

// ------------------------------------------------------------ mês selecionado, em régua
/** Planos com prazo no mês, do que termina antes para o que termina depois. O item aberto (`state.item`) mostra embaixo os subitens que passam pelo mês. */
function monthPlans(state, year, month) {
  const total = daysInMonth(year, month), first = iso(year, month, 1), last = iso(year, month, total), { today } = state.data;
  const now = today < first ? 0 : today > last ? total + 1 : +today.slice(8);
  const crosses = (i) => i.start && i.start <= last && i.end >= first, byEnd = (a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : a.start < b.start ? -1 : 1);
  const rows = allPlans(state.data).flatMap((p) => p.items.filter(crosses).map((i) => [p, i])).sort(([, a], [, b]) => byEnd(a, b));
  if (!rows.length) return "";
  const ending = rows.filter(([, i]) => i.end <= last).length;
  const startOf = (i) => (i.start < first ? 0 : +i.start.slice(8) - 1);
  // `subs`: os subitens do item; `parent`: o item do subitem, que alinha o nome dele
  const row = ([p, i], subs, parent) => {
    const sub = !!parent, open = !sub && state.item === i.id, from = startOf(i), ends = i.end <= last, to = ends ? +i.end.slice(8) : total;
    const done = i.status === "done", left = daysBetween(today, i.end), late = !done && left < 0;
    const text = done ? "Concluído" : late ? "Prazo passou" : left > 1 ? `Faltam ${left} dias` : left ? "Falta 1 dia" : "Termina hoje";
    const until = Math.max(from, Math.min(to - (ends ? 0.5 : 0), done ? total : now - 0.5));
    const origin = !sub && p.year && p.year !== state.year ? `<em>de ${p.year}</em>` : "";  // item de outro ano que passa por este
    const act = `data-a="${sub ? "sub" : "open-item"}" data-v="${i.id}"`;
    const more = sub ? "" : itemHours(state.data, i.id) + origin + (open ? `<button class="ed" data-a="item" data-v="${i.id}" aria-label="Editar ${esc(i.title)}">Editar</button>` : subs.length ? `<em>${plural(subs.length, "subitem", "subitens")}</em>` : "");
    return `<div ${act} title="${esc(i.title)}: ${shortPeriod(i, state.year)}, ${PLAN_STATUS[i.status]}" class="${sub ? "su" : `it ${open ? "op" : ""}`} s-${i.status} ${done ? "dn" : ""} ${late ? "lt" : ""} ${ends ? "fi" : "go2"}" style="--f:${from};--t:${to};--p:${until};--k:${p.color};--at:${sub ? startOf(parent) : from}"><span class="nm">${sub ? "" : "<i></i>"}<button ${act} ${subs.length ? `aria-expanded="${open}"` : ""}><b>${esc(i.title)}</b></button>${more}</span><small>${text}${
      ends ? "" : `<em>${late ? " em " : done ? ", prazo " : ", até "}${shortDate(i.end, state.year)}</em>`}</small><u></u><u class="pa"></u><var>${ends ? to : '<svg viewBox="0 0 8 12" width="8" height="12" aria-hidden="true"><path d="M1.5 1.5 6.5 6l-5 4.5"/></svg>'}</var></div>`;
  };
  const group = ([p, i]) => {
    const subs = i.subitems.filter(crosses).sort(byEnd), line = (s) => row([p, { ...s, status: s.done ? "done" : i.status === "done" ? "todo" : i.status }], [], i);
    return row([p, i], subs) + (state.item === i.id && subs.length ? `<div class="kd">${subs.map(line).join("")}</div>` : "");
  };
  return `<section class="pms" style="--n:${total}"><header><h4>Planos</h4><span>${rows.length} em curso${ending ? `, ${ending} ${ending > 1 ? "terminam" : "termina"} neste mês` : ""}</span></header>${rows.map(group).join("")}${now > 0 && now <= total ? `<s style="--p:${now - 0.5}"></s>` : ""}</section>`;
}

const inkOn = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 > 125 ? "#111" : "#fff"; };

function monthRuler(state, key) {
  const [year, month] = split(key), total = daysInMonth(year, month), first = iso(year, month, 1), last = iso(year, month, total);
  const { today, holidays } = state.data, months = yearMonths(state), at = months.indexOf(key), marks = monthMarks(year, month, context(state));
  const isNow = today >= first && today <= last, passed = today < first ? 0 : today > last ? total : +today.slice(8), left = total - passed, starts = daysBetween(today, first);
  const arrow = (to, sign, label) => (to ? `<button class="ar0" data-a="month" data-v="${to}" aria-label="${label}">${sign}</button>` : `<span class="ar0 of" aria-hidden="true">${sign}</span>`);
  const status = isNow ? (left ? `<strong>${remaining(left)}</strong><span>${businessDays(addDays(today, 1), last, holidays)} úteis</span>` : "<strong>Último dia do mês</strong>")
    : today > last ? "<span>Mês encerrado</span>" : `<strong>${starts === 1 ? "Começa amanhã" : `Começa em ${starts} dias`}</strong>`;
  const day = (m) => {
    const h = dayHours(state.data, m.iso), label = esc(dayLabel(m.iso, dayInfo(state, m.iso).names)) + (h ? `. ${h.text} no Ponto` : "");
    const mark = m.event ? "e" : m.holiday ? "o" : m.weekend ? "k0" : m.work ? "t" : "";
    const colors = m.event ? dayColors(state, m).reverse() : [], n = colors.length;
    const stripes = n > 1 ? `;--cs:linear-gradient(${colors.map((c, i) => `${c} ${(i / n * 100).toFixed(2)}% ${((i + 1) / n * 100).toFixed(2)}%`).join(",")})` : "";
    return `<button class="${dayClass(m)}" data-d="${m.iso}" ${m.event ? `style="--c:${typeColor(state, m.event.type_id)}${stripes}"` : ""} title="${label}" aria-label="${label}"><span>${m.day}</span><small>${INITIALS[(marks.indexOf(m) + weekday(first)) % 7]}</small><i class="mk ${mark}"></i>${h ? `<em class="${h.met ? "ps" : ""}">${h.text}</em>` : ""}</button>`;
  };
  const hours = monthHours(state.data, first, last);
  const rows = rulerRows(state.events, year, month), bars = rows.map(({ event: e, from, to, style }, i) => {
    const color = typeColor(state, e.type_id), attrs = `data-h="${e.id}" data-a="event" data-v="${e.id}"`, width = to - from + 1;
    if (style === "bar") return `<button class="lb" style="grid-column:${from}/${to + 1};grid-row:${i + 1};background:${color};color:${inkOn(color)}" title="${esc(e.title)}, ${period(e)}" ${attrs}>${esc(e.title)}${width > 7 ? `<small>${period(e)}</small>` : ""}</button>`;
    const leftSide = style === "tag-left";
    return `<button class="lb ou ${leftSide ? "nr" : ""}" style="--w:${width};grid-column:${leftSide ? `1/${to + 1}` : `${from}/${total + 1}`};grid-row:${i + 1};--c:${color}" ${attrs}><i></i>${esc(e.title)}<small>${period(e)}</small></button>`;
  }).join("");
  const official = holidays.filter((h) => between(h.date, { start: first, end: last }));
  const worked = state.data.work_periods.filter((w) => w.end >= first && w.start <= last)
    .reduce((n, w) => n + businessDays(w.start < first ? first : w.start, w.end > last ? last : w.end, holidays), 0);
  const totals = [["Dias úteis", businessDays(first, last, holidays)], ["Fim de semana", marks.filter((m) => m.weekend).length], ["Úteis de trabalho", worked], ["Feriados", official.filter((h) => h.kind === "holiday").length]];
  return `<section class="mp mx"><div class="tm"><div class="mt0">${arrow(months[at - 1], "‹", "Mês anterior")}<h2>${monthName(month)}${year === state.year ? "" : ` ${year}`}</h2>${arrow(months[at + 1], "›", "Próximo mês")}</div><p class="fm0">${status}</p></div>${
    progressLine(passed, total, Array.from({ length: total - 1 }, (_, i) => i + 1), isNow)}<div class="bm"><header class="bh"><h3>Dias e datas</h3><span>${plural(rows.length, "data", "datas")}</span><button class="lk" data-a="new" data-v="${firstDate(state, key)}">+ Data</button></header><div class="sr" tabindex="0" role="group" aria-label="Dias de ${monthName(month)}"><div class="st0${hours ? " wh" : ""}" style="--n:${total}">${marks.map(day).join("")}</div><div class="ln2" style="--n:${total}">${
    bars || '<p class="vz0" style="grid-column:1/-1">Nenhuma data neste mês. Clique num dia ou arraste sobre eles para incluir.</p>'}</div>${monthPlans(state, year, month)}</div>${hours}<div class="ft"><div class="sc">${totals.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join("")}</div><div class="ff"><h4>Feriados</h4>${
    official.map((h) => `<p class="fr"><i></i><b>${dayMonth(h.date)}</b><span>${esc(h.name)}</span></p>`).join("") || '<p class="vz0">Nenhum feriado.</p>'}</div></div></div></section>`;
}


export function yearHTML(state) {
  Object.assign(state, { events: visibleEvents(state), holidays: visibleHolidays(state), month: currentMonth(state) });
  return `${plansBox(state)}<section class="ar">${state.zoom ? zoomed(state, state.month) : `<div class="tw">${yearMonths(state).map((k) => wheel(state, k)).join("")}</div>`}${legend(state)}</section>${monthRuler(state, state.month)}`;
}

// ------------------------------------------------------------ depois de desenhar
/** Degradê entre as caixas e as rodas: só decorativo, atrás de tudo. */
export function paintBackdrop(root) {
  $(".px", root)?.remove();
  const box = $(".bx", root), title = $(".tm", root), section = $(".mp", root);
  if (!box || !title || !section) return;
  // a área cinza do mês começa em pixel inteiro
  section.style.removeProperty("margin-top");
  const top = section.getBoundingClientRect().top + scrollY, margin = parseFloat(getComputedStyle(section).marginTop);
  section.style.setProperty("margin-top", `${margin + Math.ceil(top) - top}px`, "important");
  const area = root.getBoundingClientRect(), y0 = box.getBoundingClientRect().bottom, gap = title.getBoundingClientRect().top - y0, height = title.getBoundingClientRect().bottom - y0 + 8;
  const width = Math.max(document.documentElement.clientWidth, $(".wrap").offsetWidth), k = Math.max(2, devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  canvas.className = "px"; canvas.setAttribute("aria-hidden", "true");
  canvas.width = Math.round(width * k); canvas.height = Math.round(height * k);
  canvas.style.cssText = `left:${-area.left - scrollX}px;top:${y0 - area.top}px;width:${width}px;height:${height}px`;
  root.prepend(canvas);
  const g = canvas.getContext("2d");
  g.scale(canvas.width / width, k);
  const fade = (a, b) => {
    const q = g.createLinearGradient(0, a, 0, b);
    for (let i = 0; i <= 8; i++) { const e = i / 8; q.addColorStop(e, `rgba(241,240,234,${1 - e * e * (3 - 2 * e)})`); }
    g.fillStyle = q; g.fillRect(0, Math.min(a, b), width, Math.abs(b - a));
  };
  fade(0, width < 640 ? 90 : 130); fade(gap, gap - 46);
  g.fillStyle = "#f1f0ea"; g.fillRect(0, gap, width, height - gap);
}

/** No celular a régua abre no dia de hoje. */
export function scrollToToday(root) {
  const ruler = $(".sr", root), now = ruler && $(".now", ruler);
  if (now) ruler.scrollLeft = now.offsetLeft - ruler.clientWidth / 2;
}

/** Onde termina o topo fixo: dali para cima o conteúdo fica escondido. */
const topEdge = () => Math.max(0, $(".fld")?.getBoundingClientRect().bottom ?? 0);

export function showMonth(root) {
  const el = $(".mp", root); if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.bottom > innerHeight || r.top < topEdge()) el.scrollIntoView({ block: r.height < innerHeight - topEdge() - 20 ? "end" : "start", behavior: reducedMotion() ? "auto" : "smooth" });
}

/** Marca um período nas rodas e na régua; sem datas, limpa. */
export function paintRange(root, a, b) {
  const inside = (d) => !!a && d >= a && d <= b;
  $$(".d", root).forEach((el) => {
    const on = inside(el.dataset.d);
    el.classList.toggle("s", on); el.classList.toggle("s0", on && el.dataset.d === a); el.classList.toggle("s1", on && el.dataset.d === b);
  });
  $$(".dd", root).forEach((el) => el.classList.toggle("sx", inside(el.dataset.s)));
  $$(".v .sb, .v .cs", root).forEach((el) => el.remove());
  if (!a) return;
  const count = daysBetween(a, b) + 1, svg = (name) => document.createElementNS("http://www.w3.org/2000/svg", name);
  $$(".v", root).forEach((v) => {
    const days = $$(".d", v), picked = days.filter((d) => inside(d.dataset.d));
    if (!picked.length) return;
    const n = days.length, from = days.indexOf(picked[0]), band = svg("path"), text = svg("g");
    band.setAttribute("class", "sb");
    band.setAttribute("d", ring(68, 117, from / n, Math.min(from + picked.length, from + n - 0.01) / n));
    v.prepend(band);
    text.setAttribute("class", "cs");
    text.innerHTML = `<circle r="63"/><text class="mt" y="-8">${plural(count, "dia", "dias")}</text><text class="n0" y="16">${count === 1 ? dayMonth(a) : `${dayMonth(a)} a ${dayMonth(b)}`}</text>`;
    v.append(text);
  });
}

const play = (el, frames, options) => { if (el && !reducedMotion()) el.animate(frames, options); };

/** Troca as doze rodas pela roda de um mês, que cresce de onde estava. */
export function openZoom(root, state, key, redraw, fromKeyboard) {
  const before = $(`.tw:not(.bw) .sg[data-v="${key}"]`, root)?.closest("svg").getBoundingClientRect();
  state.month = key; state.zoom = true; redraw();
  const big = $(".bw .v", root), after = big.getBoundingClientRect();
  if (before) {
    big.style.transformOrigin = "0 0";
    play(big, [{ transform: `translate(${before.left - after.left}px,${before.top - after.top}px) scale(${before.width / after.width})` }, { transform: "none" }], { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" });
    play($(".cr", root), [{ opacity: 0, transform: "translateX(16px)" }, { opacity: 0, offset: 0.3 }, { opacity: 1, transform: "none" }], { duration: 420, easing: "ease-out" });
  }
  if (after.top < topEdge() || after.bottom > innerHeight) $(".bw", root).scrollIntoView({ block: after.height < innerHeight - topEdge() - 40 ? "center" : "start" });
  if (fromKeyboard) $(".bk0", root).focus({ preventScroll: true });
}

export function closeZoom(root, state, redraw) {
  state.zoom = false; redraw();
  play($(".tw", root), [{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
  $(".sg.on", root)?.focus({ preventScroll: true });
}

/** Cliques, dois cliques, arraste e destaque nas rodas e na régua. Devolve a função que desliga tudo. */
export function yearGestures(root, state, { redraw, onDay, onRange }) {
  const ctrl = new AbortController(), on = (name, fn, options) => addEventListener(name, fn, { signal: ctrl.signal, ...options });
  const dialogOpen = () => !!$("dialog[open]"), active = (e) => root.contains(e.target) && state.screen === "ano";
  let drag = null, dragged = false, waiting = null;
  const select = (key) => { state.month = key; redraw(); $(".sg.on", root)?.focus({ preventScroll: true }); showMonth(root); };
  const back = () => closeZoom(root, state, redraw), order = (a, b) => (a < b ? [a, b] : [b, a]);

  on("pointerdown", (e) => {
    dragged = false;
    const day = active(e) && e.target.closest(".d");
    if (day && e.pointerType === "mouse" && !e.button) { drag = [day.dataset.d, day.dataset.d]; paintRange(root, ...drag); e.preventDefault(); }
  });
  on("pointerover", (e) => {
    if (state.screen !== "ano" || !e.target.closest) return;
    const day = root.contains(e.target) && e.target.closest(".d");
    if (drag && day) { drag[1] = day.dataset.d; paintRange(root, ...order(...drag)); }
    // a linha da data destaca os dias, e o dia da roda grande destaca a linha
    const row = root.contains(e.target) && e.target.closest("[data-h]"), event = row && eventOf(state.data.events, row.dataset.h, state.month);
    $$(".d.hi", root).forEach((d) => event && between(d.dataset.d, event) || d.classList.remove("hi"));
    if (event) $$(".d", root).forEach((d) => between(d.dataset.d, event) && d.classList.add("hi"));
    const over = day && day.closest(".bw") ? day.dataset.d : "";
    $$(".cr [data-h]", root).forEach((b) => { const x = eventOf(state.data.events, b.dataset.h, state.month); b.classList.toggle("hv", !!over && between(over, x)); });
  });
  on("pointerup", () => {
    if (!drag) return;
    const [a, b] = order(...drag); drag = null;
    if (a === b) return paintRange(root);
    dragged = true;
    setTimeout(() => { dragged = false; onRange(a, b); paintRange(root, a, b); });
  });
  on("pointercancel", () => { if (drag) { drag = null; paintRange(root); } });
  // um clique espera 300 ms pelo segundo, que abre ou fecha o mês ampliado
  on("click", (e) => {
    const svg = active(e) && e.target.closest(".tw .v");
    if (!svg) { const day = active(e) && e.target.closest(".d"); if (day && !dragged) { onDay(day.dataset.d); paintRange(root, day.dataset.d, day.dataset.d); } return; }
    if (dragged || !e.detail) return;
    const key = $(".sg", svg).dataset.v, day = e.target.closest(".d")?.dataset.d, center = e.target.closest(".sg");
    if (waiting) clearTimeout(waiting.timer);
    if (waiting?.key === key) { waiting = null; return state.zoom ? back() : openZoom(root, state, key, redraw); }
    if (center && !state.zoom) { state.month = key; redraw(); }
    waiting = { key, timer: setTimeout(() => {
      waiting = null;
      if (day) { onDay(day); paintRange(root, day, day); } else if (center && !state.zoom) select(key);
    }, 300) };
  });
  on("keydown", (e) => {
    if (state.screen !== "ano") return;
    if ((e.key === "Enter" || e.key === " ") && active(e) && e.target.matches(".sg")) {
      e.preventDefault();
      const key = e.target.dataset.v;
      if (state.zoom) back(); else if (key === state.month) openZoom(root, state, key, redraw, true); else select(key);
    } else if (e.key === "Escape" && state.zoom && !dialogOpen()) back();
  });
  let timer;
  on("resize", () => { clearTimeout(timer); timer = setTimeout(() => state.screen === "ano" && paintBackdrop(root), 80); });
  document.fonts?.ready.then(() => state.screen === "ano" && !ctrl.signal.aborted && paintBackdrop(root));
  return { stop: () => { ctrl.abort(); clearTimeout(waiting?.timer); clearTimeout(timer); }, select, back };
}
