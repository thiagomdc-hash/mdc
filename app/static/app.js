/* Orbita — PWA (JS vanilla, sem build) */
"use strict";

// ---------------------------------------------------------------- helpers
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const hms = (sec, signed = false) => {
  const s = Math.round(sec), a = Math.abs(s);
  const sign = s < 0 ? "-" : signed ? "+" : "";
  return `${sign}${pad(Math.floor(a / 3600))}:${pad(Math.floor((a % 3600) / 60))}:${pad(a % 60)}`;
};
const hm = (sec, signed = false) => {
  const m = Math.trunc(sec / 60), a = Math.abs(m);
  return `${m < 0 ? "-" : signed ? "+" : ""}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
};
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmtClock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WD = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const WD3 = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WD_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const vibrate = (ms = 12) => navigator.vibrate && navigator.vibrate(ms);
const longDate = (d) => `${WD[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`;

const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  play: icon('<path d="M8.5 5.5v13l10-6.5z" fill="currentColor"/>'),
  pause: icon('<path d="M9 6v12M15 6v12"/>'),
  stop: icon('<rect x="7" y="7" width="10" height="10" fill="currentColor"/>'),
  left: icon('<path d="m14.5 18-6-6 6-6"/>'),
  right: icon('<path d="m9.5 18 6-6-6-6"/>'),
  gear: icon('<path d="M10.2 4.9L10.5 2.3L13.5 2.3L13.8 4.9L15.8 5.7L17.8 4.1L19.9 6.2L18.3 8.2L19.1 10.2L21.7 10.5L21.7 13.5L19.1 13.8L18.3 15.8L19.9 17.8L17.8 19.9L15.8 18.3L13.8 19.1L13.5 21.7L10.5 21.7L10.2 19.1L8.2 18.3L6.2 19.9L4.1 17.8L5.7 15.8L4.9 13.8L2.3 13.5L2.3 10.5L4.9 10.2L5.7 8.2L4.1 6.2L6.2 4.1L8.2 5.7Z"/><circle class="c3" cx="12" cy="12" r="3"/>'),
  refresh: icon('<path d="M19 7.1A8.6 8.6 0 0 0 4 15.2M19.3 3.6 19 7.1l-3.5-.3M5 16.9A8.6 8.6 0 0 0 20 8.8M4.7 20.4l.3-3.5 3.5.3"/>'),
  plus: icon('<path d="M12 6v12M6 12h12"/>'),
};
const EV_LABEL = { start: "Início", pause: "Pausa", resume: "Retorno", stop: "Fim" };
const APP_VERSION = "1.7.29";  // igual a APP_VERSION em main.py

const ST_LABEL = { idle: "Fora da jornada", working: "Trabalhando", paused: "Em pausa", closed: "Jornada encerrada" };

// ---------------------------------------------------------------- state
const S = {
  day: null, settings: null, holidays: [], pending: [], conflicts: [], offline: !navigator.onLine,
  syncing: null, syncAgain: false, ticker: null, poller: null, busy: false, bank: null,
  rep: { mode: "week", anchor: new Date(), tag: "" },
  pendingAction: new URLSearchParams(location.search).get("action") || sessionStorage.getItem("ponto-action"),
  authError: new URLSearchParams(location.search).get("auth_error"),
  owner: localStorage.getItem("ponto-conta"),  // conta em uso neste aparelho
  authCfg: null, options: [], sug: [], agenda: null, agendaAt: 0,  // sugestões dos agentes esperando aprovação
};

// ---------------------------------------------------------------- api
class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const ACCOUNT = "ponto-conta", RELOGIN = "ponto-entrada";  // RELOGIN: "1", passou pela tela de entrada; "2", alguém entrou por ela
const CACHE_KEY = (path) => `ponto-cache:${path}`;
async function api(path, opts = {}) {
  const init = { credentials: "same-origin", headers: {}, ...opts };
  const isGet = !opts.method || opts.method === "GET";
  if (opts.body && typeof opts.body !== "string") { init.body = JSON.stringify(opts.body); init.headers["Content-Type"] = "application/json"; }
  // Sinal fraco costuma "pendurar" a conexão em vez de falhar: sem limite de tempo o app
  // ficaria esperando para sempre. Estourado o prazo, vale como sem internet.
  const cachedCopy = isGet && localStorage.getItem(CACHE_KEY(path));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cachedCopy ? 5000 : 12000);
  init.signal = ctrl.signal;
  let r;
  try {
    r = await fetch(path, init);
  } catch {
    clearTimeout(timer);
    // sem internet: leituras usam a última cópia guardada; alterações não são possíveis
    setOffline(true);
    if (cachedCopy) return JSON.parse(cachedCopy);
    throw new ApiError(0, isGet ? "Sem conexão e sem dados guardados neste aparelho." : "Sem conexão: essa alteração precisa de internet.");
  }
  clearTimeout(timer);
  setOffline(false);
  if (r.status === 401) { renderLogin(); throw new ApiError(401, "Não autenticado"); }
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  if (!r.ok) {
    let msg = data?.detail ?? `Erro ${r.status}`;
    if (Array.isArray(msg)) msg = msg.map((d) => d.msg).join("; ");
    throw new ApiError(r.status, msg);
  }
  if (isGet) { try { localStorage.setItem(CACHE_KEY(path), JSON.stringify(data)); } catch { /* cota cheia: ignora */ } }
  return data;
}

/** As cópias deste aparelho são da conta que saiu: não podem aparecer para outra. A fila fica: cada marcação leva a conta dela. */
function dropCopies() {
  Object.keys(localStorage).filter((k) => k.startsWith("ponto-cache:")).forEach((k) => localStorage.removeItem(k));
  forget();
}
function forget() {
  Object.assign(S, { day: null, settings: null, conflicts: [], bank: null, sug: [], agenda: null, agendaAt: 0, options: [] });
}
/** A conta deste aparelho passa a ser `owner`; se era outra, as cópias dela saem. */
function setAccount(owner) {
  if (S.owner && S.owner !== owner) dropCopies();
  S.owner = owner;
  localStorage.setItem(ACCOUNT, owner); localStorage.removeItem(RELOGIN);
}
/** O servidor respondeu por outra conta: abre de novo a tela, agora com ela. */
function otherAccount(owner) {
  if (!owner || owner === S.owner) return false;
  const had = S.owner;
  setAccount(owner);
  if (!had) return false;
  toast("Outra conta entrou neste aparelho. Confira antes de marcar.", true);
  route();
  return true;
}
/** Entrou, mas a rede não deixou saber quem: sem isso, a marcação poderia ir para a conta de antes. */
function renderWho() {
  stopTimers();
  $("#root").innerHTML = `<div class="login"><div class="box"><img class="logo" src="/icons/logo.svg" alt="">
    <h1>Falta conferir a conta</h1><p>A conexão caiu logo depois da entrada. Assim que ela voltar, o Orbita abre na sua conta.</p>
    <button class="btn go" id="who-retry">Tentar de novo</button></div></div>`;
  $("#who-retry").onclick = () => route();
  clearTimeout(renderWho.again); renderWho.again = setTimeout(() => $("#who-retry") && route(), 5000);
}
/** Depois de passar pela tela de entrada, confere quem entrou antes de mostrar ou marcar qualquer coisa. */
async function checkAccount() {
  if (S.owner && !localStorage.getItem(RELOGIN)) return true;
  let me;
  const unsure = () => { if (localStorage.getItem(RELOGIN) !== "2") return true; renderWho(); return false; };  // ninguém entrou de novo: segue a última conta
  try { const r = await fetch("/api/me", { credentials: "same-origin", signal: AbortSignal.timeout(5000) }); if (r.status === 401) { renderLogin(); return false; } if (!r.ok) return unsure(); me = await r.json(); } catch { return unsure(); }
  setAccount(me.owner);
  return true;
}

function setOffline(v) {
  if (S.offline === v) return;
  S.offline = v;
  updateSyncPill();
}

/** Aviso curto; com `undo`, ganha o botão "Desfazer" e fica mais tempo. */
function toast(msg, err = false, undo = null) {
  const t = $("#toast");
  t.textContent = msg; t.className = err ? "err" : ""; t.hidden = false;
  if (undo) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: "Desfazer" });
    b.onclick = () => { t.hidden = true; undo(); };
    t.append(b);
  }
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), undo ? 6000 : 2600);
}
const fail = (e) => { if (e.status !== 401) toast(e.message || "Algo deu errado", true); };

// ---------------------------------------------------------------- shell
/* O menu, igual no computador (no cabeçalho) e no celular (embaixo): rota, endereço e nome. */
const MENU = [["home", "#/", "Ponto"], ["reports", "#/reports", "Relatórios"], ["ano", "#/ano", "Ano"], ["planos", "#/planos", "Planos"], ["agenda", "#/agenda", "Agenda"]];
const PLANNER = ["ano", "planos", "agenda"];
// c1, c2 e c3 são as partes que ganham as cores do símbolo na tela aberta (ver o CSS)
const MENU_ICONS = {
  home: '<path class="c1" stroke="none" d="M12 12V6.2a5.8 5.8 0 0 1 5.02 8.7z"/><circle cx="12" cy="12" r="9"/><path d="M12 6.2V12l3.7 2.14M12 3v1M21 12h-1M12 21v-1M3 12h1"/>',
  reports: '<path class="c3" d="M4 20.5V14h4v6.5"/><path class="c2" d="M10 20.5V9h4v11.5"/><path class="c1" d="M16 20.5V4h4v16.5"/><path d="M2.5 20.5h19"/>',
  ano: '<circle class="c3" cx="12" cy="12" r="4.8"/><path d="M12 2v2.4M12 19.6V22M2 12h2.4M19.6 12H22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M19.1 4.9l-1.7 1.7M6.6 17.4l-1.7 1.7"/>',
  planos: '<path class="c1" d="M3 4h10v4H3z"/><path class="c2" d="M8 10h13v4H8z"/><path class="c3" d="M5 16h8v4H5z"/>',
  agenda: '<path d="M4 5.5h16v15H4z"/><path class="c2" d="M4 5.5h16V10H4z"/><path class="c1" d="M13 13h4v4.2h-4z"/><path d="M8.3 3v4.2M15.7 3v4.2"/>',
};

/** Moldura das telas. `route` é a aba acesa; `line`, a linha do dia; `add`, o botão da direita. */
function shell(content, route, { title = "", line = "", add = "", settings = "#/settings" } = {}) {
  const planner = PLANNER.includes(route), step = route === "agenda" ? ["Semana anterior", "Próxima semana"] : ["Ano anterior", "Próximo ano"];
  document.documentElement.classList.toggle("ispt", !planner);
  const menu = MENU.map(([id, href, name]) => `<a href="${href}" ${id === route ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[id]}</svg><span>${name}</span></a>`).join("");
  if (!planner) document.title = "Orbita";
  const focused = document.activeElement?.id;
  $("#root").innerHTML = `
    <div class="wrap"><div class="fld">
      <header class="row"><img class="mk-o" src="/icons/logo-small.svg" alt="" width="28" height="28">${planner ? `<button class="btn sq" data-a="year" data-v="-1" aria-label="${step[0]}">‹</button>` : ""}<h1 id="yl">${title}</h1>${planner ? `<button class="btn sq" data-a="year" data-v="1" aria-label="${step[1]}">›</button>` : ""}<span class="grow"></span>
        <nav class="tabs" id="tabs" aria-label="Menu">${menu}</nav><span class="grow"></span>
        ${sugHTML()}<button class="gr" id="upd" aria-label="Atualizar" title="Atualizar">${I.refresh}</button>${planner ? `<button class="gr" data-a="settings" aria-label="Ajustes" title="Ajustes">${I.gear}</button>` : `<a class="gr" href="${settings}" ${route === "settings" ? 'aria-current="page"' : ""} aria-label="Ajustes" title="Ajustes">${I.gear}</a>`}${add}</header>
      <div id="hd">${line}</div>
    </div><main id="v">${content}</main></div>
    <nav id="pb" aria-label="Menu"><div>${menu}</div></nav>`;
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}
/** Faixa de título e conteúdo das telas do Ponto. */
const area = (head, body, attrs = "") => `<section class="bx kx" ${attrs}><header class="bh">${head}</header>${body}</section><div class="kz"></div>`;
/** Botão preto do cabeçalho: com o nome no computador, só o + no celular. */
const addButton = (attrs, name) => `<button class="btn go ad" ${attrs} title="Adicionar ${name.toLowerCase()}">${I.plus}<span>+ ${name}</span></button>`;
const ADD = addButton('id="add-ev"', "Marcação");

// ---------------------------------------------------------------- linha do dia
const clock = (ms) => fmtClock(new Date(ms + 59000));  // para cima, como o que falta
function lineHTML(p, now = new Date()) {
  if (typeof dayLine !== "function") return "";  // arquivo não chegou: a linha some, as marcações continuam
  if (forgotten(p)) now = new Date(tsMs(p.last_event.ts));
  const l = dayLine(p, now), today = p.work_date === isoDate(now);
  if (l.state === "empty") return `<div class="tl solo"><div class="te"><span>Nenhuma marcação ${today ? "hoje" : "neste dia"}</span></div><div class="ln0 dl0"></div></div>`;
  const worked = computeLocal(p.events, now.getTime()).worked, extra = hm(worked - p.target_minutes * 60, true);
  const [strong, side] = forgotten(p) ? ["Ficou aberta", "informe o fim"] : {
    closed: ["Dia encerrado", fmtClock(new Date(l.end))], free: ["Dia sem meta", "tudo conta como extra"], done: [`Meta cumprida, ${extra}`, "pode ir embora"],
  }[l.state] || [`Faltam ${hm(l.left * 60)}`, `saída às ${clock(l.end)}`];
  const pc = (n) => `${n.toFixed(1)}%`;
  return `<div class="tl solo"><div class="te"><span>${hm(worked)} desde ${fmtClock(new Date(l.start))}</span><p><strong>${strong}</strong><span>${side}</span></p></div>
    <div class="ln0 dl0"><i style="left:${pc(l.now)}"></i>${l.hours.map((h) => `<u class="${h.past ? "z" : ""}" style="left:${pc(h.at)}"></u>`).join("")}${l.pauses.map((g) => `<em class="${g.away ? "aw" : ""}" style="left:${pc(g.from)};width:${pc(g.to - g.from)}"></em>`).join("")}<b style="left:max(10px,${pc(l.now)})"></b></div></div>`;
}
function paintLine() {
  const el = $("#hd"); if (!el || !S.day && !S.pending.length) return;
  const html = lineHTML(viewDay());
  if (paintLine.el !== el || paintLine.html !== html) el.innerHTML = html;
  paintLine.el = el; paintLine.html = html;
}
/** Fora de Hoje, a linha continua andando. */
function watchLine() {
  const copy = localStorage.getItem(CACHE_KEY("/api/status?full=1"));
  if (!S.day && copy) S.day = JSON.parse(copy);
  if (!S.day) loadToday().then(paintLine).catch(() => {});
  paintLine();
  S.ticker = setInterval(paintLine, 1000);
}

// ---------------------------------------------------------------- planner (carregado só quando aberto)
let closePlanner = null, plannerTurn = 0;
function leavePlanner() { plannerTurn++; closePlanner?.(); closePlanner = null; }

const plannerCss = () => $("#planner-css") || new Promise((ok, no) => {
  const css = Object.assign(document.createElement("link"), { id: "planner-css", rel: "stylesheet", href: "/planner/planner.css", onload: ok });
  css.onerror = () => { css.remove(); no(new Error("estilo do Planner")); };
  document.head.append(css);
});

async function renderPlanner(screen) {
  stopTimers();
  const turn = ++plannerTurn;
  S.agendaAt = 0; // o que mudar na Agenda aparece ao voltar para o Ponto
  document.title = "Planner · Orbita";
  shell('<div class="be"><p class="mut">Abrindo…</p></div>', screen, {
    add: screen === "planos" ? addButton('data-a="new-plan"', "Categoria") : screen === "agenda" ? addButton('data-a="new-appt"', "Compromisso") : addButton('data-a="new"', "Data") });
  try {
    await plannerCss();
    const [{ mount }, me] = await Promise.all([import("/planner/planner.js"), api("/api/me")]);
    if (turn !== plannerTurn) return;
    const close = await mount($("#v"), { screen, me, app: { toast: plannerToast, expired: renderLogin } });
    if (turn === plannerTurn) closePlanner = close; else close();
  } catch (e) {
    if (turn !== plannerTurn || e.status === 401) return;
    console.error(e);
    $("#v").innerHTML = `<div class="be" role="alert"><p>Não foi possível abrir o Planner.</p><p class="mut">O Ponto continua funcionando. ${S.offline ? "Verifique a internet e tente de novo." : ""}</p><button class="btn go" id="planner-retry" style="margin-top:12px">Tentar de novo</button></div>`;
    // o navegador guarda a falha do import(): só uma página nova tenta de verdade
    $("#planner-retry").onclick = () => location.reload();
  }
}
const plannerToast = (msg, { error = false, undo } = {}) => toast(msg, error, undo);

// ---------------------------------------------------------------- sugestões dos agentes de IA
/** Aviso no topo: quantas sugestões esperam. Sem nenhuma, ele não aparece. */
const sugHTML = () => { const n = S.sug.length; return n ? `<button class="sg-b" id="sug" aria-label="${n} ${n > 1 ? "sugestões" : "sugestão"} para aprovar" title="Sugestões para aprovar"><i>${n}</i></button>` : ""; };
function paintSug() {
  $("#sug")?.remove();
  $("#upd")?.insertAdjacentHTML("beforebegin", sugHTML());
}
async function loadSug() {
  if (document.hidden || S.offline || $(".login")) return;
  try { S.sug = await api("/api/agents/suggestions"); } catch { return; }  // o aviso não atrapalha o resto do app
  if (!$("dialog[open] .sgi")) paintSug();
}
const whenText = (iso) => { const [day, time] = iso.split("T"); return day === isoDate(new Date()) ? `hoje às ${time.slice(0, 5)}` : day.split("-").reverse().join("/"); };
/** O que muda. Criação em uma linha; mudança com o antes riscado, um campo por linha. */
/** Textos longos ocupam a largura toda, embaixo dos botões. */
const sugLongHTML = (rows) => rows.filter((r) => r.block).map((r) => `<div class="sg-t"><small>${esc(r.label)}</small>${r.old == null ? "" : `<del>${esc(r.old)}</del>`}<p>${esc(r.new)}</p></div>`).join("");
function sugRowsHTML(all) {
  const rows = all.filter((r) => !r.block);
  if (!rows.length) return "";
  if (!rows.some((r) => r.old != null)) return `<small>${rows.map((r) => (r.label ? `${r.label.toLowerCase()}: ${esc(r.new)}` : esc(r.new))).join(", ")}</small>`;
  return rows.map((r) => `<small>${r.label}: <del>${esc(r.old)}</del> → ${esc(r.new)}</small>`).join("");
}
const SUG_STALE = { changed: "O item mudou depois desta sugestão. Recuse e peça de novo.", gone: "O item desta sugestão não existe mais. Recuse e peça de novo." };

function sugSheet() {
  const list = [...S.sug], agents = new Set(list.map((s) => s.agent)), many = list.length > 1;
  if (!list.length) return;
  const title = agents.size > 1 ? `${list.length} sugestões dos agentes` : `${esc(list[0].agent)} sugeriu ${many ? `${list.length} alterações` : "uma alteração"}`;
  sheet(title, `<p class="pt-n">Nada muda até você aprovar.</p>
    ${list.map((s) => `<div class="sgi" data-s="${s.id}"><span><small>${agents.size > 1 ? `${esc(s.agent)}: ` : ""}${esc(s.kind)}</small><b>${esc(s.title)}</b>${sugRowsHTML(s.rows)}${s.stale ? `<small class="err">${SUG_STALE[s.stale]}</small>` : ""}</span><span class="ac"><button type="button" class="pt-l" data-do="refuse">Recusar</button>${s.stale ? "" : '<button type="button" class="btn go" data-do="approve">Aprovar</button>'}</span>${sugLongHTML(s.rows)}</div>`).join("")}
    <div class="row sg-f">${many ? '<button type="button" class="btn" id="sg-all">Recusar todas</button>' : ""}<span class="grow"></span><button type="button" class="btn" data-close>Decidir depois</button>${list.filter((s) => !s.stale).length > 1 ? '<button type="button" class="btn go" id="sug-ok">Aprovar todas</button>' : ""}</div>`, (el) => {
    el.classList.add("sgd");
    const left = () => list.filter((s) => S.sug.includes(s));
    const decided = (ids) => {
      S.sug = S.sug.filter((s) => !ids.includes(s.id)); paintSug();
      if (left().length < 2) $("#sg-all", el)?.remove();
      if (left().filter((s) => !s.stale).length < 2) $("#sug-ok", el)?.remove();
      if (!left().length) $("[data-close]", el).textContent = "Fechar";
    };
    const show = (id, text, undo) => {
      const ac = $(`[data-s="${id}"] .ac`, el);
      ac.innerHTML = `<span class="r ${undo ? "ok" : ""}">${text}</span>${undo ? '<button type="button" class="pt-l" data-do="undo">Desfazer</button>' : ""}`;
    };
    const post = (path, body) => api(`/api/agents/suggestions/${path}`, { method: "POST", body });
    // o Planner aberto atrás da janela mostra o resultado na hora
    const refresh = async () => { if (closePlanner) (await import("/planner/planner.js")).refreshOpen(); };
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-do], #sg-all, #sug-ok"); if (!b) return;
      if (b.id === "sg-all") {
        if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Confirmar recusa"; return; }
        const ids = left().map((s) => s.id); b.disabled = true;
        try { await post("refuse", { ids }); ids.forEach((id) => show(id, "Recusada")); decided(ids); } catch (err) { b.disabled = false; $(".sg-f", el).insertAdjacentHTML("beforebegin", `<p class="err" role="alert">${esc(err.message)}</p>`); }
        return;
      }
      if (b.id === "sug-ok") {
        $$(".err[role]", el).forEach((x) => x.remove()); $$("button", el).forEach((x) => (x.disabled = true));
        try {
          const { approved, failed } = await post("approve", { ids: left().filter((s) => !s.stale).map((s) => s.id) });
          approved.forEach((id) => show(id, "Aprovada", true)); decided(approved);
          failed.forEach((f) => $(`[data-s="${f.id}"] span`, el).insertAdjacentHTML("beforeend", `<small class="err" role="alert">${esc(f.message)}</small>`));
          refresh();
        } catch (err) { $(".sg-f", el).insertAdjacentHTML("beforebegin", `<p class="err" role="alert">${esc(err.message)}</p>`); }
        $$("button", el).forEach((x) => (x.disabled = false)); $("[data-close]", el).focus();
        return;
      }
      const row = b.closest("[data-s]"), id = +row.dataset.s, act = b.dataset.do, buttons = $$("button", row);
      buttons.forEach((x) => (x.disabled = true)); $(".err[role]", row)?.remove();
      try {
        if (act === "refuse") await post("refuse", { ids: [id] }); else await post(`${id}/${act}`);
        show(id, { approve: "Aprovada", refuse: "Recusada", undo: "Desfeita" }[act], act === "approve");
        if (act !== "undo") decided([id]);
        if (act !== "refuse") refresh();
        ($("[data-do]", row) || $("[data-close]", el)).focus();
      } catch (err) {
        buttons.forEach((x) => (x.disabled = false));
        $("span", row).insertAdjacentHTML("beforeend", `<small class="err" role="alert">${esc(err.message)}</small>`);
      }
    });
    el.addEventListener("close", loadSug);
  });
}
async function historySheet(id, name) {
  let list;
  try { list = await api(`/api/agents/${id}/history`); } catch (e) { return fail(e); }
  const label = { approved: "Aprovada", refused: "Recusada", undone: "Desfeita" };
  sheet(`Histórico do ${esc(name)}`, `${list.map((h) => `<div class="sgi"><span><b>${esc(h.kind)}: ${esc(h.title)}</b><small>${whenText(h.decided_at)}</small></span><span class="r ${h.status === "approved" ? "ok" : ""}">${label[h.status]}</span></div>`).join("") || '<p class="pt-n">Nenhuma sugestão decidida ainda.</p>'}
    <div class="row sg-f"><span class="grow"></span><button type="button" class="btn go" data-close>Fechar</button></div>`, (el) => el.classList.add("sgd"));
}

/** Janela do Ponto, no mesmo desenho das do Planner. `onMount` recebe a janela e a função que fecha. */
function sheet(title, html, onMount) {
  const root = $("#modal-root");
  root.innerHTML = `<dialog aria-labelledby="sh-t"><h2 id="sh-t">${title}</h2>${html}</dialog>`;
  const d = $("dialog", root), close = () => d.close();
  d.onclose = () => d.remove();
  d.onclick = (e) => { if (e.target.closest("[data-close]")) close(); };
  onMount?.(d, close);
  d.showModal();
  return close;
}
const closeSheet = () => $("#modal-root dialog")?.close();

// ---------------------------------------------------------------- login
const AUTH_ERRORS = {
  email: "Esta conta Google não tem acesso ao Orbita.",
  denied: "Login com Google cancelado.",
  state: "A sessão de login expirou. Tente de novo.",
  token: "Não foi possível validar o login com o Google.",
  config: "Login com Google não está configurado no servidor.",
};
const GOOGLE_G = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

async function renderLogin() {
  stopTimers(); leavePlanner(); closeSheet();
  localStorage.setItem(RELOGIN, "1");
  if (!S.authCfg) S.authCfg = await fetch("/api/auth/config").then((r) => r.json()).catch(() => ({ google: true }));
  const { google } = S.authCfg, sub = google ? "Entre com sua conta Google" : "O login com Google não está configurado no servidor.";
  $("#root").innerHTML = `
    <div class="login"><div class="box">
      <img class="logo" src="/icons/logo.svg" alt="">
      <h1>Orbita</h1><p>${sub}</p>
      ${S.authError ? `<p class="err" role="alert">${esc(AUTH_ERRORS[S.authError] || "Falha no login.")}</p>` : ""}
      ${google ? `<a class="btn google" id="google-btn" href="/api/auth/google/login">${GOOGLE_G}<span>Fazer login com o Google</span></a>` : ""}
    </div></div>`;
  S.authError = null;
  $("#google-btn")?.addEventListener("click", (e) => {
    if (S.pendingAction) sessionStorage.setItem("ponto-action", S.pendingAction);
    localStorage.setItem(RELOGIN, "2");
  });
}

// ---------------------------------------------------------------- cálculo local (funciona offline)
const TRANS = { idle: { start: "working" }, working: { pause: "paused", stop: "closed" }, paused: { resume: "working", stop: "closed" }, closed: { resume: "working" } };
const ACTION_MAP = { play: { idle: "start", paused: "resume", closed: "resume" }, pause: { working: "pause" }, stop_end: { working: "stop", paused: "stop" }, stop_pause: { working: "pause" } };
/** Jornada de outro dia aberta há tempo demais: faltou encerrar. A mesma conta está em main.py (`is_forgotten`). */
const forgotten = (p) => ["working", "paused"].includes(p.state) && p.work_date !== isoDate(new Date())
  && Date.now() - tsMs(p.first_start) > Math.max(16 * 60, S.settings?.max_continuous_minutes ?? 600) * 60000;
/** A jornada esquecida que ficou atrás da atual, se o fim dela ainda não está na fila do aparelho. */
function unfinished() {
  const p = S.day?.unfinished;
  return p && !S.pending.some((i) => i.manual && i.action === "stop_end" && i.ts > p.last_event.ts && (!p.next_start || i.ts < p.next_start)) ? p : null;
}
const tsMs = (ts) => new Date(ts).getTime();
const nowIso = (d = new Date()) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const replay = (events) => events.reduce((st, e) => TRANS[st]?.[e.event_type] ?? st, "idle");

function targetFor(dateStr) {
  if (S.holidays.some((h) => h.date === dateStr)) return 0;
  const wd = (parseDate(dateStr).getDay() + 6) % 7;
  const old = S.settings?.target_history?.find((h) => dateStr <= h.until);  // a carga que valia naquele dia
  return (old?.targets || S.settings?.weekday_targets)?.[wd] ?? 480;
}
function emptyDay(dateStr) {
  const d = parseDate(dateStr);
  return { work_date: dateStr, events: [], tag: S.settings?.default_tag || null, note: null, local: true,
    holiday: S.holidays.find((h) => h.date === dateStr)?.name || null, is_weekend: d.getDay() === 0 || d.getDay() === 6,
    target_minutes: targetFor(dateStr) };
}

/** Dia exibido = última cópia do servidor + marcações ainda na fila do aparelho. */
function viewDay() {
  const today = isoDate(new Date());
  let p = S.day ? { ...S.day, events: [...(S.day.events || [])] } : null;
  const known = new Set([...(p?.events || []), ...(S.day?.tasks || [])].map((e) => e.client_id).filter(Boolean));
  const tasks = [...(S.day?.tasks || [])];  // valem de um dia para o outro
  for (const it of S.pending) {
    if (known.has(it.client_id)) continue;
    if (it.task) { tasks.push({ id: `p-${it.client_id}`, client_id: it.client_id, ts: it.ts, kind: it.action, ...it.task, pending: true }); continue; }
    if (!p || (it.event_type === "start" && p.work_date !== it.ts.slice(0, 10))) p = emptyDay(it.ts.slice(0, 10));
    p.events.push({ id: `p-${it.client_id}`, client_id: it.client_id, event_type: it.event_type, ts: it.ts, note: it.note, source: "pending", pending: true });
  }
  if (!p || (p.work_date !== today && ["idle", "closed"].includes(replay(p.events)))) p = emptyDay(today);
  const c = computeLocal(p.events);
  p.tasks = tasks.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return Object.assign(p, { state: c.state, first_start: c.first, pauses_count: c.pauses,
    last_event: p.events.length ? { type: p.events.at(-1).event_type, ts: p.events.at(-1).ts } : null });
}

function computeLocal(events, nowMs = Date.now()) {
  let state = "idle", worked = 0, pause = 0, last = null, first = null, pauses = 0, curPause = 0;
  for (const e of events) {
    const t = tsMs(e.ts);
    if (last !== null) { const d = Math.max(0, (t - last) / 1000); if (state === "working") worked += d; else if (state === "paused") pause += d; }
    if (e.event_type === "start" && first === null) first = e.ts;
    if (e.event_type === "pause") pauses++;
    state = TRANS[state]?.[e.event_type] ?? state;
    last = t;
  }
  if (last !== null && nowMs > last) {
    const tail = (nowMs - last) / 1000;
    if (state === "working") worked += tail; else if (state === "paused") { pause += tail; curPause = tail; }
  }
  return { state, worked, pause, curPause, first, pauses };
}

function live(p) {
  const c = computeLocal(p.events, forgotten(p) ? tsMs(p.last_event.ts) : Date.now());  // sem o fim, só conta até a última marcação
  const working = c.state === "working", paused = c.state === "paused";
  const target = p.target_minutes * 60;
  const remaining = Math.max(0, target - c.worked);
  let exit = null, exitLunch = null;
  if ((working || paused) && target > 0) {
    exit = new Date(Date.now() + remaining * 1000);
    const lunch = (S.settings?.lunch_goal_minutes ?? 60) * 60;
    if (remaining > 0 && c.pauses === 0 && lunch > 0) exitLunch = new Date(exit.getTime() + lunch * 1000);
    else if (remaining > 0 && paused && c.curPause < lunch) exitLunch = new Date(exit.getTime() + (lunch - c.curPause) * 1000);
  }
  return { worked: c.worked, pause: c.pause, curPause: c.curPause, target, remaining, balance: c.worked - target, exit, exitLunch };
}

// ---------------------------------------------------------------- sincronização
async function loadPending() { try { S.pending = (await OUTBOX.all()).filter((i) => !i.owner || !S.owner || i.owner === S.owner); } catch { S.pending = []; } }

function registerBackgroundSync() {
  navigator.serviceWorker?.ready.then((reg) => reg.sync?.register("ponto-sync")).catch(() => {});
}

/** Envia a fila. Pedido feito durante um envio não se perde: a fila sai de novo assim que ele termina. */
function syncNow() {
  if (S.syncing) S.syncAgain = true; else S.syncing = sendQueue();
  return S.syncing;
}

async function sendQueue() {
  await null;  // S.syncing já vale quando o aviso é desenhado
  updateSyncPill();
  try {
    do {
      S.syncAgain = false;
      const data = await OUTBOX.flush();
      setOffline(false);
      if (data) {
        if (otherAccount(data.owner)) return;
        S.day = data.status;
        try { localStorage.setItem(CACHE_KEY("/api/status?full=1"), JSON.stringify(data.status)); } catch { /* ignora */ }
        await loadPending();
        const n = data.results.filter((r) => r.status === "applied").length;
        if (data.results.some((r) => r.status === "conflict")) await loadConflicts();
        if (n) toast(`${n} marcaç${n === 1 ? "ão enviada" : "ões enviadas"} ao servidor`);
        if ($("#timer")) renderHome();
      }
    } while (S.syncAgain);
  } catch (e) {
    if (e.status === 401) renderLogin();
    else if (!e.status) setOffline(true);
  } finally { S.syncing = null; S.syncAgain = false; updateSyncPill(); }
}

async function loadConflicts() {
  try { S.conflicts = await api("/api/conflicts"); } catch { /* mantém os anteriores */ }
  renderConflicts();
}

function renderConflicts() {
  const el = $("#conflicts"); if (!el) return;
  el.innerHTML = S.conflicts.map((c) => `<div class="pt-al a-late"><span><b>Marcação feita sem internet não aplicada.</b> ${esc(c.reason)}</span>
    <a class="pt-l" href="#/day/${c.ts.slice(0, 10)}">Abrir dia</a><button class="pt-l" data-dismiss="${c.id}">Dispensar</button></div>`).join("");
  $$("[data-dismiss]", el).forEach((b) => b.onclick = async () => {
    try { await api(`/api/conflicts/${b.dataset.dismiss}/dismiss`, { method: "POST" }); S.conflicts = S.conflicts.filter((c) => String(c.id) !== b.dataset.dismiss); renderConflicts(); } catch (e) { fail(e); }
  });
}

function updateSyncPill() {
  const el = $("#sync-pill"); if (!el) return;
  const n = S.pending.length;
  const waiting = `${n} marcaç${n === 1 ? "ão" : "ões"} esperando internet`;
  const txt = S.offline ? (n ? `${waiting}. O envio é automático quando a conexão voltar.` : "Sem internet. As marcações serão enviadas depois.") : n ? (S.syncing ? "Enviando marcações…" : `${n} marcaç${n === 1 ? "ão" : "ões"} esperando envio.`) : "";
  el.hidden = !txt; el.textContent = txt;
}

// ---------------------------------------------------------------- home / day
async function loadToday() {
  const day = await api("/api/status?full=1");
  if (!S.offline && otherAccount(day.owner)) throw new ApiError(401, "Outra conta");  // a tela já está abrindo de novo
  S.day = day;
  // resposta de agora, não a cópia do aparelho: dá para comparar os relógios
  if (!S.offline) { const min = Math.round((tsMs(nowIso()) - tsMs(S.day.server_time)) / 60000); S.skew = Math.abs(min) >= 5 ? min : 0; }
  return S.day;
}
/** Planos que dá para escolher; sem internet, os da última vez. */
async function loadOptions() {
  try { S.options = await api("/api/tasks/options"); } catch { /* mantém os anteriores */ }
}

/** Conta de planos e projetos pessoais; se o arquivo não chegou, o Ponto segue como antes. */
const tasksOf = (p, now) => (typeof taskView === "function" ? taskView(p, now) : { company: null, personal: null, spans: [], personalSeconds: 0, inPause: 0, entries: null });
const EV_STATE = { start: "working", resume: "working", pause: "paused", stop: "closed" };
const spanText = (e) => (e.state === "personal" ? "no projeto pessoal" : e.state === "paused" ? "em pausa" : e.plan ? `em ${esc(e.plan.title)}` : "trabalhando");

function timelineHTML(p) {
  const now = Date.now(), evs = p.events || [];
  const list = tasksOf(p, now).entries || evs.map((e, i) => ({ event: e, state: EV_STATE[e.event_type], seconds: ((evs[i + 1] ? tsMs(evs[i + 1].ts) : now) - tsMs(e.ts)) / 1000, live: !evs[i + 1] }));
  if (!list.length) return '<p class="mut">Nenhuma marcação ainda.</p>';
  return `<ol class="pt-o">${list.map((x) => {
    const e = x.event || x.task, own = x.task && x.task.kind !== "company";
    const mark = e.pending ? "esperando internet" : own && e.kind === "personal" ? "pessoal" : e.original_ts ? "editado" : e.source === "manual" ? "manual" : e.source === "offline" ? "sem internet" : "";
    const name = x.event ? EV_LABEL[e.event_type] : { personal_pause: "Pausa do projeto pessoal", personal_stop: "Fim do projeto pessoal" }[e.kind] || esc(e.title || "Sem plano");
    const quiet = x.state === "closed" && x.live || x.state === "out" || x.state === "paused" && !x.live && x.seconds < 60;  // pausa que já abriu o projeto pessoal
    const gap = x.live && forgotten(p) && x.state !== "closed" ? "<small>falta o fim</small>" : quiet ? "" : `<small ${x.live ? 'id="tl-live"' : ""}>${hm(x.seconds)} ${x.state === "closed" ? "fora" : spanText(x)}</small>`;
    const cls = x.task ? (e.kind === "personal" ? "o-pe" : own ? "o-pp" : "o-tr") : { pause: "o-pa", stop: "o-fi" }[e.event_type] || "";
    return `<li class="${cls}" ${x.task && e.color ? `style="--c:${e.color}"` : ""}><i></i><span><button ${x.event ? `data-ev="${e.id}"` : `data-task="${e.id}"`}><b>${name}</b></button>${mark ? `<em ${e.original_ts ? `title="Era ${esc(e.original_ts.slice(11))}"` : ""}>${mark}</em>` : ""}</span><time title="${e.ts.slice(11, 19)}">${e.ts.slice(11, 16)}</time>${gap}${e.note ? `<small class="nt">${esc(e.note)}</small>` : ""}</li>`;
  }).join("")}</ol>`;
}

/** Etiquetas do dia na faixa: tocar na escolhida tira a etiqueta. */
function tagsHTML(p) {
  const tags = [...new Set([...(S.settings?.tags || []), ...(p.tag ? [p.tag] : [])])].filter((t) => !/^dia não útil$/i.test(t.trim()));  // quem tinha essa etiqueta agora usa o botão
  return `<nav class="kf" aria-label="Etiqueta do dia">${tags.map((t) => `<button data-tag="${esc(t)}" aria-pressed="${t === p.tag}"><span>${esc(t)}</span></button>`).join("")}<button id="off-day" aria-pressed="${!!offName(p)}"><span>Dia não útil</span></button></nav>`;
}
function bindTags(p, after) {
  $("#off-day").onclick = () => offDay(p.work_date);
  $$("[data-tag]").forEach((b) => b.onclick = async () => {
    try { await api(`/api/day/${p.work_date}`, { method: "PATCH", body: { tag: b.dataset.tag === p.tag ? "" : b.dataset.tag } }); vibrate(); after(); } catch (e) { fail(e); }
  });
}
/** Dia não útil: uma data no calendário da pessoa, sem meta no Ponto. Feriado e fim de semana já são; período se muda no calendário. */
async function offDay(date) {
  const btn = $("#off-day"), here = at();
  let d, cal;
  btn.disabled = true;
  try { [d, cal] = await Promise.all([api(`/api/day/${date}`), api(`/api/planner/year/${date.slice(0, 4)}`)]); } catch (e) { return fail(e); } finally { btn.disabled = false; }
  if (at() !== here || $("#modal-root dialog")) return;
  if (d.holiday) return toast(`Já é feriado: ${d.holiday}. O dia não tem meta.`);
  const own = cal.events.filter((e) => e.no_target && e.status !== "cancelled" && e.start <= date && e.end >= date), old = own[0];
  if (own.length > 1 || (old && (old.start !== old.end || old.yearly))) {
    location.hash = "#/ano";
    return toast(`Este dia faz parte de “${old.title}”. Mude a data no calendário.`);
  }
  if (!old && !d.target_minutes) return toast(d.is_weekend ? "Já é fim de semana, sem meta." : "Este dia já não tem meta.");
  const path = "/api/planner/events", body = (e) => ({ title: e.title, note: e.note, type_id: e.type_id, start: e.start, end: e.end, status: e.status, no_target: e.no_target, yearly: e.yearly });
  const type = old ? old.type_id : cal.types.find((t) => t.kind === "holiday")?.id, key = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;  // a chave evita a data em dobro se a resposta se perder
  const redraw = () => { S.bank = null; return route(); };
  const undo = (path, method, body) => async () => { try { await api(path, { method, body }); await redraw(); } catch (e) { fail(e); } };
  sheet(old ? "Dia não útil" : "Marcar dia não útil", `<p class="pt-n">${longDate(parseDate(date))}. O dia fica sem meta e entra no calendário.</p><form novalidate>
    <label>O que é esta data${mic(`<input id="off-name" maxlength="120" autocomplete="off" placeholder="Aniversário da cidade" value="${esc(old?.title || "")}">`)}</label>
    <label>Categoria<select id="off-type">${cal.types.map((t) => `<option value="${t.id}" ${t.id === type ? "selected" : ""}>${esc(t.name)}</option>`).join("")}${old && !type ? '<option value="" selected>Sem tipo</option>' : ""}</select></label>
    <p class="err" role="alert"></p>
    <div class="row" style="margin-top:14px">${old ? '<button type="button" class="btn" id="off-del">Voltar a ser dia útil</button>' : ""}<span class="grow"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn go">Salvar</button></div></form>`, (el, close) => {
    const go = $(".go", el), send = async (work, message) => {
      go.disabled = true;
      try { const back = await work(); close(); await redraw(); toast(message, false, back); } catch (e) { fail(e); go.disabled = false; }
    };
    $("form", el).onsubmit = (e) => {
      e.preventDefault();
      const title = $("#off-name", el).value.trim(), type_id = +$("#off-type", el).value || null;
      if (!title) { $(".err", el).textContent = "Escreva o que é esta data."; return $("#off-name", el).focus(); }
      if (old) return send(async () => { await api(`${path}/${old.id}`, { method: "PUT", body: { ...body(old), title, type_id } }); return undo(`${path}/${old.id}`, "PUT", body(old)); }, "Data alterada.");
      send(async () => {
        const made = await api(path, { method: "POST", headers: { "Idempotency-Key": key }, body: { title, note: "", type_id, start: date, end: date, status: "ok", no_target: true, yearly: false } });
        return undo(`${path}/${made.id}`, "DELETE");
      }, "Dia marcado como não útil.");
    };
    if (old) $("#off-del", el).onclick = () => send(async () => { await api(`${path}/${old.id}`, { method: "DELETE" }); return undo(path, "POST", body(old)); }, "O dia voltou a ter meta.");
  });
}
const offName = (d) => d.holiday || d.day_off || "";
const dayOff = (p) => (offName(p) ? `<span>${esc(offName(p))}</span>` : p.is_weekend ? "<span>Fim de semana</span>" : "");
const row = (label, value, attrs = "") => `<div><dt>${label}</dt><dd ${attrs}>${value}</dd></div>`;
const sign = (sec) => (sec < 0 ? "ng" : "ps");

