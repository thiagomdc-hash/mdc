/* Horas do Ponto dentro do Planner. `data.ponto` = { targets: metas de segunda a domingo, em minutos,
   days: { "AAAA-MM-DD": [segundos trabalhados, segundos da meta] }, missing: dias em que falta o fim da jornada }; vazio para quem não usa o Ponto. */
import { MONTHS, capitalize, fromNumber, monthName, toNumber, weekday } from "./calendar.js";
import { esc } from "./dom.js";

/** "8:24"; com sinal, "+2:35". Corta os segundos, como o Ponto. */
export const hm = (seconds, signed = false) => {
  const m = Math.trunc(seconds / 60), abs = Math.abs(m);
  return `${m < 0 ? "-" : signed ? "+" : ""}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
};

/** Horas do dia, ou nada se não houve trabalho. `met`: bateu a meta. */
export const dayHours = ({ ponto }, date) => {
  const [worked, target] = ponto?.days[date] || [0, 0];
  return worked ? { text: hm(worked), met: worked >= target } : null;
};

/** Barra do mês: as horas feitas, com um traço na meta até hoje. */
export function monthHours({ ponto, today }, first, last) {
  let worked = 0, due = 0, all = 0;
  for (const [date, [w, t]] of Object.entries(ponto?.days || {})) {
    if (date < first || date > last) continue;
    worked += w; all += t;
    if (date <= today) due += t;
  }
  const open = (ponto?.missing || []).filter((d) => d >= first && d <= last).length;
  if (!worked && !open) return "";
  const full = Math.max(worked, all, 1), percent = (v) => `${+((v / full) * 100).toFixed(2)}%`, balance = worked - due;
  return `<section class="hb"><header><h4>Ponto</h4><span class="${balance < 0 ? "ng" : "ps"}">${hm(balance, true)} no mês</span><a class="lk" href="#/reports/${first.slice(0, 7)}">Ver no Ponto</a></header><div class="hl" aria-hidden="true"><i style="width:${percent(worked)}"></i>${
    due ? `<u style="left:${percent(due)}"></u>` : ""}</div><p style="--m:${percent(due)}"><span><b>${hm(worked)}</b> trabalhadas</span>${due ? `<span>${last > today ? "Meta até hoje" : "Meta do mês"}, ${hm(due)}</span>` : ""}</p>${open ? `<p><span>Falta o fim de ${open} dia${open > 1 ? "s" : ""}, fora desta conta</span></p>` : ""}</section>`;
}

/** Quanto sai da meta se os dias de `start` a `end` virarem folga. */
export function targetIn({ ponto, holidays }, start, end) {
  const off = new Set(holidays.filter((h) => h.kind === "holiday").map((h) => h.date));
  let days = 0, minutes = 0;
  for (let n = toNumber(start), stop = Math.min(toNumber(end), n + 3660); n <= stop; n++) {
    const date = fromNumber(n), target = off.has(date) ? 0 : ponto?.targets[(weekday(date) + 6) % 7] || 0;
    if (target) { days++; minutes += target; }
  }
  return { days, minutes };
}

/** Horas somadas num plano desde o começo: as da empresa e, à parte, as pessoais. */
export const itemHours = ({ ponto }, id) => {
  const [company, personal] = ponto?.plans?.[id] || [0, 0];
  return [company >= 60 && hm(company), personal >= 60 && `${hm(personal)} pessoal`].filter(Boolean).map((t) => `<em>${t}</em>`).join("");
};

/** No cartão do Quadro: o total desde o começo. */
export const cardHours = ({ ponto }, id) => {
  const [company, personal] = ponto?.plans?.[id] || [0, 0];
  const t = [company >= 60 && `${hm(company)} no Ponto`, personal >= 60 && `${hm(personal)} pessoal`].filter(Boolean).join(", ");
  return t && `<small class="kh">${t}</small>`;
};

const SPANS = { week: "Semana", month: "Mês", year: "Ano" };
function spanLabel(key, { today, start, end }, year) {
  if (key === "month") return `${monthName(+today.slice(5, 7))} de ${today.slice(0, 4)}`;
  if (key === "year") return start.slice(5) === "01-01" ? `${year}` : `${capitalize(MONTHS[+start.slice(5, 7) - 1])} de ${start.slice(0, 4)} a ${MONTHS[+end.slice(5, 7) - 1]} de ${end.slice(0, 4)}`;
  const n = toNumber(today), a = fromNumber(n - ((weekday(today) + 6) % 7)), b = fromNumber(toNumber(a) + 6), m = (d) => MONTHS[+d.slice(5, 7) - 1];
  return `${+a.slice(8)}${a.slice(5, 7) === b.slice(5, 7) ? "" : ` de ${m(a)}`} a ${+b.slice(8)} de ${m(b)}`;
}
/** Visão Horas: o que foi apontado no Ponto, por plano. `chosen`: categoria escolhida no filtro. */
export function hoursHTML({ data, year, span = "month" }, chosen) {
  const inYear = data.today >= data.start && data.today <= data.end, keys = inYear ? Object.keys(SPANS) : ["year"], key = keys.includes(span) ? span : "year";
  const list = (data.ponto?.work?.[key] || []).filter((p) => !chosen || p.category === chosen.name), known = new Set(data.plans.flatMap((p) => p.items.map((i) => i.id)));
  const part = (own, label) => {
    const rows = list.filter((p) => p.personal === own), total = rows.reduce((n, p) => n + p.seconds, 0); if (!total) return "";
    return `<section><header><h3>${label}</h3><b>${hm(total)}</b></header>${rows.map((p) => {
      const pc = Math.round(p.seconds / total * 100), name = esc(p.title || "Sem plano");
      return `<div class="pr"><i style="--c:${p.color || "transparent"}" class="${p.color ? "" : "no"}"></i><span>${known.has(p.item_id) ? `<button data-a="item" data-v="${p.item_id}">${name}</button>` : `<b>${name}</b>`}${p.category ? `<small>${esc(p.category)}</small>` : ""}</span><u aria-hidden="true"><s style="width:${pc}%"></s></u><em>${hm(p.seconds)}</em><small>${pc}%</small></div>`;
    }).join("")}</section>`;
  };
  return `<div class="ph"><header class="ph-h"><h3>${spanLabel(key, data, year)}</h3><nav class="kt" aria-label="Período">${keys.map((k) => `<button data-a="span" data-v="${k}" aria-pressed="${k === key}">${SPANS[k]}</button>`).join("")}</nav></header>${
    list.length ? `<div class="ph-g">${part(false, "Trabalho")}${part(true, "Pessoal")}</div>` : '<p class="mut">Nenhuma hora apontada neste período. No Ponto, escolha o plano em “Trabalhando em”.</p>'}</div>`;
}
