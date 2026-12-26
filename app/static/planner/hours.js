/* Horas do Ponto dentro do Planner. `data.ponto` = { targets: metas de segunda a domingo, em minutos,
   days: { "AAAA-MM-DD": [segundos trabalhados, segundos da meta] }, missing: dias em que falta o fim da jornada }; vazio para quem não usa o Ponto. */
import { fromNumber, toNumber, weekday } from "./calendar.js";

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