/** Banco do mês = dias já fechados pelo servidor + o saldo ao vivo do dia aberto. */
async function loadBank(date) {
  try {
    const rep = await api(`/api/report?start=${date.slice(0, 8)}01&end=${date}`);
    S.bank = { date, seconds: rep.days.filter((d) => d.date < date).reduce((a, d) => a + d.balance_seconds, 0) };
    if ($("#timer")) tick();
  } catch { /* sem internet e sem cópia: a linha some */ }
}

/** Compromissos de hoje: aparecem com o Outlook ligado ou quando a semana tem algum (tela Agenda do Planner). */
const agendaOn = () => !!(S.agenda?.calendar || S.agenda?.meetings.length) && S.agenda.today === isoDate(new Date()) && typeof MEETINGS === "object";
async function loadAgenda() {
  const path = "/api/planner/agenda/today", copy = localStorage.getItem(CACHE_KEY(path)), redraw = () => { if ($("#timer") && (!!$("#rn") !== agendaOn() || !!$("#rt") !== routinesOn())) renderHome(); };
  sendMarks();
  if (Date.now() - S.agendaAt < 300000) return;
  const at = S.agendaAt = Date.now();
  if (!S.agenda && copy) { S.agenda = JSON.parse(copy); redraw(); }
  try {
    S.agenda = await api(path);
    // quando foi buscada: diz quais marcações do aparelho ela já traz. A cópia usada sem internet já tem a dela
    if (!S.agenda.at) { S.agenda.at = at; localStorage.setItem(CACHE_KEY(path), JSON.stringify(S.agenda)); }
  } catch { return; }  // a jornada segue sem as reuniões
  redraw(); paintAgenda(); paintRoutines();
}

/** Rotinas da semana: aparecem quando existe alguma. Marcar funciona sem internet (routines.js). */
const routinesOn = () => typeof ROUTINES === "object" && !!S.agenda?.routines?.items.length;
const deviceNow = () => { const d = new Date(); return { date: isoDate(d), min: d.getHours() * 60 + d.getMinutes() }; };
function routinesNow() {
  const now = deviceNow(), w = ROUTINES.week(S.agenda.routines, ROUTINES.mondayOf(now.date), S.agenda.at), p = viewDay(), L = live(p);
  // a saída prevista daqui acompanha as marcações que ainda não chegaram ao servidor
  const end = p.state === "closed" ? new Date(p.last_event.ts) : L.exitLunch || L.exit;
  w.leave = !end || p.state === "closed" && p.work_date !== now.date ? null : isoDate(end) > now.date ? "24:00" : fmtClock(end);
  return { w, now, sug: ROUTINES.suggest(w, S.agenda.meetings, now) };
}
async function sendMarks() {
  if (!routinesOn()) return;
  const { error } = await ROUTINES.flush(S.agenda.routines.items.map((r) => r.id));
  if (error) toast(error, true);
  paintRoutines();
}
function paintRoutines() {
  const el = $("#rt"); if (!el || !routinesOn()) return;
  const { w, now, sug } = routinesNow();
  if (S.agenda.today !== now.date && S.agendaDay !== now.date) { S.agendaDay = now.date; S.agendaAt = 0; loadAgenda(); }  // virou o dia
  const html = `<header><h3>Rotinas</h3><small>nesta semana</small><button class="pt-l" data-a="rt-new">+ Rotina</button></header>${ROUTINES.rows(w, sug, now.date, now)}`;
  if (paintRoutines.el === el && paintRoutines.html === html) return;
  const { a, v } = el.contains(document.activeElement) ? document.activeElement.dataset : {};
  el.innerHTML = html; paintRoutines.el = el; paintRoutines.html = html;
  if (a) $$(`[data-a="${a}"]`, el).find((b) => b.dataset.v === v)?.focus({ preventScroll: true });
}
async function onRoutine(e) {
  const b = e.target.closest("[data-a]"); if (!b) return;
  const act = b.dataset.a, [id, date] = (b.dataset.v || "").split("|"), { w, now } = routinesNow(), r = w.items.find((x) => x.id === +id);
  if (act === "rt-mark") { ROUTINES.toggle(w, id, date, now); vibrate(); paintRoutines(); return sendMarks(); }
  const reload = async () => { S.agendaAt = 0; await loadAgenda(); };
  const ctx = {
    fail: (err) => (err.status === 401 ? renderLogin() : fail(err)),
    commit: async ({ message, undo } = {}) => {
      await reload();
      if (message) toast(message, false, undo && (async () => { try { await undo(); await reload(); } catch (err) { ctx.fail(err); } }));
    },
  };
  try {
    await plannerCss();
    const { answer, openMark, openRoutine } = await import("/planner/routines.js"), edit = (x) => openRoutine(ctx, x, w.items);
    if (act === "rt-new") edit();
    if (act === "rt-open") { if (r.marks.some((m) => m.date === date)) openMark(ctx, r, date, () => edit(r)); else edit(r); }
    if (act === "rt-yes" || act === "rt-no") await answer(ctx, id, w.start, act === "rt-yes");
  } catch (err) { ctx.fail(err.status === undefined ? new ApiError(0, "Sem conexão. Tente de novo quando a internet voltar.") : err); }
}
function paintAgenda() {
  const el = $("#rn"); if (!el) return;
  if (!agendaOn()) { S.agendaAt = 0; return renderHome(); }  // virou o dia: busca as de hoje
  const now = new Date(), d = MEETINGS.day(S.agenda.meetings, isoDate(now), { date: isoDate(now), min: now.getHours() * 60 + now.getMinutes() });
  const late = MEETINGS.stale(S.agenda.calendar, S.agenda.today);
  const html = `<header><h3>Compromissos</h3>${d.timed.length ? `<small>${MEETINGS.count(d, `${d.timed.length} hoje`)}</small>` : ""}<a class="pt-l" href="#/agenda">Ver a semana</a></header>${d.allDay.map((m) => `<p class="rn-d">${esc(m.title)}, dia inteiro</p>`).join("")}${d.timed.length ? MEETINGS.rows(d) : d.allDay.length ? "" : '<p class="mut">Nenhum compromisso hoje.</p>'}${late ? `<p class="pt-n">${esc(late)}</p>` : ""}`;
  if (paintAgenda.el !== el || paintAgenda.html !== html) el.innerHTML = html;
  paintAgenda.el = el; paintAgenda.html = html;
}

function renderHome() {
  if (!atHome()) return;
  const p = viewDay(), w = tasksOf(p), own = w.personal;
  const st = p.state, today = p.work_date === isoDate(new Date()), old = forgotten(p), on = own?.paused ? "paused" : own ? "working" : st;  // o que está na tela: o projeto pessoal ou a jornada
  const button = (id, ic, label, on, cls = "") => `<button class="pt-b ${cls}" id="${id}" ${on ? "" : "disabled"}><span>${I[ic]}</span>${label}</button>`;
  shell(area(`<h2>${today ? "" : "Aberta desde "}${today ? longDate(parseDate(p.work_date)) : longDate(parseDate(p.work_date)).toLowerCase()}</h2>${dayOff(p)}${tagsHTML(p)}`, `
    <div class="pt-as"><p id="sync-pill" class="pt-al a-wait" role="status" hidden></p><div id="conflicts"></div><div id="alerts" role="status"></div></div>
    <div class="ck pt-c ${agendaOn() ? "wrn" : ""} ${routinesOn() ? "wrt" : ""}">
      <section class="pt-h" id="hero" data-state="${heroKey(p, w)}" data-date="${p.work_date}">
        <p class="pt-s ${own ? "s-own" : `s-${st}`}" ${own ? `style="--c:${own.task.color || OWN_COLOR}"` : ""}><i></i><span id="st-label">${own ? `Projeto pessoal${own.paused ? " em pausa" : ""}` : ST_LABEL[st]}</span></p>
        <p class="pt-t" id="timer">00:00<small>:00</small></p>
        <p class="pt-u" id="timer-sub"></p>
        <div class="pt-p">${button("b-pause", "pause", "Pausa", !old && on === "working")}${button("b-play", "play", on === "idle" ? "Iniciar" : on === "closed" ? "Reabrir" : "Retomar", !old && on !== "working", "go")}${button("b-stop", "stop", "Encerrar", on === "working" || on === "paused")}</div>
        ${workingOn(p, w)}
      </section>
      ${agendaOn() ? '<section class="rn" id="rn"></section>' : ""}
      <section><header><h3>Linha do tempo</h3><a class="pt-l" href="#/day/${p.work_date}">Ver o dia</a><button class="pt-l" data-add>+ Marcação</button></header>${timelineHTML(p)}</section>
      ${routinesOn() ? '<div class="rt-w"><section id="rt" class="rt"></section>' : ""}<section><header><h3>Resumo</h3><a class="pt-l" href="#/reports">Ver a semana</a></header>
        <dl class="pt-d">${row("Trabalhado", "", 'id="s-worked"')}${row("Pausas", "", 'id="s-pause"')}<div id="s-own" hidden></div>${row("Saldo do dia", "", 'id="s-bal"')}<div id="exit-card" hidden></div><div id="s-bank" hidden></div></dl></section>${routinesOn() ? "</div>" : ""}
    </div>`), "home", { title: "Hoje", add: ADD });

  $("#rt")?.addEventListener("click", onRoutine);
  $("#b-play").onclick = () => (own ? doTask("personal", own.task) : doAction("play"));
  $("#b-pause").onclick = () => doAction("pause");
  $("#swap").onclick = () => (old ? askEnd() : taskSheet());
  const back = $("#back"); if (back) back.onclick = () => doAction("play");
  $("#b-stop").onclick = () => askStop();
  $$("#add-ev, [data-add]").forEach((b) => b.onclick = () => eventSheet(viewDay(), null, () => refreshHome()));
  bindTags(p, () => refreshHome());
  bindTimeline(p, () => refreshHome());
  updateSyncPill();
  renderConflicts();
  tick();
  startTimers();
  if (!S.options.length) loadOptions();
  if (S.bank?.date !== p.work_date) loadBank(p.work_date);
  loadAgenda();
}

function tick() {
  if (!$("#timer")) return;
  const p = viewDay();
  const w = tasksOf(p), own = w.personal;
  if (heroKey(p, w) !== $("#hero")?.dataset.state || p.work_date !== $("#hero")?.dataset.date) return renderHome();
  const L = live(p);
  const t = hms(own ? own.seconds : L.worked);
  $("#timer").innerHTML = `${t.slice(0, -3)}<small>${t.slice(-3)}</small>`;
  if (!own) $("#st-label").textContent = p.state === "paused" && !forgotten(p) ? `Em pausa há ${hm(L.curPause)}` : p.state === "closed" ? `Jornada encerrada às ${p.last_event.ts.slice(11, 16)}` : forgotten(p) ? "Ficou aberta" : ST_LABEL[p.state];
  if ($("#co-time")) $("#co-time").textContent = hm(L.worked);
  $("#timer-sub").textContent = forgotten(p) ? "Falta informar a hora em que terminou" : own ? "Não conta para a empresa" : L.target ? `Meta de ${hm(L.target)}, ${Math.floor((L.worked / L.target) * 100)}%` : "Sem meta hoje";
  $("#s-worked").textContent = hm(L.worked);
  paintAgenda();
  paintRoutines();
  $("#s-pause").textContent = hm(L.pause - w.inPause);
  $("#s-own").hidden = !w.personalSeconds;
  if (w.personalSeconds) $("#s-own").innerHTML = `<dt>Projeto pessoal</dt><dd>${hm(w.personalSeconds)}</dd>`;
  const old = forgotten(p), late = old ? null : unfinished();
  const bal = $("#s-bal"), counted = !old && (L.target || L.worked);
  bal.textContent = counted ? hm(L.balance, true) : "—";
  bal.className = L.balance >= 0 ? "ps" : p.state === "closed" ? "ng" : "";
  const live1 = $("#tl-live");
  const lastEntry = w.entries?.at(-1);
  if (live1 && lastEntry) live1.innerHTML = `${hm(lastEntry.seconds)} ${spanText(lastEntry)}`;
  const exit = $("#exit-card"), bank = $("#s-bank");
  exit.hidden = old || !(L.exit && L.remaining > 0);
  if (!exit.hidden) {
    const note = L.exitLunch ? `${p.pauses_count === 0 ? "com almoço" : "com o resto do almoço"}, ${clock(L.exitLunch.getTime())}` : p.state === "paused" ? "se retomar agora" : "";
    exit.innerHTML = `<dt>Saída prevista${note ? `<small>${note}</small>` : ""}</dt><dd>${clock(L.exit.getTime())}</dd>`;
  }
  bank.hidden = old || S.bank?.date !== p.work_date;
  if (!bank.hidden) { const total = S.bank.seconds + L.balance; bank.innerHTML = `<dt>Banco de horas do mês</dt><dd class="${sign(total)}">${hm(total, true)}</dd>`; }
  paintLine();

  // alertas (pausa longa / jornada longa / meta)
  const alerts = [];
  const sset = S.settings;
  if (S.skew) alerts.push({ k: "clock", m: `O relógio deste aparelho está ${hm(Math.abs(S.skew) * 60)} ${S.skew > 0 ? "adiantado" : "atrasado"} em relação ao Orbita. As marcações saem com a hora do aparelho.` });
  if (old || late) alerts.push({ k: old ? "long" : `late${late.work_date}`, ask: true, m: `A jornada de ${longDate(parseDate((late || p).work_date)).toLowerCase()} ficou aberta.` });
  if (!old && sset) {
    if (p.state === "paused" && !own && L.curPause > sset.pause_alert_minutes * 60) alerts.push({ k: "pause", m: `Pausa passou de ${hm(sset.pause_alert_minutes * 60)} (agora ${hm(L.curPause)}).` });
    if (p.first_start && (p.state === "working" || p.state === "paused")) {
      const span = (Date.now() - new Date(p.first_start).getTime()) / 1000;
      if (span > sset.max_continuous_minutes * 60) alerts.push({ k: "long", m: `Jornada aberta há ${hm(span)}. Esqueceu de encerrar?` });
    }
  }
  if (!old && p.state === "working" && L.target && L.remaining <= 0) alerts.push({ k: "goal", ok: true, m: "Meta do dia cumprida. Pode ir embora." });
  const key = alerts.map((a) => a.k + (a.ask ? "?" : a.k === "clock" ? S.skew : "")).join(",");
  if ($("#alerts").dataset.k !== key) {
    $("#alerts").dataset.k = key;
    $("#alerts").innerHTML = alerts.map((a) => (a.ask ? `<div class="pt-al a-late"><span>${esc(a.m)}</span><button class="pt-l" id="ask-end">Informar o fim</button></div>` : `<p class="pt-al ${a.ok ? "a-ok" : "a-late"}">${esc(a.m)}</p>`)).join("");
    if ($("#ask-end")) $("#ask-end").onclick = () => askEnd(unfinished() || viewDay());
    alerts.filter((a) => a.k !== "clock").forEach((a) => notify(a.k, a.m, p));
  }
  document.title = (own ? !own.paused : p.state === "working") ? `${t.slice(0, 5)} · Orbita` : "Orbita";
}

function notify(kind, msg, p) {
  if (localStorage.getItem("ponto-notify") !== "1" || !("Notification" in window) || Notification.permission !== "granted") return;
  const id = `${p.work_date}:${kind}:${p.last_event?.ts}`;
  if (sessionStorage.getItem(id)) return;
  sessionStorage.setItem(id, "1");
  navigator.serviceWorker?.ready.then((reg) => reg.showNotification("Orbita", { body: msg, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", tag: kind }))
    .catch(() => new Notification("Orbita", { body: msg }));
}

function startTimers() {
  stopTimers();
  S.ticker = setInterval(tick, 1000);
  S.poller = setInterval(() => !document.hidden && refreshHome(true), 30000);
}
function stopTimers() { clearInterval(S.ticker); clearInterval(S.poller); }

const dayKey = () => { const p = viewDay(); return `${p.work_date}:${p.state}:${p.events.length}:${p.tag}:${p.target_minutes}:${offName(p)}:${JSON.stringify(p.tasks.map((x) => [x.ts, x.kind, x.title, x.color]))}`; };
async function refreshHome(silent = false) {
  try {
    const prev = dayKey();
    if (S.pending.length) await syncNow();
    await loadToday();
    if (!silent || prev !== dayKey() || !$("#timer")) renderHome(); else { tick(); loadAgenda(); }
  } catch (e) { if (!silent) fail(e); }
}

/** Horário do último toque, seja marcação ou troca de plano. */
const lastStamp = (p) => [p.events.at(-1)?.ts, p.tasks.at(-1)?.ts].filter(Boolean).sort().at(-1);

/** Toque nos botões: grava na fila do aparelho (funciona offline) e tenta enviar na hora. */
async function doAction(action) {
  if (S.busy) return;
  if (forgotten(viewDay())) return askEnd();
  const own = tasksOf(viewDay()).personal;
  if (own && !own.paused && action === "pause") return doTask("personal_pause");
  S.busy = true; vibrate();
  try {
    const p = viewDay();
    const today = isoDate(new Date());
    const state = p.state === "closed" && p.work_date !== today ? "idle" : p.state;
    const evType = ACTION_MAP[action][state];
    if (!evType) { toast("Ação indisponível agora", true); return; }
    const now = new Date();
    let ts = nowIso(now);
    const lastTs = lastStamp(p);
    if (lastTs && ts <= lastTs) ts = nowIso(new Date(tsMs(lastTs) + 1000));  // ordem estritamente crescente
    await OUTBOX.add({ client_id: crypto.randomUUID(), owner: S.owner, action, ts, event_type: evType, note: null });
    await loadPending();
    if (location.hash && location.hash !== "#/") location.hash = "#/";
    renderHome();
    const st = viewDay().state;
    toast({ working: "Jornada em andamento", paused: "Pausa registrada", closed: "Jornada encerrada" }[st] + (S.offline ? ", sem internet" : ""));
    vibrate(st === "closed" ? [10, 60, 10] : 18);
    registerBackgroundSync();
    syncNow();
  } catch (e) { toast("Não foi possível registrar: " + (e.message || e), true); }
  finally { S.busy = false; }
}

const OWN_COLOR = "#2f7480";
const heroKey = (p, w) => [p.state, forgotten(p) ? "old" : "", w.personal ? w.personal.paused ? "own-paused" : "own" : "", (w.personal?.task || w.company)?.title || ""].join("|");
const planDot = (t) => `<i class="${t?.title ? "" : "no"}" ${t?.color ? `style="--c:${t.color}"` : ""}></i>`;

/** Embaixo dos botões: o plano de agora e, no projeto pessoal, como ficou a jornada da empresa. */
function workingOn(p, w) {
  const at = w.personal?.task || w.company, [text, back] = { paused: ["Trabalho em pausa", "Voltar"], closed: ["Jornada encerrada", ""], idle: ["Jornada não iniciada", ""], working: ["", ""] }[p.state];
  return `<div class="wk"><small>Trabalhando em</small><p>${planDot(at)}<b>${esc(at?.title || "Sem plano")}</b><button class="pt-l" id="swap">Trocar</button></p>${
    w.personal && text ? `<p class="co"><span>${text}${p.state === "idle" ? "" : ', <b id="co-time"></b>'}</span>${back ? `<button class="pt-l" id="back">${back}</button>` : ""}</p>` : ""}</div>`;
}

/** Guarda na fila do aparelho uma troca de plano; `kind` como em tasks.js. */
async function doTask(kind, pick = null, quiet = false) {
  if (S.busy) return;
  if (forgotten(viewDay())) return askEnd();
  S.busy = true; vibrate();
  try {
    const p = viewDay();
    let ts = nowIso(new Date());
    const last = lastStamp(p);
    if (last && ts <= last) ts = nowIso(new Date(tsMs(last) + 1000));
    if (kind === "personal" && p.state === "working") await OUTBOX.add({ client_id: crypto.randomUUID(), owner: S.owner, action: "pause", ts, event_type: "pause", note: null });
    const id = pick?.item_id ?? pick?.id ?? null;
    await OUTBOX.add({ client_id: crypto.randomUUID(), owner: S.owner, action: kind, ts, item_id: id, task: { item_id: id, title: pick?.title || null, category: pick?.category || null, color: pick?.color || null } });
    await loadPending();
    renderHome();
    if (!quiet) toast({ company: pick ? `Trabalhando em ${pick.title}` : "Trabalhando sem plano", personal: "Projeto pessoal em andamento", personal_pause: "Projeto pessoal em pausa", personal_stop: "Projeto pessoal encerrado" }[kind] + (S.offline ? ", sem internet" : ""));
    registerBackgroundSync();
    syncNow();
  } catch (e) { toast("Não foi possível registrar: " + (e.message || e), true); } finally { S.busy = false; }
}

/** Escolha do plano: da empresa ou pessoal. */
async function taskSheet() {
  await loadOptions();
  const p = viewDay(), w = tasksOf(p), own = w.personal, cur = own?.task || w.company, at = own ? "personal" : "company";
  const line = (o, kind) => { const now = kind === at && (o?.id ?? null) === (cur?.item_id ?? null) && !(kind === "company" && !o && cur); return `<button type="button" class="${now ? "on" : ""}" data-kind="${kind}" data-id="${o?.id ?? ""}">${planDot(o)}<span>${esc(o?.title || "Sem plano")}</span>${now ? "<em>agora</em>" : ""}</button>`; };
  const of = (own0) => S.options.filter((o) => o.personal === own0), mine = of(true);
  sheet("Trabalhando em", `<div class="wop" tabindex="-1" autofocus><h3>Trabalho</h3>${of(false).map((o) => line(o, "company")).join("")}${line(null, "company")}
    <h3>Pessoal, não conta para a empresa</h3>${mine.map((o) => line(o, "personal")).join("") || '<p class="mut">Nenhum projeto pessoal. No Planner, em Planos, crie ou edite um item e marque “Pessoal”.</p>'}</div>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button class="btn" data-close>Fechar</button></div>`, (el, close) => {
    $$("[data-kind]", el).forEach((b) => b.onclick = async () => {
      const pick = S.options.find((o) => String(o.id) === b.dataset.id) || null, kind = b.dataset.kind;
      close();
      if (b.classList.contains("on") && !own?.paused) return;
      await doTask(kind, pick);
      if (kind !== "company" || !own) return;
      if (p.state === "paused") doAction("play"); else doTask("personal_stop", null, true);  // voltou para a empresa
    });
  });
}

/** Corrige ou inclui um trecho de trabalho num plano. `edit` = { task, end } */
async function planSheet(p, task, after) {
  await loadOptions();
  const personal = task.kind === "personal", end = tasksOf(p).spans.find((s) => s.task.id === task.id)?.end;
  const known = S.options.filter((o) => o.personal === personal), list = task.item_id && !known.some((o) => o.id === task.item_id) ? [{ id: task.item_id, title: task.title }, ...known] : known;
  sheet(personal ? "Projeto pessoal" : "Troca de plano", `<p class="mut">${longDate(parseDate(task.ts.slice(0, 10)))}</p>
    <form id="tk-form" novalidate><label>Plano<select name="item">${personal && task.item_id ? "" : `<option value="">${personal ? esc(task.title) : "Sem plano"}</option>`}${list.map((o) => `<option value="${o.id}" ${o.id === task.item_id ? "selected" : ""}>${esc(o.title)}</option>`).join("")}</select></label>
      <div class="two2"><label>${personal ? "Início" : "A partir de"}<input type="time" step="1" name="time" value="${task.ts.slice(11, 19)}"></label>${personal ? `<label>Fim<input type="time" step="1" name="end" value="${end ? end.ts.slice(11, 19) : ""}"></label>` : ""}</div>
      <p class="err" role="alert"></p><div class="row" style="margin-top:14px"><button type="button" class="btn" id="tk-del" data-a="del">Excluir</button><span class="grow"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn go">Salvar</button></div></form>`, (el, close) => {
    const f = $("#tk-form", el), del = $("#tk-del", el);
    const run = async (opts, done) => { try { await api(`/api/tasks/${task.id}`, opts); close(); toast(done); after(); } catch (e) { $(".err", el).textContent = e.message; } };
    f.onsubmit = (e) => { e.preventDefault(); if (!f.time.value) return ($(".err", el).textContent = "Informe o horário."); run({ method: "PUT", body: { item_id: +f.item.value || null, time: f.time.value, end: f.end?.value || null } }, "Registro salvo"); };
    del.onclick = () => { if (del.dataset.armed) return run({ method: "DELETE" }, "Registro excluído"); del.dataset.armed = "1"; del.textContent = "Clique de novo para excluir"; };
  });
}

/** Jornada esquecida: a hora de agora não serve, então pergunta quando ela terminou. Funciona sem internet. */
function askEnd(p = viewDay(), after = null) {
  const next1 = p.next_start || null, own = tasksOf({ ...p, tasks: p.tasks.filter((t) => !next1 || t.ts < next1) }).personal, last = [p.events.at(-1).ts, own?.task.ts].filter(Boolean).sort().at(-1);
  const L = live(p), left = Math.max(0, L.target - L.worked);
  const guess = p.state === "paused" || !L.target ? "" : nowIso(new Date(tsMs(last) + Math.max(60, left) * 1000));  // quando a meta teria sido cumprida
  const next = isoDate(new Date(tsMs(`${p.work_date}T12:00:00`) + 864e5)), day = (guess || last).slice(0, 10) === next ? next : p.work_date;
  const option = (d) => `<option value="${d}" ${d === day ? "selected" : ""}>${WD_SHORT[(parseDate(d).getDay() + 6) % 7]}, ${d.slice(8)}/${d.slice(5, 7)}</option>`;
  sheet("Quando a jornada terminou?", `<p class="mut">A jornada de ${longDate(parseDate(p.work_date)).toLowerCase()} ficou aberta. ${p.state === "paused" ? "A pausa" : "A última marcação"} foi às ${last.slice(11, 16)}.</p>
    <form id="end-form" novalidate>
      <div class="two2"><label>Dia<select name="day">${option(p.work_date)}${option(next)}</select></label><label>Horário<input type="time" name="time" value="${guess.slice(11, 16)}" autofocus></label></div>
      ${guess ? '<p class="pt-n">Sugerimos a hora em que a meta seria cumprida. Corrija se foi outra.</p>' : ""}
      <p class="err" id="end-err" role="alert"></p>
      <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn go" id="end-save">Encerrar a jornada</button></div>
    </form>`, (el, close) => {
    const f = $("#end-form", el), error = (text) => { $("#end-err", el).textContent = text; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (S.busy) return;
      if (!f.time.value) return error("Informe o horário.");
      const ts = `${f.day.value}T${f.time.value.slice(0, 5)}:00`;
      if (ts <= last) return error(`Precisa ser depois da última marcação, às ${last.slice(11, 16)}.`);
      if (ts > nowIso()) return error("Esse horário ainda não chegou.");
      if (next1 && ts >= next1) return error(`Precisa ser antes da jornada seguinte, que começou às ${next1.slice(11, 16)} de ${next1.slice(8, 10)}/${next1.slice(5, 7)}.`);
      S.busy = true;
      try {
        if (own) await OUTBOX.add({ client_id: crypto.randomUUID(), owner: S.owner, action: "personal_stop", ts, item_id: null, task: { item_id: null, title: null, category: null, color: null } });
        await OUTBOX.add({ client_id: crypto.randomUUID(), owner: S.owner, action: "stop_end", ts, event_type: "stop", note: null, manual: true });
        await loadPending();
        S.bank = null; close(); renderHome();
        toast(`Jornada encerrada às ${ts.slice(11, 16)}` + (S.offline ? ", sem internet" : ""));
        registerBackgroundSync();
        syncNow().then(after);
      } catch (err) { error("Não foi possível registrar: " + (err.message || err)); } finally { S.busy = false; }
    };
  });
}

function askStop() {
  if (forgotten(viewDay())) return askEnd();
  if (tasksOf(viewDay()).personal) return doTask("personal_stop");
  vibrate();
  sheet("Encerrar o expediente?", `<p class="mut">Encerre o dia ou registre só uma pausa.</p>
    <div class="row" style="margin-top:18px"><button class="btn" data-close>Cancelar</button><span class="grow"></span>
      <button class="btn" id="st-pause" ${viewDay().state === "working" ? "" : "disabled"}>Só pausar</button><button class="btn go" id="st-end">Encerrar o dia</button></div>`, (el, close) => {
    $("#st-end", el).onclick = () => { close(); doAction("stop_end"); };
    $("#st-pause", el).onclick = () => { close(); doAction("stop_pause"); };
  });
}

function bindTimeline(p, after) {
  $$("[data-ev]").forEach((b) => b.addEventListener("click", () => {
    const ev = p.events.find((e) => String(e.id) === b.dataset.ev);
    if (ev?.pending) return toast("Esta marcação ainda não foi enviada. Poderá ser corrigida depois do envio.");
    eventSheet(p, ev, after);
  }));
  $$("[data-task]").forEach((b) => b.onclick = () => {
    const task = p.tasks.find((t) => String(t.id) === b.dataset.task);
    if (task.pending) return toast("Este registro ainda não foi enviado. Poderá ser corrigido depois do envio.");
    planSheet(p, ["personal_pause", "personal_stop"].includes(task.kind) ? tasksOf(p).spans.find((s) => s.end?.id === task.id).task : task, after);
  });
}

function nextValidType(p) {
  const last = p.events?.[p.events.length - 1]?.event_type;
  return { undefined: "start", start: "pause", resume: "pause", pause: "resume", stop: "resume" }[last];
}

function eventSheet(p, ev, after) {
  const isNew = !ev;
  const isToday = p.work_date === isoDate(new Date());
  const n = new Date();
  const defTime = ev ? ev.ts.slice(11, 19) : isToday ? `${pad(n.getHours())}:${pad(n.getMinutes())}:00` : "09:00:00";
  const type = ev ? ev.event_type : nextValidType(p);
  const opts = Object.entries(EV_LABEL).map(([k, v]) => `<option value="${k}" ${k === type ? "selected" : ""}>${v}</option>`).join("") + (isNew && S.options.length ? '<option value="task">Trabalho em um plano</option>' : "");
  const group = (own, label) => { const list = S.options.filter((o) => o.personal === own); return list.length ? `<optgroup label="${label}">${list.map((o) => `<option value="${o.id}">${esc(o.title)}</option>`).join("")}</optgroup>` : ""; };
  sheet(isNew ? "Marcação manual" : "Editar marcação", `<p class="mut">${longDate(parseDate(p.work_date))}</p>
    <form id="ev-form" novalidate>
      <div class="two2"><label>Marcação<select name="type">${opts}</select></label><label>Horário<input type="time" step="1" name="time" value="${defTime}" autofocus></label></div>
      ${isNew ? `<div id="ev-plan" hidden><div class="two2"><label>Plano<select name="item">${group(false, "Trabalho")}${group(true, "Pessoal")}</select></label><label id="ev-end">Até<input type="time" step="1" name="end"></label></div></div>` : ""}
      <label id="ev-note">Observação${mic(`<textarea name="note" rows="2" aria-label="Observação" placeholder="Ex.: esqueci de marcar a volta do almoço">${esc(ev?.note || "")}</textarea>`)}</label>
      ${ev?.original_ts ? `<p class="mut" style="margin-top:10px">Horário registrado primeiro: ${ev.original_ts.slice(11)}</p>` : ""}
      <p class="err" id="ev-err" role="alert"></p>
      <div class="row" style="margin-top:14px">${isNew ? "" : '<button type="button" class="btn" id="ev-del" data-a="del">Excluir</button>'}<span class="grow"></span><button type="button" class="btn" data-close>Cancelar</button><button class="btn go" id="ev-save">Salvar</button></div>
    </form>`, (el, close) => {
    const f = $("#ev-form", el), del = $("#ev-del", el), error = (text) => { const e = $("#ev-err"); if (e) e.textContent = text; };
    let busy = false;
    const run = async (call, done) => {
      if (busy) return;
      busy = true; error("");
      try { await call(); close(); toast(done); after(); } catch (err) { error(err.message || "Algo deu errado"); } finally { busy = false; }
    };
    const isTask = () => f.type.value === "task", isOwn = () => isTask() && S.options.find((o) => o.id === +f.item.value)?.personal;
    f.onchange = () => { if (!isNew) return; $("#ev-plan").hidden = !isTask(); $("#ev-note").hidden = isTask(); $("#ev-end").hidden = !isOwn(); };
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!f.time.value) return error("Informe o horário.");
      if (isTask()) return run(() => api(`/api/day/${p.work_date}/tasks`, { method: "POST", body: { item_id: +f.item.value, time: f.time.value, end: (isOwn() && f.end.value) || null } }), "Registro salvo");
      const body = { event_type: f.type.value, time: f.time.value, note: f.note.value.trim() };
      run(() => (isNew ? api(`/api/day/${p.work_date}/events`, { method: "POST", body: { ...body, note: body.note || null } }) : api(`/api/events/${ev.id}`, { method: "PATCH", body })), "Marcação salva");
    };
    if (del) del.onclick = () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Clique de novo para excluir"; return; }
      run(() => api(`/api/events/${ev.id}`, { method: "DELETE" }), "Marcação excluída");
    };
  });
}

async function renderDay(dateStr) {
  stopTimers();
  try {
    const p = await api(`/api/day/${dateStr}`), d = parseDate(dateStr), w = tasksOf(p), old = forgotten(p);
    if (at() !== `/day/${dateStr}`) return;
    loadOptions();
    shell(area(`<button class="pt-ar" id="day-back" aria-label="Voltar">${I.left}</button><h2>${longDate(d)}${d.getFullYear() === new Date().getFullYear() ? "" : ` de ${d.getFullYear()}`}</h2>${dayOff(p)}${tagsHTML(p)}`, `
      ${old ? '<div class="pt-as"><div class="pt-al a-late"><span>Falta informar a hora em que esta jornada terminou. Até lá, ela fica fora das horas e do saldo.</span><button class="pt-l" id="day-end">Informar o fim</button></div></div>' : ""}<div class="ck pt-c">
        <section><header><h3>Resumo</h3></header><dl class="pt-d gde">${row("Trabalhado", old ? "Falta o fim" : hm(p.worked_seconds))}${old ? "" : row("Pausas", hm(p.pause_seconds - w.inPause))}${w.personalSeconds ? row("Projeto pessoal", hm(w.personalSeconds)) : ""}${row("Meta", hm(p.target_minutes * 60))}${old ? "" : row("Saldo do dia", hm(p.balance_seconds, true), `class="${sign(p.balance_seconds)}"`)}</dl></section>
        <section><header><h3>Linha do tempo</h3>${p.events?.length ? '<button class="pt-l" id="clear-day">Limpar o dia</button>' : ""}<button class="pt-l" data-add>+ Marcação</button></header>${timelineHTML(p)}</section>
        <section class="pt-f"><header><h3>Observação do dia</h3></header>${mic(`<textarea id="day-note" rows="4" aria-label="Observação do dia" placeholder="Ex.: reunião externa, compensação de horas">${esc(p.note || "")}</textarea>`)}</section>
      </div>`), "day", { title: "Dia", add: ADD, line: lineHTML(p) });
    const again = () => { S.bank = null; renderDay(dateStr); };
    $("#day-back").onclick = () => (history.length > 1 ? history.back() : (location.hash = "#/reports"));
    $$("#add-ev, [data-add]").forEach((b) => b.onclick = () => eventSheet(p, null, again));
    if (old) $("#day-end").onclick = () => askEnd(p, again);
    const clearBtn = $("#clear-day");
    if (clearBtn) clearBtn.onclick = async () => {
      if (clearBtn.dataset.armed !== "1") { clearBtn.dataset.armed = "1"; clearBtn.textContent = "Clique de novo para limpar"; return; }
      try { await api(`/api/day/${dateStr}/events`, { method: "DELETE" }); toast("Dia limpo"); again(); } catch (err) { fail(err); }
    };
    bindTags(p, again);
    bindTimeline(p, again);
    $("#day-note").onchange = async (e) => {
      try { await api(`/api/day/${dateStr}`, { method: "PATCH", body: { note: e.target.value } }); toast("Observação salva"); } catch (err) { fail(err); }
    };
  } catch (e) { fail(e); }
}

// ---------------------------------------------------------------- reports
function periodRange() {
  const a = S.rep.anchor;
  if (S.rep.mode === "week") {
    const monday = addDays(a, -((a.getDay() + 6) % 7));
    return [monday, addDays(monday, 6)];
  }
  return [new Date(a.getFullYear(), a.getMonth(), 1), new Date(a.getFullYear(), a.getMonth() + 1, 0)];
}
function periodLabel([s, e]) {
  const year = e.getFullYear() === new Date().getFullYear() ? "" : ` de ${e.getFullYear()}`, m = (d) => MONTHS[d.getMonth()];
  if (S.rep.mode === "month") return `${m(s)[0].toUpperCase()}${m(s).slice(1)}${year}`;
  return s.getMonth() === e.getMonth() ? `${s.getDate()} a ${e.getDate()} de ${m(e)}${year}` : `${s.getDate()} de ${m(s)} a ${e.getDate()} de ${m(e)}${year}`;
}

async function renderReports() {
  if (at() !== "/reports") return;
  stopTimers();
  const [s, e] = periodRange(), week = S.rep.mode === "week", tags = S.settings?.tags || [], turn = renderReports.turn = (renderReports.turn || 0) + 1;
  shell(area(`<button class="pt-ar" id="prev" aria-label="Período anterior">${I.left}</button><h2>${periodLabel([s, e])}</h2><button class="pt-ar" id="next" aria-label="Próximo período">${I.right}</button><span class="grow"></span>
    <select class="pt-fl" id="tag-filter" aria-label="Filtrar por etiqueta"><option value="">Todas as etiquetas</option>${tags.map((t) => `<option ${t === S.rep.tag ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
    <nav class="kt" aria-label="Período"><button id="m-week" data-mode="week" aria-pressed="${week}">Semana</button><button id="m-month" data-mode="month" aria-pressed="${!week}">Mês</button></nav>`,
    '<div id="rep-body"><div class="ck pt-c rp"><section><p>Carregando…</p></section></div></div>'), "reports", { title: "Relatórios", add: ADD });
  watchLine();
  $("#add-ev").onclick = () => eventSheet(viewDay(), null, () => { S.bank = null; loadToday().then(renderReports).catch(fail); });
  $$("[data-mode]").forEach((b) => b.onclick = () => { S.rep.mode = b.dataset.mode; renderReports(); });
  const shift = (n) => {
    const a = S.rep.anchor;
    S.rep.anchor = week ? addDays(a, 7 * n) : new Date(a.getFullYear(), a.getMonth() + n, 1);
    renderReports();
  };
  $("#prev").onclick = () => shift(-1);
  $("#next").onclick = () => shift(1);
  $("#tag-filter").onchange = (ev) => { S.rep.tag = ev.target.value; renderReports(); };
  freshSettings();  // as cores podem ter mudado em outro aparelho

  try {
    const tag = S.rep.tag ? `&tag=${encodeURIComponent(S.rep.tag)}` : "";
    const rep = await api(`/api/report?start=${isoDate(s)}&end=${isoDate(e)}${tag}`);
    if (turn !== renderReports.turn || !$("#rep-body")) return;
    const sm = rep.summary, list = rep.days.filter((d) => d.included && !d.future).reverse();
    const worked = list.filter((d) => d.worked_seconds && d.target_minutes), met = worked.filter((d) => d.worked_seconds >= d.target_minutes * 60).length;
    const csv = `<a class="pt-l" href="/api/export/csv?month=${isoDate(s).slice(0, 7)}${tag}">${week ? `CSV de ${MONTHS[s.getMonth()]}` : "Baixar CSV"}</a>`;
    const more = list.length > 10;
    $("#rep-body").innerHTML = `<div class="ck pt-c rp">
      <section><header><h3>Resumo</h3></header><dl class="pt-d gde">${row("Média por dia", sm.average)}${row("Total", sm.total_worked)}${row("Banco de horas", hm(sm.bank_seconds, true), `class="${sign(sm.bank_seconds)}"`)}${row("Dias na meta", `${met} de ${worked.length}`)}${sm.days_on_off_days ? row("Dias em folga ou feriado", sm.days_on_off_days) : ""}</dl>${sm.missing_end ? `<p class="pt-n">Falta o fim de ${sm.missing_end} dia${sm.missing_end > 1 ? "s" : ""}, fora destas contas. Abra o dia no Histórico e informe a hora.</p>` : ""}${plansHTML(rep.plans)}</section>
      <section class="pt-g"><header><h3>Horas por dia</h3><p><i class="a"></i>Na meta<i class="b"></i>Abaixo<i class="h"></i>Hoje${rep.days.some((d) => d.included && d.personal_seconds) ? '<i class="p"></i>Pessoal' : ""}</p><button class="pt-l" id="bar-colors" aria-label="Cores das barras">Cores</button></header>${chartHTML(rep.days, week)}</section>
      <section id="hist"><header><h3>Histórico</h3>${csv}</header>${list.length ? list.map(rowHTML).join("") : '<p>Nenhum registro neste período.</p>'}${more ? `<button class="pt-l" id="hist-all">Mostrar os outros ${list.length - 10} dias</button>` : ""}</section></div>`;
    $("#bar-colors").onclick = barSheet;
    $("#hist").classList.toggle("cut", more);
    if (more) $("#hist-all").onclick = (ev) => { $("#hist").classList.remove("cut"); ev.target.remove(); };
    $$("#rep-body [data-date]").forEach((r) => r.onclick = () => (location.hash = `#/day/${r.dataset.date}`));
  } catch (err) { fail(err); if (turn === renderReports.turn && $("#rep-body p")) $("#rep-body p").textContent = err.message; }
}

// ---- cores das barras: ficam nos ajustes da conta, só com o que foi escolhido
const BARS = { met: ["Na meta", "#567d68"], below: ["Abaixo da meta", "#b9c7be"], today: ["Hoje", "#edc662"], personal: ["Pessoal", "#2f7480"] };
const BAR_COLORS = [["#567d68", "Verde"], ["#b9c7be", "Verde claro"], ["#edc662", "Dourado"], ["#d3aa7f", "Areia"], ["#bf846e", "Terracota"], ["#7a5577", "Ameixa"], ["#4b678c", "Azul"], ["#2f7480", "Petróleo"]];
const paintBars = (el, colors = {}) => Object.keys(BARS).forEach((k) => (colors[k] ? el.style.setProperty(`--bar-${k}`, colors[k]) : el.style.removeProperty(`--bar-${k}`)));
/** Guarda os ajustes e também a cópia do aparelho: sem internet, vale o que foi salvo por último. */
function setSettings(st) {
  S.settings = st;
  try { localStorage.setItem(CACHE_KEY("/api/settings"), JSON.stringify(st)); } catch { /* cota cheia: ignora */ }
  paintBars(document.documentElement, st.bar_colors);
}
/** Busca os ajustes em segundo plano; se algo foi salvo enquanto isso, a resposta já é antiga. */
function freshSettings() {
  const had = S.settings;
  api("/api/settings").then((st) => { if (S.settings === had) setSettings(st); }).catch(() => {});
}
function barSheet() {
  const std = Object.fromEntries(Object.entries(BARS).map(([k, [, c]]) => [k, c]));
  let draft = { ...std, ...S.settings.bar_colors };
  const row = ([k, [name]]) => {
    const own = !BAR_COLORS.some(([c]) => c === draft[k]);
    return `<fieldset class="cf br"><legend>${name}</legend>${BAR_COLORS.map(([c, n]) => `<label title="${n}"><input type="radio" name="bar-${k}" value="${c}" aria-label="${n}" ${c === draft[k] ? "checked" : ""}><i style="--c:${c}"></i></label>`).join("")}<label title="Outra cor" class="oc ${own ? "" : "em"}"><input type="radio" name="bar-${k}" tabindex="-1" aria-hidden="true" ${own ? "checked" : ""}><i style="--c:${own ? draft[k] : "transparent"}"></i><input type="color" data-bar="${k}" value="${draft[k]}" aria-label="Outra cor"></label></fieldset>`;
  };
  const sample = [["a", 84], ["a", 92, 1], ["b", 58], ["a", 80, 1], ["h", 66]].map(([c, h, p]) => `<div class="${c}"><i style="height:${h}%"></i>${p ? '<i class="p" style="height:22%"></i>' : ""}</div>`).join("");
  sheet("Cores das barras", `<div class="br-m" aria-hidden="true"><span></span>${sample}</div><div id="bar-rows"></div>
    <div class="row" style="margin-top:16px"><button type="button" class="btn" id="bar-std">Voltar ao padrão</button><span class="grow"></span><button type="button" class="btn" data-close>Cancelar</button><button type="button" class="btn go">Salvar</button></div>`, (el, close) => {
    const rows = $("#bar-rows", el), go = $(".go", el), draw = () => { rows.innerHTML = Object.entries(BARS).map(row).join(""); paintBars(el, draft); };
    draw();
    rows.oninput = ({ target: t }) => {
      const key = t.dataset.bar || t.name.slice(4), box = t.closest("label");
      draft[key] = t.value;
      if (t.dataset.bar) { box.classList.remove("em"); $("[type=radio]", box).checked = true; $("i", box).style.setProperty("--c", t.value); }
      paintBars(el, draft);
    };
    $("#bar-std", el).onclick = () => { draft = { ...std }; draw(); };
    go.onclick = async () => {
      go.disabled = true;
      const bar_colors = Object.keys(std).every((k) => draft[k] === std[k]) ? {} : draft;
      try { setSettings(await api("/api/settings", { method: "PUT", body: { bar_colors } })); close(); toast("Cores salvas"); } catch (e) { fail(e); go.disabled = false; }
    };
  });
}

/** Horas por plano, com a empresa e o pessoal separados. */
function plansHTML(plans) {
  if (!plans?.length) return "";
  const part = (own, label) => {
    const list = plans.filter((p) => p.personal === own);
    return list.length ? `<h4><span>${label}</span><span>${hm(list.reduce((a, p) => a + p.seconds, 0))}</span></h4>${list.map((p) => `<p>${planDot(p)}<span>${esc(p.title || "Sem plano")}</span><em>${hm(p.seconds)}</em></p>`).join("")}` : "";
  };
  return `<div class="hp"><h3>Horas por plano</h3>${part(false, "Trabalho")}${part(true, "Pessoal")}</div>`;
}

function rowHTML(d) {
  const dt = parseDate(d.date), open = d.state === "working" || d.state === "paused";
  const span = d.first_in ? `${d.first_in}${d.missing_end ? ", falta o fim" : ` a ${open ? "agora" : d.last_out || "…"}`}` : d.is_weekend || offName(d) ? "Folga" : "Sem registro";
  const notes = [WD3[dt.getDay()], offName(d), d.pause_seconds - (d.personal_pause_seconds || 0) >= 60 ? `pausa de ${hm(d.pause_seconds - (d.personal_pause_seconds || 0))}` : "", d.personal_seconds ? `${hm(d.personal_seconds)} pessoal` : "", d.tag].filter(Boolean).map(esc).join(", ");
  const balance = d.missing_end ? "" : d.target_minutes || d.worked_seconds ? hm(d.balance_seconds, true) : "";
  return `<button class="pt-r hs" data-date="${d.date}"><var>${dt.getDate()}</var><span><b>${span}</b><small>${notes}</small></span><em>${d.worked_seconds ? hm(d.worked_seconds) : ""}<small class="${open || !balance ? "" : sign(d.balance_seconds)}">${balance}</small></em></button>`;
}

function chartHTML(days, week) {
  const times = {}; days.forEach((d) => { if (d.target_minutes) times[d.target_minutes] = (times[d.target_minutes] || 0) + 1; });
  const goal = +(Object.entries(times).sort((a, b) => b[1] - a[1])[0]?.[0] || 0) * 60;
  const max = Math.max(goal * 1.25, 3600, ...days.map((d) => Math.max(d.worked_seconds, d.personal_seconds || 0) * 1.04)), pc = (sec) => `${((sec / max) * 100).toFixed(1)}%`, today = isoDate(new Date()), at = days.findIndex((d) => d.date === today);
  return `<div class="pt-ch ${week ? "s" : "m"}">${goal ? `<span class="mt" style="bottom:${pc(goal)}"><small>Meta ${hm(goal)}</small></span>` : ""}${days.map((d, i) => {
    const dt = parseDate(d.date), n = dt.getDate(), off = d.is_weekend || offName(d), now = d.date === today, sec = d.included ? d.worked_seconds : 0;
    const cls = [now ? "h" : off ? "of" : "", now ? "" : sec >= d.target_minutes * 60 ? "a" : "b"].join(" ");
    return `<div class="${cls}" ${d.future ? "" : `data-date="${d.date}"`} title="${n} de ${MONTHS[dt.getMonth()]}${offName(d) ? `, ${esc(offName(d))}` : ""}${sec ? `: ${hm(sec)}, saldo ${hm(d.balance_seconds, true)}` : ""}${d.personal_seconds ? `. Pessoal: ${hm(d.personal_seconds)}` : ""}"><i style="height:${pc(sec)}"></i>${d.included && d.personal_seconds ? `<i class="p" style="height:${pc(d.personal_seconds)}"></i>` : ""}<b>${week || now || (n === 1 || n % 5 === 0) && (at < 0 || Math.abs(i - at) > 1) ? n : ""}</b>${week ? `<small>${WD3[dt.getDay()]}</small>` : ""}</div>`;
  }).join("")}</div>`;
}

// ---------------------------------------------------------------- settings
const minToHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const hhmmToMin = (s) => {
  const m = String(s || "").trim().match(/^(\d{1,2})(?:[:hH](\d{1,2}))?$/);
  if (!m || +(m[2] || 0) > 59) return NaN;
  return +m[1] * 60 + +(m[2] || 0);
};
const dur = (attrs, val) => `<input inputmode="numeric" maxlength="5" placeholder="00:00" autocomplete="off" ${attrs} value="${minToHHMM(val)}">`;

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}
function brHolidays(y) {
  const e = easter(y);
  return [
    [`${y}-01-01`, "Confraternização Universal"], [isoDate(addDays(e, -48)), "Carnaval"], [isoDate(addDays(e, -47)), "Carnaval"],
    [isoDate(addDays(e, -2)), "Sexta-feira Santa"], [`${y}-04-21`, "Tiradentes"], [`${y}-05-01`, "Dia do Trabalho"],
    [isoDate(addDays(e, 60)), "Corpus Christi"], [`${y}-09-07`, "Independência"], [`${y}-10-12`, "N. Sra. Aparecida"],
    [`${y}-11-02`, "Finados"], [`${y}-11-15`, "Proclamação da República"], [`${y}-11-20`, "Consciência Negra"], [`${y}-12-25`, "Natal"],
  ];
}

/** "Seg a Sex 08:00, Sáb 04:00": dias seguidos com a mesma carga vão juntos. */
const weekText = (targets) => {
  const runs = [];
  targets.forEach((m, i) => { const r = runs.at(-1); if (r && r.m === m) r.to = i; else runs.push({ m, from: i, to: i }); });
  return runs.filter((r) => r.m).map((r) => `${WD_SHORT[r.from]}${r.to > r.from ? ` a ${WD_SHORT[r.to]}` : ""} ${minToHHMM(r.m)}`).join(", ") || "Sem meta";
};
const listRow = (main, note, action) => `<div class="pt-r ls"><span><b>${main}</b>${note ? `<small>${note}</small>` : ""}</span>${action}</div>`;
const userRowHTML = (u) => listRow(esc(u.email), u.admin ? "administrador" : `convidado por ${esc(u.invited_by || "ADMIN_EMAILS")}`, u.admin ? "" : `<button class="pt-l" data-udel="${esc(u.email)}">Remover</button>`);

/** Linha de um agente de IA: o que ele vê e quando foi usado. */
function agentRowHTML(a) {
  const sees = [a.planner && "o Planner", a.ponto && "o Ponto"].filter(Boolean).join(" e ") + (a.propose ? " e propõe mudanças" : "");
  const when = a.last_used && whenText(a.last_used), used = !when ? "ainda não usado" : when.startsWith("hoje") ? `usado ${when}` : `usado em ${when}`;
  return listRow(esc(a.name), `vê ${sees}, ${used}`, `<span class="ag-b">${a.propose ? `<button class="pt-l" data-aghist="${a.id}" data-name="${esc(a.name)}" aria-label="Histórico do ${esc(a.name)}">Histórico</button>` : ""}<button class="pt-l" data-agdel="${a.id}" aria-label="Remover ${esc(a.name)}">Remover</button></span>`);
}
/** Liga um agente: nome e o que ele vê; depois mostra a chave, uma única vez. */
function agentSheet() {
  sheet("Ligar um agente", `<label>Nome<input id="ag-name" value="Muse" maxlength="40" autocomplete="off"></label>
    <p class="pt-n ag-h">O que ele pode ver</p>
    <label class="p-cc"><input type="checkbox" id="ag-planner" checked>Planner: datas, períodos e planos, com observações e checklists</label>
    <label class="p-cc"><input type="checkbox" id="ag-ponto">Ponto: marcações, horas e banco</label>
    <p class="pt-n ag-h">O que ele pode propor</p>
    <label class="p-cc"><input type="checkbox" id="ag-propose">Mudanças no Planner</label>
    <p class="pt-n">Nada muda até você aprovar no Orbita. Ele nunca apaga.</p>
    <p class="pt-n">O que o agente consultar é enviado à empresa dele.</p>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn" data-close>Cancelar</button><button type="button" class="btn go" id="ag-make">Gerar chave</button></div>`, (el, close) => {
    const make = $("#ag-make", el), planner = $("#ag-planner", el), propose = $("#ag-propose", el);
    planner.onchange = () => { propose.disabled = !planner.checked; if (!planner.checked) propose.checked = false; };  // para propor, precisa ver
    make.onclick = async () => {
      const body = { name: $("#ag-name", el).value.trim(), planner: planner.checked, ponto: $("#ag-ponto", el).checked, propose: propose.checked };
      if (!body.name) return toast("Dê um nome ao agente", true);
      if (!body.planner && !body.ponto) return toast("Escolha o que ele pode ver", true);
      make.disabled = true;
      try { const made = await api("/api/agents", { method: "POST", body }); close(); agentKeySheet(made); } catch (e) { fail(e); make.disabled = false; }
    };
  });
}
function agentKeySheet({ name, key }) {
  const field = (id, label, value) => `<div class="ag-f"><label>${label}<input id="${id}" readonly value="${esc(value)}"></label><button type="button" class="pt-l" data-copy="${id}" aria-label="Copiar ${label.toLowerCase()}">Copiar</button></div>`;
  sheet(`${esc(name)}, chave pronta`, `${field("ag-url", "Endereço", `${location.origin}/mcp`)}${field("ag-key", "Chave", key)}
    <p class="pt-n">Copie agora: a chave não aparece de novo. No agente, peça para criar um conector com esse endereço e cole a chave só quando ele pedir a credencial, nunca na conversa.</p>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button type="button" class="btn go" data-close>Pronto</button></div>`, (el) => {
    $$("[data-copy]", el).forEach((b) => b.onclick = async () => {
      const input = $(`#${b.dataset.copy}`, el);
      try { await navigator.clipboard.writeText(input.value); b.textContent = "Copiado"; } catch { input.focus(); input.select(); toast("Selecionado: use Copiar do aparelho"); }
    });
    el.addEventListener("close", () => { if (location.hash === "#/settings") renderSettings(); });
  });
}

async function renderSettings() {
  stopTimers();
  let st, hols, me;
  try { [st, hols, me] = await Promise.all([api("/api/settings"), api("/api/holidays"), api("/api/me")]); } catch (e) { return fail(e); }
  setSettings(st);
  S.bank = null;  // carga e feriados mudam aqui; Hoje calcula de novo
  const isAdmin = me.via === "google" && me.admin;
  let users = [];
  if (isAdmin) { try { users = await api("/api/users"); } catch (e) { /* lista fica vazia; seção some se der erro */ } }
  const agents = await api("/api/agents").catch(() => null);  // nulo: não deu para carregar
  const copies = isAdmin ? await api("/api/backups").catch(() => null) : null;
  const br = (iso) => iso.split("-").reverse().join("/"), lastCopy = copies?.files[0], past = st.target_history?.at(-1);
  if (at() !== "/settings") return;
  const y = new Date().getFullYear();
  const notifyOn = localStorage.getItem("ponto-notify") === "1";
  const block = (title, body, action = "") => `<header><h3>${title}</h3>${action}</header><div class="pt-bk">${body}</div>`;
  shell(area("<h2>Ajustes do Ponto</h2>", `<div class="ck pt-c pt-f">
    <section>
      ${block("Carga por dia", `<div class="pt-w">${WD_SHORT.map((w, i) => `<label>${w}${dur(`data-wd="${i}"`, st.weekday_targets[i])}</label>`).join("")}</div><p class="pt-n">Horas e minutos, como 08:00. Feriados cadastrados têm meta zero. Uma carga nova vale de hoje em diante.</p>${past ? listRow(`Até ${br(past.until)} vale a carga anterior`, weekText(past.targets), '<button class="pt-l" id="wd-past">Usar a nova em tudo</button>') : ""}`)}
      ${block("Pausas e lembretes", `<label>Meta de almoço, usada na saída prevista${dur('id="lunch"', st.lunch_goal_minutes)}</label><label>Avisar se a pausa passar de${dur('id="pause-alert"', st.pause_alert_minutes)}</label><label>Lembrar de encerrar a jornada depois de${dur('id="max-cont"', st.max_continuous_minutes)}</label>`)}
      ${block("Etiquetas", `<label>Separadas por vírgula<input id="tags" value="${esc(st.tags.join(", "))}" placeholder="Presencial, Home Office, Viagem"></label><label>Etiqueta de novos dias<select id="default-tag"><option value="">Nenhuma</option>${st.tags.map((t) => `<option ${t === st.default_tag ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`)}
    </section>
    <section>
      ${block("Feriados", `${me.holidays === false ? '<p class="pt-n">Valem para todas as contas. Só o administrador inclui ou remove.</p>' : `<div class="two2"><label>Data<input type="date" id="hol-date"></label><label>Nome<input id="hol-name" placeholder="Aniversário da cidade"></label></div><div class="row pt-ac"><button class="btn" id="import-br">${y < 2027 ? `Incluir os nacionais de ${y}` : "Incluir Carnaval e Corpus Christi"}</button><span class="grow"></span><button class="btn go" id="hol-add">Incluir</button></div><p class="pt-n">${y < 2027 ? "A partir de 2027, os nacionais contam sozinhos." : "Os nacionais já contam. Inclua os da cidade e os facultativos."}</p>`}
        <div id="hol-list">${hols.map((h) => listRow(esc(h.name), br(h.date), me.holidays === false ? "" : `<button class="pt-l" data-hdel="${h.id}" aria-label="Remover ${esc(h.name)}">Remover</button>`)).join("") || '<p class="pt-n">Nenhum feriado cadastrado.</p>'}</div>`)}
    </section>
    <section>
      ${block("Notificações", `<label class="p-cc"><input type="checkbox" id="notify" ${notifyOn ? "checked" : ""}>Avisar no navegador com o app aberto</label>
        <label>Endereço do ntfy ou webhook, para avisos com o app fechado<input id="webhook" type="url" value="${esc(st.webhook_url)}" placeholder="https://ntfy.sh/meu-topico-secreto"></label>
        <div class="two2 pt-en"><label>Formato<select id="wh-format"><option value="ntfy" ${st.webhook_format === "ntfy" ? "selected" : ""}>ntfy (texto)</option><option value="json" ${st.webhook_format === "json" ? "selected" : ""}>JSON</option></select></label><button class="btn" id="wh-test">Enviar um teste</button></div>`)}
      ${block(isAdmin ? "Exportação e backup" : "Exportação", `<div class="two2 pt-en"><label>Espelho de ponto do mês<input type="month" id="exp-month" value="${isoDate(new Date()).slice(0, 7)}"></label><button class="btn" id="exp-csv">Baixar CSV</button></div>${isAdmin ? listRow("Backup do banco", "Ponto e Planner, em um arquivo SQLite", '<a class="pt-l" href="/api/backup">Baixar</a>') : ""}${copies?.keep ? listRow("Backup automático", lastCopy ? `Um por dia, os ${copies.keep} últimos. O mais novo é de ${br(lastCopy.date)}` : "O primeiro sai em até meia hora", lastCopy ? `<a class="pt-l" href="/api/backups/${lastCopy.name}">Baixar</a>` : "") + '<p class="pt-n">As cópias automáticas ficam no próprio servidor. De vez em quando, baixe uma para guardar fora dele.</p>' : ""}`)}
      ${isAdmin ? block("Acesso ao app", `<div class="two2 pt-en iv"><label>Convidar uma conta Google<input id="inv-email" type="email" placeholder="nome@gmail.com"></label><button class="btn go" id="inv-add">Convidar</button></div><p class="pt-n">Cada pessoa vê só os próprios registros.</p><div id="user-list">${users.map(userRowHTML).join("") || '<p class="pt-n">Ninguém convidado ainda.</p>'}</div>`) : ""}
      ${block("Agentes de IA", `<div id="agents"><p class="pt-n">Ligue o Muse ou outro agente à sua conta. Ele consulta e, se você permitir, propõe mudanças. Nunca apaga nada.</p>${agents ? agents.map(agentRowHTML).join("") || '<p class="pt-n">Nenhum agente ligado.</p>' : '<p class="pt-n">Não foi possível carregar os agentes.</p>'}</div><div class="row pt-ac"><span class="grow"></span><button class="btn go" id="agent-add">Ligar um agente</button></div>`)}
      ${block("Sessão", listRow("Sair deste aparelho", '<span id="me"></span>', '<button class="pt-l" id="logout">Sair</button>') + `<p class="pt-n">Fuso: ${esc(st.timezone)}</p><p class="pt-n" id="app-version">Ponto v${APP_VERSION}</p>`)}
    </section></div>`), "settings", { title: "Ajustes", add: ADD });
  watchLine();
  $("#add-ev").onclick = () => eventSheet(viewDay(), null, () => { S.bank = null; loadToday().then(paintLine).catch(fail); });
  // versão do servidor: se for diferente, o celular ainda está com a cópia antiga do app
  fetch("/api/health", { cache: "no-store" }).then((r) => r.json()).then((h) => {
    const el = $("#app-version"); if (!el || !h.version) return;
    el.textContent = h.version === APP_VERSION ? `Orbita v${APP_VERSION}` : `App v${APP_VERSION} · servidor v${h.version}`;
    if (h.version !== APP_VERSION) el.append(". Toque em Atualizar, no topo, para carregar a versão nova.");
  }).catch(() => { const el = $("#app-version"); if (el) el.textContent = `Orbita v${APP_VERSION} · offline`; });

  const save = async (patch, msg = "Salvo") => {
    if (Object.values(patch).flat().some((v) => typeof v === "number" && Number.isNaN(v))) return toast("Use o formato HH:MM", true);
    try { setSettings(await api("/api/settings", { method: "PUT", body: patch })); toast(msg); vibrate(); } catch (e) { fail(e); }
  };
  const week = () => $$("[data-wd]").map((x) => hhmmToMin(x.value)), kept = st.target_history?.length || 0;
  if (past) $("#wd-past").onclick = async (e) => {
    const b = e.target;
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Confirmar"; return toast("Isso recalcula o banco de horas dos meses passados."); }
    await save({ weekday_targets: week(), targets_for_past: true }, "A carga vale para todos os dias"); renderSettings();
  };
  $$("[data-wd]").forEach((inp) => inp.onchange = async () => {
    await save({ weekday_targets: week() }, "Salvo. Vale de hoje em diante");
    if ((S.settings.target_history?.length || 0) !== kept) renderSettings();
  });
  $("#lunch").onchange = (e) => save({ lunch_goal_minutes: hhmmToMin(e.target.value) });
  $("#pause-alert").onchange = (e) => save({ pause_alert_minutes: hhmmToMin(e.target.value) });
  $("#max-cont").onchange = (e) => save({ max_continuous_minutes: hhmmToMin(e.target.value) });
  $("#tags").onchange = async (e) => { await save({ tags: e.target.value.split(",") }); renderSettings(); };
  $("#default-tag").onchange = (e) => save({ default_tag: e.target.value });
  $("#webhook").onchange = (e) => save({ webhook_url: e.target.value.trim() });
  $("#wh-format").onchange = (e) => save({ webhook_format: e.target.value });
  $("#wh-test").onclick = async () => { try { await api("/api/settings/test-webhook", { method: "POST" }); toast("Notificação de teste enviada"); } catch (e) { fail(e); } };
  $("#notify").onchange = async (e) => {
    if (e.target.checked) {
      const perm = "Notification" in window ? await Notification.requestPermission() : "denied";
      if (perm !== "granted") { e.target.checked = false; return toast("Permissão de notificação negada", true); }
    }
    localStorage.setItem("ponto-notify", e.target.checked ? "1" : "0");
    toast(e.target.checked ? "Alertas ativados" : "Alertas desativados");
  };
  if (me.holidays !== false) $("#hol-add").onclick = async () => {
    const date = $("#hol-date").value, name = $("#hol-name").value.trim();
    if (!date || !name) return toast("Informe data e nome", true);
    try { await api("/api/holidays", { method: "POST", body: { date, name } }); toast("Feriado adicionado"); renderSettings(); } catch (e) { fail(e); }
  };
  if (me.holidays !== false) $("#import-br").onclick = async () => {
    try { for (const [date, name] of brHolidays(y).filter(([, n]) => y < 2027 || /^(Carnaval|Corpus)/.test(n))) await api("/api/holidays", { method: "POST", body: { date, name } }); toast(`Feriados de ${y} incluídos`); renderSettings(); } catch (e) { fail(e); }
  };
  $$("[data-hdel]").forEach((b) => b.onclick = async () => { try { await api(`/api/holidays/${b.dataset.hdel}`, { method: "DELETE" }); renderSettings(); } catch (e) { fail(e); } });
  $("#agent-add").onclick = agentSheet;
  $$("[data-aghist]").forEach((b) => b.onclick = () => historySheet(b.dataset.aghist, b.dataset.name));
  $$("[data-agdel]").forEach((b) => b.onclick = async () => {
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Confirmar"; b.removeAttribute("aria-label"); return; }
    try { await api(`/api/agents/${b.dataset.agdel}`, { method: "DELETE" }); toast("Agente removido. A chave dele parou de funcionar."); renderSettings(); loadSug(); } catch (e) { fail(e); }
  });
  $("#exp-csv").onclick = () => { const m = $("#exp-month").value; if (m) location.href = `/api/export/csv?month=${m}`; };
  $("#me").textContent = me.via === "google" ? `Conectado como ${me.email}` : "";
  $("#logout").onclick = async () => {
    await loadPending();
    if (S.pending.length) {
      await syncNow();
      if (S.pending.length) return toast("Há marcações ainda não enviadas. Conecte-se à internet antes de sair.", true);
    }
    try { await api("/api/logout", { method: "POST" }); } catch (e) {
      // só o servidor apaga o login deste aparelho: sem ele, a tela de entrada enganaria
      if (e.status !== 401) return toast("Não deu para sair: você continua conectado. Tente de novo com internet.", true);
    }
    dropCopies();
    renderLogin();
  };

  if (isAdmin) {
    $("#inv-add").onclick = async () => {
      const email = $("#inv-email").value.trim();
      if (!email || !email.includes("@")) return toast("Informe um e-mail válido", true);
      try { await api("/api/users", { method: "POST", body: { email } }); toast("Convite adicionado"); renderSettings(); } catch (e) { fail(e); }
    };
    $$("[data-udel]").forEach((b) => b.onclick = async () => {
      if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Confirmar"; return; }
      try { await api(`/api/users/${encodeURIComponent(b.dataset.udel)}`, { method: "DELETE" }); toast("Acesso removido"); renderSettings(); } catch (e) { fail(e); }
    });
  }
}

// ---------------------------------------------------------------- atualizar
/** Espera a cópia nova do app ficar pronta no aparelho, para a página já abrir com ela. */
async function newCopy() {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return;
  const wait = new Promise((done) => setTimeout(done, 15000));
  await Promise.race([wait, (async () => {
    await reg.update();
    const worker = reg.installing || reg.waiting;
    if (worker) await new Promise((done) => { const check = () => /activated|redundant/.test(worker.state) && done(); worker.addEventListener("statechange", check); check(); });
  })().catch(() => {})]);
}
/** Botão do topo: envia o que está na fila e traz os dados; com versão nova no servidor, recarrega o app. */
async function refreshApp() {
  const busy = (on) => { const b = $("#upd"); if (b) { b.disabled = on; b.classList.toggle("spin", on); } };
  if (refreshApp.busy) return;
  refreshApp.busy = true; busy(true);
  try {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 8000);
    let health;
    try { health = await (await fetch("/api/health", { cache: "no-store", signal: ctrl.signal })).json(); }
    catch { return toast("Sem conexão. Tente de novo com internet.", true); }
    finally { clearTimeout(timer); }
    await syncNow();
    if (health.version && health.version !== APP_VERSION) { toast("Carregando a versão nova"); await newCopy(); return location.reload(); }
    if ($(".login")) return;  // o acesso venceu: a tela de entrada já está aberta
    if (closePlanner) { await (await import("/planner/planner.js")).refreshOpen({ sync: true }); loadSug(); } else await route();
    if (!$(".login")) toast("Atualizado");
  } finally { refreshApp.busy = false; busy(false); }
}

// ---------------------------------------------------------------- router
/** Uma resposta pode chegar depois de a pessoa mudar de tela: cada tela só se desenha se o endereço ainda for o dela. */
const at = () => location.hash.replace(/^#/, "") || "/";
const atHome = () => !/^\/(day\/|reports|settings$|ano$|planos$|agenda$)/.test(at());

async function route() {
  leavePlanner();
  closeSheet();
  const h = at();
  if (!await checkAccount()) return;
  await loadPending();
  try {
    // com cópia guardada, abre na hora com ela e atualiza em segundo plano
    const cs = localStorage.getItem(CACHE_KEY("/api/settings"));
    if (!S.settings && cs) { setSettings(JSON.parse(cs)); freshSettings(); }
    if (!S.settings) setSettings(await api("/api/settings"));
    const ch = localStorage.getItem(CACHE_KEY("/api/days-off"));
    if (ch && !S.holidays.length) S.holidays = JSON.parse(ch);
    api("/api/days-off").then((h) => (S.holidays = h)).catch(() => {});
  } catch (e) {
    if (e.status === 0) return renderOfflineFirstRun();
    return fail(e);
  }
  if (h !== at()) return;
  loadSug();
  if (h.startsWith("/day/")) return renderDay(h.slice(5));
  const month = /^\/reports\/(\d{4})-(\d{2})$/.exec(h);  // atalho do Planner: abre no mês pedido
  if (month) { Object.assign(S.rep, { mode: "month", anchor: new Date(+month[1], +month[2] - 1, 1) }); history.replaceState(null, "", "#/reports"); }
  if (month || h === "/reports") return renderReports();
  if (h === "/settings") return renderSettings();
  if (h === "/ano" || h === "/planos" || h === "/agenda") return renderPlanner(h.slice(1));
  try {
    const cd = localStorage.getItem(CACHE_KEY("/api/status?full=1"));
    if (cd) {
      // abre na hora com a última cópia + a fila do aparelho; o servidor atualiza depois
      if (!S.day) S.day = JSON.parse(cd);
      renderHome();
      refreshHome(true);
    } else {
      try { await loadToday(); } catch (e) { if (e.status !== 0) throw e; }  // offline sem cópia: dia vazio local
      renderHome();
      if (S.pending.length) syncNow();
    }
    loadConflicts();
    if (S.pendingAction) {
      const a = S.pendingAction; S.pendingAction = null; sessionStorage.removeItem("ponto-action");
      history.replaceState(null, "", "/" + location.hash);
      if (a === "stop") askStop();
      else if (a === "play" || a === "pause") doAction(a);
    }
  } catch (e) { fail(e); }
}

function renderOfflineFirstRun() {
  $("#root").innerHTML = `<div class="login"><div class="box"><img class="logo" src="/icons/logo.svg" alt="">
    <h1>Sem conexão</h1><p>Abra o Orbita com internet uma vez neste aparelho. Depois disso ele funciona offline.</p>
    <button class="btn go" onclick="location.reload()">Tentar de novo</button></div></div>`;
}

window.addEventListener("online", () => { setOffline(false); syncNow().then(() => $("#timer") && refreshHome(true)); });
window.addEventListener("offline", () => setOffline(true));
// outra aba entrou com outra conta: esta não pode continuar marcando na de antes
window.addEventListener("storage", (e) => { if (e.key === ACCOUNT && e.newValue && e.newValue !== S.owner) { forget(); S.owner = e.newValue; route(); } });
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "synced") loadPending().then(() => $("#timer") && refreshHome(true)); });

if (S.authError) history.replaceState(null, "", "/" + location.hash);
window.addEventListener("hashchange", () => { scrollTo(0, 0); route(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && $("#timer")) refreshHome(true); });
document.addEventListener("visibilitychange", loadSug);
setInterval(loadSug, 60000);
document.addEventListener("click", (e) => { if (e.target.closest("#sug")) sugSheet(); else if (e.target.closest("#upd")) refreshApp(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
route();
