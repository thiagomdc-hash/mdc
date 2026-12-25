/* Ponto — PWA (JS vanilla, sem build) */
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
const WD_SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const vibrate = (ms = 12) => navigator.vibrate && navigator.vibrate(ms);
const longDate = (d) => `${WD[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`;

const I = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.2" height="14" rx="1.4"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.4"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.6"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 20V11M12 20V5M19 20v-6"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
  right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.2" fill="currentColor"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.1 4.5 4.5 0 0 0 7 18Z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor" width="10" height="10"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
};
const EV_LABEL = { start: "Início da jornada", pause: "Pausa", resume: "Retorno", stop: "Fim do expediente" };
const APP_VERSION = "1.3.1";  // igual a APP_VERSION em main.py

const ST_LABEL = { idle: "Não iniciado", working: "Trabalhando", paused: "Em pausa", closed: "Encerrado" };

// ---------------------------------------------------------------- state
const S = {
  day: null, settings: null, holidays: [], pending: [], conflicts: [], offline: !navigator.onLine,
  syncing: false, ticker: null, poller: null, busy: false,
  rep: { mode: "week", anchor: new Date(), tag: "" },
  pendingAction: new URLSearchParams(location.search).get("action") || sessionStorage.getItem("ponto-action"),
  authError: new URLSearchParams(location.search).get("auth_error"),
  authCfg: null,
};

// ---------------------------------------------------------------- api
class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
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
  if (r.status === 401 && path !== "/api/login") { renderLogin(); throw new ApiError(401, "Não autenticado"); }
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  if (!r.ok) {
    let msg = data?.detail ?? `Erro ${r.status}`;
    if (Array.isArray(msg)) msg = msg.map((d) => d.msg).join("; ");
    throw new ApiError(r.status, msg);
  }
  if (isGet) { try { localStorage.setItem(CACHE_KEY(path), JSON.stringify(data)); } catch { /* cota cheia: ignora */ } }
  return data;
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
/* Dois espaços: Ponto e Planner. Cada um volta na última tela em que estava. */
const SPACES = {
  ponto: { label: "Ponto", home: "#/", tabs: [["home", "#/", "Hoje", "Ponto"], ["reports", "#/reports", "Relatórios", "Relatórios"]] },
  planner: { label: "Planner", home: "#/ano", tabs: [["ano", "#/ano", "Ano", "Ano"], ["planos", "#/planos", "Planos", "Planos"]] },
};
const spaceOf = (route) => (route === "ano" || route === "planos" ? "planner" : "ponto");
const lastScreen = (space) => {
  const saved = localStorage.getItem(`space:${space}`);
  return SPACES[space].tabs.some((t) => t[1] === saved) ? saved : SPACES[space].home;
};
const MENU_ICONS = {
  home: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>',
  reports: '<path d="M5.5 19v-7M12 19V5M18.5 19V9.5"/>',
  ano: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7"/>',
  planos: '<path d="M4 6h9M4 12h16M4 18h6"/>',
};

/** Moldura das telas. `route` é a aba acesa; `line`, a linha do dia; `add`, o botão da direita. */
function shell(content, route, { title = "", line = "", add = "", settings = "#/settings" } = {}) {
  const space = spaceOf(route), { tabs } = SPACES[space], planner = space === "planner";
  const current = tabs.find((t) => t[0] === route);
  if (current) localStorage.setItem(`space:${space}`, current[1]);
  document.documentElement.classList.toggle("ispt", !planner);
  const spaces = Object.keys(SPACES).map((k) => `<a href="${k === space ? current?.[1] || lastScreen(k) : lastScreen(k)}" ${k === space ? 'aria-current="true"' : ""}>${SPACES[k].label}</a>`).join("");
  const link = (t) => `<a href="${t[1]}" ${t[0] === route ? 'aria-current="page"' : ""}>`;
  $("#root").innerHTML = `
    <div class="wrap"><div class="fld">
      <nav id="esp" aria-label="Espaço">${spaces}</nav>
      <header class="row">${planner ? '<button class="btn sq" data-a="year" data-v="-1" aria-label="Ano anterior">‹</button>' : ""}<h1 id="yl">${title}</h1>${planner ? '<button class="btn sq" data-a="year" data-v="1" aria-label="Próximo ano">›</button>' : ""}<span class="grow"></span>
        <nav class="tabs" id="tabs" aria-label="Telas">${tabs.map((t) => `${link(t)}${t[2]}</a>`).join("")}</nav><span class="grow"></span>
        ${planner ? '<button class="lk" data-a="settings" style="padding:0 10px">Ajustes</button>' : `<a class="lk" href="${settings}" ${route === "settings" ? 'aria-current="page"' : ""} style="padding:0 10px">Ajustes</a>`}${add}</header>
      <div id="hd">${line}</div>
    </div><main id="v">${content}</main></div>
    <nav id="pb" aria-label="Menu"><div>${Object.values(SPACES).flatMap((s) => s.tabs).map((t) => `${link(t)}<svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[t[0]]}</svg><span>${t[3]}</span></a>`).join("")}</div></nav>`;
}

// ---------------------------------------------------------------- planner (carregado só quando aberto)
let closePlanner = null, plannerTurn = 0;
function leavePlanner() { plannerTurn++; closePlanner?.(); closePlanner = null; }

async function renderPlanner(screen) {
  stopTimers();
  const turn = ++plannerTurn;
  document.title = "Planner";
  shell('<div class="be"><p class="mut">Abrindo…</p></div>', screen, {
    add: `<button class="btn go" data-a="${screen === "planos" ? "new-plan" : "new"}">${screen === "planos" ? "+ Categoria" : "+ Data"}</button>` });
  try {
    if (!$("#planner-css")) await new Promise((ok, no) => {
      const css = Object.assign(document.createElement("link"), { id: "planner-css", rel: "stylesheet", href: "/planner/planner.css", onload: ok });
      css.onerror = () => { css.remove(); no(new Error("estilo do Planner")); };
      document.head.append(css);
    });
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

function sheet(html, onMount) {
  const root = $("#modal-root");
  root.innerHTML = `<div class="scrim"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  const scrim = $(".scrim", root);
  const close = () => { root.innerHTML = ""; document.removeEventListener("keydown", onKey); };
  const onKey = (e) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  scrim.addEventListener("click", (e) => e.target === scrim && close());
  $$("[data-close]", root).forEach((b) => b.addEventListener("click", close));
  onMount?.($(".sheet", root), close);
  setTimeout(() => $(".sheet [autofocus]", root)?.focus(), 60);
  return close;
}

// ---------------------------------------------------------------- login
const AUTH_ERRORS = {
  email: "Esta conta Google não tem acesso a este Ponto.",
  denied: "Login com Google cancelado.",
  state: "A sessão de login expirou. Tente de novo.",
  token: "Não foi possível validar o login com o Google.",
  config: "Login com Google não está configurado no servidor.",
};
const GOOGLE_G = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

async function renderLogin() {
  stopTimers(); leavePlanner();
  if (!S.authCfg) S.authCfg = await fetch("/api/auth/config").then((r) => r.json()).catch(() => ({ pin: true, google: false }));
  const { pin, google } = S.authCfg;
  const sub = google && pin ? "Entre com sua conta Google ou com o PIN" : google ? "Entre com sua conta Google" : pin ? "Digite seu PIN para continuar" : "Nenhum método de login configurado no servidor.";
  $("#root").innerHTML = `
    <div class="login"><div class="box view">
      <img class="logo" src="/icons/icon.svg" alt="">
      <h1>Ponto</h1><p>${sub}</p>
      ${S.authError ? `<div class="alert" role="alert" style="text-align:left;margin:0 0 16px">${I.alert}<span>${esc(AUTH_ERRORS[S.authError] || "Falha no login.")}</span></div>` : ""}
      ${google ? `<a class="btn block google" id="google-btn" href="/api/auth/google/login">${GOOGLE_G}<span>Fazer login com o Google</span></a>` : ""}
      ${google && pin ? `<div class="divider"><span>ou</span></div>` : ""}
      ${pin ? `<form id="login-form">
        <input class="input pin" id="pin" type="password" inputmode="numeric" autocomplete="current-password" aria-label="PIN" ${google ? 'placeholder="PIN"' : "autofocus"}>
        <button class="btn ${google ? "" : "primary"} block" type="submit">Entrar com PIN</button>
      </form>` : ""}
    </div></div>`;
  S.authError = null;
  $("#google-btn")?.addEventListener("click", (e) => {
    if (S.pendingAction) sessionStorage.setItem("ponto-action", S.pendingAction);
    e.currentTarget.classList.add("busy");
  });
  const f = $("#login-form");
  if (!f) return;
  if (!google) setTimeout(() => $("#pin").focus(), 50);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/login", { method: "POST", body: { pin: $("#pin").value } });
      route();
    } catch (err) {
      f.classList.remove("shake"); void f.offsetWidth; f.classList.add("shake");
      $("#pin").value = ""; toast(err.message, true);
    }
  });
}

// ---------------------------------------------------------------- cálculo local (funciona offline)
const TRANS = { idle: { start: "working" }, working: { pause: "paused", stop: "closed" }, paused: { resume: "working", stop: "closed" }, closed: { resume: "working" } };
const ACTION_MAP = { play: { idle: "start", paused: "resume", closed: "resume" }, pause: { working: "pause" }, stop_end: { working: "stop", paused: "stop" }, stop_pause: { working: "pause" } };
const tsMs = (ts) => new Date(ts).getTime();
const nowIso = (d = new Date()) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const replay = (events) => events.reduce((st, e) => TRANS[st]?.[e.event_type] ?? st, "idle");

function targetFor(dateStr) {
  if (S.holidays.some((h) => h.date === dateStr)) return 0;
  const wd = (parseDate(dateStr).getDay() + 6) % 7;
  return S.settings?.weekday_targets?.[wd] ?? 480;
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
  const known = new Set((p?.events || []).map((e) => e.client_id).filter(Boolean));
  for (const it of S.pending) {
    if (known.has(it.client_id)) continue;
    const st = p ? replay(p.events) : "idle";
    if (!p || (it.event_type === "start" && (st === "idle" || st === "closed") && p.work_date !== it.ts.slice(0, 10))) p = emptyDay(it.ts.slice(0, 10));
    p.events.push({ id: `p-${it.client_id}`, client_id: it.client_id, event_type: it.event_type, ts: it.ts, note: it.note, source: "pending", pending: true });
  }
  if (!p || (p.work_date !== today && ["idle", "closed"].includes(replay(p.events)))) p = emptyDay(today);
  const c = computeLocal(p.events);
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
  const c = computeLocal(p.events);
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
async function loadPending() { try { S.pending = await OUTBOX.all(); } catch { S.pending = []; } }

function registerBackgroundSync() {
  navigator.serviceWorker?.ready.then((reg) => reg.sync?.register("ponto-sync")).catch(() => {});
}

async function syncNow() {
  if (S.syncing) return;
  S.syncing = true; updateSyncPill();
  try {
    const data = await OUTBOX.flush();
    setOffline(false);
    if (data) {
      S.day = data.status;
      try { localStorage.setItem(CACHE_KEY("/api/status?full=1"), JSON.stringify(data.status)); } catch { /* ignora */ }
      await loadPending();
      const n = data.results.filter((r) => r.status === "applied").length;
      if (data.results.some((r) => r.status === "conflict")) await loadConflicts();
      if (n) toast(`${n} marcaç${n === 1 ? "ão enviada" : "ões enviadas"} ao servidor`);
      if ($("#timer")) renderHome();
    }
  } catch (e) {
    if (e.status === 401) renderLogin();
    else if (!e.status) setOffline(true);
  } finally { S.syncing = false; updateSyncPill(); }
}

async function loadConflicts() {
  try { S.conflicts = await api("/api/conflicts"); } catch { /* mantém os anteriores */ }
  renderConflicts();
}

function renderConflicts() {
  const el = $("#conflicts"); if (!el) return;
  el.innerHTML = S.conflicts.map((c) => `<div class="alert"><span style="flex:1">${I.alert}</span>
    <span style="flex:100"><b>Marcação offline não aplicada.</b> ${esc(c.reason)}
      <span class="inline" style="margin-top:8px"><a class="chip" href="#/day/${c.ts.slice(0, 10)}">Abrir dia</a>
      <button class="chip ghost" data-dismiss="${c.id}">Dispensar</button></span></span></div>`).join("");
  $$("[data-dismiss]", el).forEach((b) => b.onclick = async () => {
    try { await api(`/api/conflicts/${b.dataset.dismiss}/dismiss`, { method: "POST" }); S.conflicts = S.conflicts.filter((c) => String(c.id) !== b.dataset.dismiss); renderConflicts(); } catch (e) { fail(e); }
  });
}

function updateSyncPill() {
  const el = $("#sync-pill"); if (!el) return;
  const n = S.pending.length;
  let txt = "", cls = "";
  if (S.offline) { txt = n ? `Sem internet · ${n} marcaç${n === 1 ? "ão aguardando" : "ões aguardando"} envio` : "Sem internet · as marcações serão enviadas depois"; cls = "off"; }
  else if (n) { txt = S.syncing ? "Enviando marcações…" : `${n} marcaç${n === 1 ? "ão aguardando" : "ões aguardando"} envio`; cls = "wait"; }
  el.className = `sync-pill ${cls}`; el.hidden = !txt;
  el.innerHTML = txt ? `${I.cloud}<span>${txt}</span>` : "";
}

// ---------------------------------------------------------------- home / day
async function loadToday() {
  S.day = await api("/api/status?full=1");
  return S.day;
}

function timelineHTML(p, editable = true) {
  const evs = p.events || [];
  if (!evs.length) return `<div class="empty"><div class="big">◷</div>Nenhuma marcação ainda.<br>Toque em ▶ para iniciar o dia.</div>`;
  let out = "";
  evs.forEach((e, i) => {
    if (i > 0) {
      const prev = evs[i - 1];
      const gap = (new Date(e.ts) - new Date(prev.ts)) / 1000;
      const kind = prev.event_type === "pause" ? "em pausa" : prev.event_type === "stop" ? "fora" : "trabalhando";
      out += `<div class="tl-gap num">${hm(gap)} ${kind}</div>`;
    }
    const edited = e.pending ? `<span class="badge wait">aguardando envio</span>` :
      e.original_ts ? `<span class="badge edit" title="Original: ${esc(e.original_ts.slice(11))}">editado</span>` :
      e.source === "manual" ? `<span class="badge edit">manual</span>` : e.source === "offline" ? `<span class="badge tag">offline</span>` : "";
    out += `<button class="tl-item ev-${e.event_type}" data-ev="${e.id}" ${editable ? "" : "disabled"}>
      <span class="tl-dot"></span>
      <span><div class="tl-label">${EV_LABEL[e.event_type]} ${edited}</div>${e.note ? `<div class="tl-note">${esc(e.note)}</div>` : ""}</span>
      <span class="tl-time">${e.ts.slice(11, 19)}</span>
    </button>`;
  });
  return `<div class="timeline">${out}</div>`;
}

function renderHome() {
  const p = viewDay();
  const d = parseDate(p.work_date);
  const isToday = p.work_date === isoDate(new Date());
  const st = p.state;
  const off = p.holiday ? `<span class="badge off">${I.star} ${esc(p.holiday)}</span>` : p.is_weekend ? `<span class="badge off">Fim de semana</span>` : "";
  const ctrlPlayLabel = st === "idle" ? "Iniciar" : st === "working" ? "Trabalhando" : "Retomar";
  shell(`
    <header class="topbar">
      <div><div class="eyebrow">${isToday ? "Hoje" : "Jornada aberta desde"}</div><h1 class="title">${longDate(d)}</h1></div>
      <button class="chip ${p.tag ? "" : "ghost"}" id="tag-btn">${I.tag}${esc(p.tag || "Etiqueta")}</button>
    </header>
    <div id="sync-pill" class="sync-pill" hidden></div>
    <div id="conflicts"></div>
    <section class="hero state-${st}" id="hero" data-state="${st}" data-date="${p.work_date}">
      <div class="state-pill"><span class="dot"></span><span id="st-label">${ST_LABEL[st]}</span></div> ${off}
      <div class="timer" id="timer" aria-live="off">00:00<span class="sec">:00</span></div>
      <div class="timer-sub" id="timer-sub"></div>
      <div class="progress"><i id="prog"></i></div>
      <div class="progress-meta num"><span id="prog-l"></span><span id="prog-r"></span></div>
      <div class="player">
        <button class="ctrl pause" id="b-pause" aria-label="Pausar" ${st === "working" ? "" : "disabled"}>${I.pause}<span class="lbl">Pausa</span></button>
        <button class="ctrl primary" id="b-play" aria-label="${ctrlPlayLabel}" ${st === "working" ? "disabled" : ""}>${I.play}<span class="lbl">${ctrlPlayLabel}</span></button>
        <button class="ctrl stop" id="b-stop" aria-label="Encerrar" ${st === "working" || st === "paused" ? "" : "disabled"}>${I.stop}<span class="lbl">Encerrar</span></button>
      </div>
      <div class="player-spacer"></div>
    </section>
    <div id="alerts"></div>
    <section class="card exit-card state-${st}" id="exit-card"></section>
    <section class="stats">
      <div class="card stat"><div class="k">Trabalhado</div><div class="v num" id="s-worked">—</div></div>
      <div class="card stat"><div class="k">Pausas</div><div class="v num" id="s-pause">—</div></div>
      <div class="card stat"><div class="k">Saldo</div><div class="v num" id="s-bal">—</div></div>
    </section>
    <div class="section-head"><span class="section-title">Linha do tempo</span><a class="link" href="#/day/${p.work_date}">Detalhes</a></div>
    <section class="card">${timelineHTML(p)}
      <div class="add-row"><button class="chip ghost" id="add-ev">${I.plus} Marcação manual</button></div>
    </section>
  `, "home", { title: "Hoje" });

  $("#b-play").onclick = (e) => doAction("play", e.currentTarget);
  $("#b-pause").onclick = (e) => doAction("pause", e.currentTarget);
  $("#b-stop").onclick = () => askStop();
  $("#tag-btn").onclick = () => tagSheet(p.work_date, p.tag, () => refreshHome());
  $("#add-ev").onclick = () => eventSheet(p, null, () => refreshHome());
  bindTimeline(p, () => refreshHome());
  updateSyncPill();
  renderConflicts();
  tick();
  startTimers();
}

function tick() {
  if (!$("#timer")) return;
  const p = viewDay();
  if (p.state !== $("#hero")?.dataset.state || p.work_date !== $("#hero")?.dataset.date) return renderHome();
  const L = live(p);
  const t = hms(L.worked);
  $("#timer").innerHTML = `${t.slice(0, 5)}<span class="sec">${t.slice(5)}</span>`;
  const sub = p.state === "paused" ? `Em pausa há ${hm(L.curPause)}` :
    p.state === "idle" ? "Pronto para começar" :
    p.state === "closed" ? `Encerrado às ${p.last_event.ts.slice(11, 16)}` :
    `Desde ${p.first_start ? p.first_start.slice(11, 16) : "--:--"}`;
  $("#timer-sub").textContent = sub;
  const pct = L.target ? Math.min(100, (L.worked / L.target) * 100) : 0;
  $("#prog").style.width = pct + "%";
  $("#prog-l").textContent = L.target ? `${Math.floor(pct)}% da meta` : "Sem meta hoje";
  $("#prog-r").textContent = L.target ? `Meta ${hm(L.target)}` : "";
  $("#s-worked").textContent = hm(L.worked);
  $("#s-pause").textContent = hm(L.pause);
  const bal = $("#s-bal");
  bal.textContent = L.target || L.worked ? hm(L.balance, true) : "—";
  bal.className = "v num " + (L.balance >= 0 ? "pos" : p.state === "closed" ? "neg" : "");

  // card "Hora de ir embora"
  const ex = $("#exit-card");
  const R = 23.5, C = 2 * Math.PI * R;
  const ring = `<svg class="exit-ring" viewBox="0 0 54 54"><circle class="bg" cx="27" cy="27" r="${R}"/><circle class="fg" cx="27" cy="27" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/></svg>`;
  let k = "Hora de ir embora", v = "—", s = "";
  if (p.state === "idle") { s = L.target ? `Meta de hoje: ${hm(L.target)}` : "Dia sem meta configurada"; v = "--:--"; }
  else if (p.state === "closed") { k = "Expediente encerrado"; v = p.last_event.ts.slice(11, 16); s = `Saldo do dia ${hm(L.balance, true)}`; }
  else if (!L.target) { k = "Dia sem meta"; v = hm(L.worked); s = "Tudo conta como extra"; }
  else if (L.remaining <= 0) { k = "Meta atingida"; v = "Agora"; s = `Extra de ${hm(L.balance)}`; }
  else {
    v = fmtClock(L.exit);
    s = L.exitLunch ? `Com ${p.pauses_count === 0 ? "almoço" : "restante do almoço"}: ${fmtClock(L.exitLunch)}` : `Faltam ${hm(L.remaining)}`;
    if (p.state === "paused") s = `Se retomar agora · ${s}`;
  }
  ex.innerHTML = `<div><div class="k">${k}</div><div class="v num">${v}</div><div class="s">${s}</div></div>${ring}`;

  // alertas (pausa longa / jornada longa / meta)
  const alerts = [];
  const sset = S.settings;
  if (sset) {
    if (p.state === "paused" && L.curPause > sset.pause_alert_minutes * 60) alerts.push({ k: "pause", m: `Pausa passou de ${hm(sset.pause_alert_minutes * 60)} (agora ${hm(L.curPause)}).` });
    if (p.first_start && (p.state === "working" || p.state === "paused")) {
      const span = (Date.now() - new Date(p.first_start).getTime()) / 1000;
      if (span > sset.max_continuous_minutes * 60) alerts.push({ k: "long", m: `Jornada aberta há ${hm(span)}. Esqueceu de encerrar?` });
    }
  }
  if (p.state === "working" && L.target && L.remaining <= 0) alerts.push({ k: "goal", ok: true, m: "Meta do dia atingida. Bom trabalho — hora de ir embora!" });
  const key = alerts.map((a) => a.k).join(",");
  if ($("#alerts").dataset.k !== key) {
    $("#alerts").dataset.k = key;
    $("#alerts").innerHTML = alerts.map((a) => `<div class="alert ${a.ok ? "ok" : ""}">${a.ok ? I.check : I.alert}<span>${esc(a.m)}</span></div>`).join("");
    alerts.forEach((a) => notify(a.k, a.m, p));
  }
  document.title = p.state === "working" ? `${t.slice(0, 5)} · Ponto` : "Ponto";
}

function notify(kind, msg, p) {
  if (localStorage.getItem("ponto-notify") !== "1" || !("Notification" in window) || Notification.permission !== "granted") return;
  const id = `${p.work_date}:${kind}:${p.last_event?.ts}`;
  if (sessionStorage.getItem(id)) return;
  sessionStorage.setItem(id, "1");
  navigator.serviceWorker?.ready.then((reg) => reg.showNotification("Ponto", { body: msg, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", tag: kind }))
    .catch(() => new Notification("Ponto", { body: msg }));
}

function startTimers() {
  stopTimers();
  S.ticker = setInterval(tick, 1000);
  S.poller = setInterval(() => !document.hidden && refreshHome(true), 30000);
}
function stopTimers() { clearInterval(S.ticker); clearInterval(S.poller); }

const dayKey = () => { const p = viewDay(); return `${p.work_date}:${p.state}:${p.events.length}:${p.tag}`; };
async function refreshHome(silent = false) {
  try {
    const prev = dayKey();
    if (S.pending.length) await syncNow();
    await loadToday();
    if (!silent || prev !== dayKey() || !$("#timer")) renderHome(); else tick();
  } catch (e) { if (!silent) fail(e); }
}

/** Toque nos botões: grava na fila do aparelho (funciona offline) e tenta enviar na hora. */
async function doAction(action, btn) {
  if (S.busy) return;
  S.busy = true; vibrate();
  try {
    const p = viewDay();
    const today = isoDate(new Date());
    const state = p.state === "closed" && p.work_date !== today ? "idle" : p.state;
    const evType = ACTION_MAP[action][state];
    if (!evType) { toast("Ação indisponível agora", true); return; }
    const now = new Date();
    let ts = nowIso(now);
    const lastTs = p.events.at(-1)?.ts;
    if (lastTs && ts <= lastTs) ts = nowIso(new Date(tsMs(lastTs) + 1000));  // ordem estritamente crescente
    await OUTBOX.add({ client_id: crypto.randomUUID(), action, ts, event_type: evType, note: null });
    await loadPending();
    if (location.hash && location.hash !== "#/") location.hash = "#/";
    renderHome();
    const st = viewDay().state;
    const b = action === "pause" ? $("#b-pause") : $("#b-play");
    (st === "closed" ? $("#hero") : b)?.classList.add("pop");
    toast({ working: "▶ Jornada em andamento", paused: "❚❚ Pausa registrada", closed: "■ Expediente encerrado" }[st] + (S.offline ? " (offline)" : ""));
    vibrate(st === "closed" ? [10, 60, 10] : 18);
    registerBackgroundSync();
    syncNow();
  } catch (e) { toast("Não foi possível registrar: " + (e.message || e), true); }
  finally { S.busy = false; btn?.classList.remove("busy"); }
}

function askStop() {
  vibrate();
  sheet(`
    <h3>Encerrar o expediente?</h3>
    <p>Você está encerrando o expediente de hoje ou fazendo apenas uma pausa?</p>
    <div class="actions">
      <button class="btn primary block" id="st-end">${I.stop} Encerrar Dia</button>
      <button class="btn block" id="st-pause" ${viewDay().state === "working" ? "" : "disabled"}>${I.pause} Apenas Pausa</button>
      <button class="btn block" data-close style="background:transparent;border-color:transparent;color:var(--muted)">Cancelar</button>
    </div>`, (el, close) => {
    $("#st-end", el).onclick = () => { close(); doAction("stop_end", $("#b-stop")); };
    $("#st-pause", el).onclick = () => { close(); doAction("stop_pause", $("#b-pause")); };
  });
}

function bindTimeline(p, after) {
  $$(".tl-item[data-ev]").forEach((b) => b.addEventListener("click", () => {
    const ev = p.events.find((e) => String(e.id) === b.dataset.ev);
    if (ev?.pending) return toast("Esta marcação ainda não foi enviada. Poderá ser corrigida depois do envio.");
    eventSheet(p, ev, after);
  }));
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
  const opts = Object.entries(EV_LABEL).map(([k, v]) => `<option value="${k}" ${k === type ? "selected" : ""}>${v}</option>`).join("");
  sheet(`
    <h3>${isNew ? "Nova marcação" : "Editar marcação"}</h3>
    <p>${longDate(parseDate(p.work_date))}</p>
    <form class="form" id="ev-form">
      <div class="row2">
        <label>Tipo<select class="input select" name="type">${opts}</select></label>
        <label>Horário<input class="input" type="time" step="1" name="time" value="${defTime}" required autofocus></label>
      </div>
      <label>Justificativa / observação<textarea class="input" name="note" placeholder="Ex.: esqueci de bater o ponto na volta do almoço">${esc(ev?.note || "")}</textarea></label>
      ${ev?.original_ts ? `<div class="orig">Horário original registrado: <b class="num">${ev.original_ts.slice(11)}</b></div>` : ""}
    </form>
    <div class="actions">
      <button class="btn primary block" id="ev-save">Salvar</button>
      ${isNew ? "" : `<button class="btn danger block" id="ev-del">Excluir marcação</button>`}
      <button class="btn block" data-close style="background:transparent;border-color:transparent;color:var(--muted)">Cancelar</button>
    </div>`, (el, close) => {
    const f = $("#ev-form", el);
    const save = async (e) => {
      e?.preventDefault();
      const body = { event_type: f.type.value, time: f.time.value, note: f.note.value.trim() || null };
      try {
        if (isNew) await api(`/api/day/${p.work_date}/events`, { method: "POST", body });
        else await api(`/api/events/${ev.id}`, { method: "PATCH", body: { ...body, note: f.note.value.trim() } });
        close(); toast("Marcação salva"); after();
      } catch (err) { fail(err); }
    };
    f.onsubmit = save;
    $("#ev-save", el).onclick = save;
    const del = $("#ev-del", el);
    if (del) del.onclick = async () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Toque de novo para excluir"; return; }
      try { await api(`/api/events/${ev.id}`, { method: "DELETE" }); close(); toast("Marcação excluída"); after(); } catch (err) { fail(err); }
    };
  });
}

function tagSheet(workDate, current, after) {
  const tags = S.settings?.tags || [];
  const chip = (t, label) => `<button class="chip ${t === (current || "") ? "selected" : ""}" data-t="${esc(t)}">${esc(label)}</button>`;
  sheet(`
    <h3>Etiqueta do dia</h3><p>Marque como foi a jornada para filtrar nos relatórios.</p>
    <div class="inline" style="margin-bottom:18px">${tags.map((t) => chip(t, t)).join("")}${chip("", "Sem etiqueta")}</div>
    <button class="btn block" data-close>Fechar</button>`, (el, close) => {
    $$("[data-t]", el).forEach((b) => b.onclick = async () => {
      try { await api(`/api/day/${workDate}`, { method: "PATCH", body: { tag: b.dataset.t } }); vibrate(); close(); after(); } catch (e) { fail(e); }
    });
  });
}

async function renderDay(dateStr) {
  stopTimers();
  try {
    const p = await api(`/api/day/${dateStr}`);
    const d = parseDate(dateStr);
    const tagBtn = `<button class="chip ${p.tag ? "" : "ghost"}" id="tag-btn">${I.tag}${esc(p.tag || "Etiqueta")}</button>`;
    const off = p.holiday ? `<span class="badge off">${I.star} ${esc(p.holiday)}</span>` : p.is_weekend ? `<span class="badge off">Fim de semana</span>` : "";
    shell(`
      <header class="topbar">
        <div style="display:flex;gap:12px;align-items:center">
          <button class="icon-btn" onclick="history.length > 1 ? history.back() : (location.hash = '#/reports')" aria-label="Voltar">${I.left}</button>
          <div><div class="eyebrow">${d.getFullYear()} ${off}</div><h1 class="title">${longDate(d)}</h1></div>
        </div>${tagBtn}
      </header>
      <section class="stats" style="margin-top:0">
        <div class="card stat"><div class="k">Trabalhado</div><div class="v num">${hm(p.worked_seconds)}</div></div>
        <div class="card stat"><div class="k">Pausas</div><div class="v num">${hm(p.pause_seconds)}</div></div>
        <div class="card stat"><div class="k">Saldo · meta ${hm(p.target_minutes * 60)}</div><div class="v num ${p.balance_seconds >= 0 ? "pos" : "neg"}">${hm(p.balance_seconds, true)}</div></div>
      </section>
      <div class="section-head"><span class="section-title">Marcações</span><span class="link">Toque para corrigir</span></div>
      <section class="card">${timelineHTML(p)}
        <div class="add-row">
          <button class="chip ghost" id="add-ev">${I.plus} Adicionar marcação</button>
          ${p.events?.length ? `<button class="chip ghost danger" id="clear-day">Limpar dia</button>` : ""}
        </div>
      </section>
      <div class="section-head"><span class="section-title">Observação do dia</span></div>
      <section class="card" style="padding:12px"><textarea class="input wide" id="day-note" placeholder="Ex.: reunião externa, compensação de horas…">${esc(p.note || "")}</textarea></section>
    `, "day", { title: "Dia" });
    const again = () => renderDay(dateStr);
    $("#tag-btn").onclick = () => tagSheet(dateStr, p.tag, again);
    $("#add-ev").onclick = () => eventSheet(p, null, again);
    const clearBtn = $("#clear-day");
    if (clearBtn) clearBtn.onclick = async () => {
      if (clearBtn.dataset.armed !== "1") {
        clearBtn.dataset.armed = "1"; clearBtn.textContent = "Toque de novo para limpar o dia";
        return;
      }
      try { await api(`/api/day/${dateStr}/events`, { method: "DELETE" }); toast("Dia limpo"); again(); } catch (err) { fail(err); }
    };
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
  if (S.rep.mode === "month") return `${MONTHS[s.getMonth()][0].toUpperCase()}${MONTHS[s.getMonth()].slice(1)} ${s.getFullYear()}`;
  const m = (d) => MONTHS[d.getMonth()].slice(0, 3);
  return s.getMonth() === e.getMonth() ? `${s.getDate()} – ${e.getDate()} ${m(e)}` : `${s.getDate()} ${m(s)} – ${e.getDate()} ${m(e)}`;
}

async function renderReports() {
  stopTimers();
  const [s, e] = periodRange();
  const tags = S.settings?.tags || [];
  shell(`
    <header class="topbar"><div><div class="eyebrow">Relatórios</div><h1 class="title">Sua jornada</h1></div>
      <select class="select" id="tag-filter" aria-label="Filtrar por etiqueta">
        <option value="">Todas as etiquetas</option>${tags.map((t) => `<option ${t === S.rep.tag ? "selected" : ""}>${esc(t)}</option>`).join("")}
      </select>
    </header>
    <div class="toolbar">
      <div class="segmented" role="tablist">
        <button class="${S.rep.mode === "week" ? "on" : ""}" data-mode="week">Semana</button>
        <button class="${S.rep.mode === "month" ? "on" : ""}" data-mode="month">Mês</button>
      </div>
      <div class="period">
        <button class="icon-btn" id="prev" aria-label="Período anterior">${I.left}</button>
        <span class="label">${periodLabel([s, e])}</span>
        <button class="icon-btn" id="next" aria-label="Próximo período">${I.right}</button>
      </div>
    </div>
    <div id="rep-body"><div class="skeleton" style="height:420px;margin-top:16px"></div></div>
  `, "reports", { title: "Relatórios" });
  $$("[data-mode]").forEach((b) => b.onclick = () => { S.rep.mode = b.dataset.mode; renderReports(); });
  const shift = (n) => {
    const a = S.rep.anchor;
    S.rep.anchor = S.rep.mode === "week" ? addDays(a, 7 * n) : new Date(a.getFullYear(), a.getMonth() + n, 1);
    renderReports();
  };
  $("#prev").onclick = () => shift(-1);
  $("#next").onclick = () => shift(1);
  $("#tag-filter").onchange = (ev) => { S.rep.tag = ev.target.value; renderReports(); };

  try {
    const rep = await api(`/api/report?start=${isoDate(s)}&end=${isoDate(e)}${S.rep.tag ? `&tag=${encodeURIComponent(S.rep.tag)}` : ""}`);
    const sm = rep.summary;
    const visible = rep.days.filter((d) => d.included && !d.future).reverse();
    $("#rep-body").innerHTML = `
      <section class="kpis">
        <div class="card kpi"><div class="k">Média diária</div><div class="v num">${sm.average}</div><div class="s">${sm.days_worked} dia${sm.days_worked === 1 ? "" : "s"} trabalhado${sm.days_worked === 1 ? "" : "s"}</div></div>
        <div class="card kpi"><div class="k">Banco de horas</div><div class="v num ${sm.bank_seconds >= 0 ? "pos" : "neg"}">${sm.bank}</div><div class="s">Total ${sm.total_worked}</div></div>
        <div class="card kpi"><div class="k">Acima da meta</div><div class="v num">${sm.days_above_target}</div><div class="s">${sm.days_on_off_days ? `+${sm.days_on_off_days} em folga/feriado` : "dias no período"}</div></div>
      </section>
      <section class="card chart-card"><div id="chart"></div>
        <div class="legend">
          <span><i style="background:var(--work)"></i>Meta cumprida</span>
          <span><i style="background:var(--work);opacity:.5"></i>Abaixo da meta</span>
          <span><i style="background:var(--off)"></i>Fim de semana / feriado</span>
          <span><i class="dash"></i>Meta diária</span>
        </div>
        <div class="tooltip" id="tt"></div>
      </section>
      <div class="section-head"><span class="section-title">Histórico</span>
        <a class="link" href="/api/export/csv?month=${isoDate(s).slice(0, 7)}${S.rep.tag ? `&tag=${encodeURIComponent(S.rep.tag)}` : ""}">${S.rep.mode === "month" ? "Exportar CSV" : ""}</a></div>
      <section class="card list">${visible.length ? visible.map(rowHTML).join("") : `<div class="empty">Sem registros neste período.</div>`}</section>`;
    drawChart($("#chart"), rep.days.filter((d) => d.included || S.rep.tag === ""));
    $$(".row[data-date]").forEach((r) => r.onclick = () => (location.hash = `#/day/${r.dataset.date}`));
  } catch (err) { fail(err); }
}

function rowHTML(d) {
  const dt = parseDate(d.date);
  const off = d.is_weekend || d.holiday;
  const badges = [
    d.holiday ? `<span class="badge off">${I.star} ${esc(d.holiday)}</span>` : d.is_weekend ? `<span class="badge off">Fim de semana</span>` : "",
    d.tag ? `<span class="badge tag">${esc(d.tag)}</span>` : "",
    d.state === "working" || d.state === "paused" ? `<span class="badge live">em andamento</span>` : "",
  ].join("");
  const span = d.first_in ? `${d.first_in} → ${d.last_out || "…"}` : off ? "Folga" : "Sem registro";
  const empty = !d.worked_seconds;
  return `<button class="row ${off ? "off" : ""} ${empty && off ? "dim" : ""}" data-date="${d.date}">
    <div class="dt"><b>${pad(dt.getDate())}</b><span>${d.weekday}</span></div>
    <div><div class="main num">${span}</div><div class="meta">${d.pause_seconds ? `Pausas ${hm(d.pause_seconds)}` : ""} ${badges}</div></div>
    <div class="right num"><b>${hm(d.worked_seconds)}</b><small class="${d.balance_seconds > 0 ? "pos" : d.balance_seconds < 0 ? "neg" : ""}">${d.target_minutes || d.worked_seconds ? hm(d.balance_seconds, true) : ""}</small></div>
  </button>`;
}

function drawChart(el, days) {
  const W = Math.max(300, el.clientWidth || 600), H = 240;
  const P = { l: 34, r: 12, t: 16, b: 26 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const targets = days.map((d) => d.target_minutes).filter((t) => t > 0);
  const freq = {}; targets.forEach((t) => (freq[t] = (freq[t] || 0) + 1));
  const goal = targets.length ? +Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0] * 60 : 0;
  const maxH = Math.max(...days.map((d) => d.worked_seconds), goal, 3600) / 3600;
  let yMax = Math.ceil((maxH + 0.5) / 2) * 2;
  const step = yMax > 14 ? 4 : 2;
  yMax = Math.ceil(yMax / step) * step;
  const y = (sec) => P.t + ih - (sec / 3600 / yMax) * ih;
  const slot = iw / days.length;
  const bw = Math.min(34, slot * 0.58);
  const r = Math.min(6, bw / 2);
  const today = isoDate(new Date());
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Horas trabalhadas por dia">
    <defs><pattern id="today-stripes" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="6" style="fill:var(--work)"/><rect width="2.2" height="6" style="fill:var(--surface)" opacity=".35"/></pattern></defs><g class="grid">`;
  for (let h = 0; h <= yMax; h += step) svg += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(h * 3600)}" y2="${y(h * 3600)}" ${h ? 'opacity=".5"' : ""}/><text x="${P.l - 8}" y="${y(h * 3600) + 3.5}" text-anchor="end">${h}h</text>`;
  svg += `</g>`;
  const labelEvery = slot >= 22 ? 1 : slot >= 11 ? 2 : 5;
  days.forEach((d, i) => {
    const cx = P.l + slot * i + slot / 2;
    const off = d.is_weekend || !!d.holiday;
    const h = Math.max(0, y(0) - y(d.worked_seconds));
    let cls = "bar";
    if (off) cls += " off";
    else if (d.date === today && d.state === "working") cls += " today";
    else if (d.target_minutes && d.worked_seconds < d.target_minutes * 60) cls += " under";
    svg += `<g class="col" data-i="${i}">`;
    if (h < 3) svg += `<rect class="stub ${off ? "off" : ""}" x="${cx - bw / 2}" y="${y(0) - 3}" width="${bw}" height="3" rx="1.5"/>`;
    else {
      const x0 = cx - bw / 2, x1 = cx + bw / 2, yt = y(0) - h, rr = Math.min(r, h);
      svg += `<path class="${cls}" d="M${x0},${y(0)} V${yt + rr} Q${x0},${yt} ${x0 + rr},${yt} H${x1 - rr} Q${x1},${yt} ${x1},${yt + rr} V${y(0)} Z"/>`;
    }
    svg += `<rect class="hit" x="${P.l + slot * i}" y="${P.t}" width="${slot}" height="${ih}"/></g>`;
    const dt = parseDate(d.date);
    if (i % labelEvery === 0 || days.length <= 7) {
      const lab = days.length <= 7 ? `${d.weekday} ${dt.getDate()}` : dt.getDate();
      svg += `<text class="xlab ${off ? "off" : ""}" x="${cx}" y="${H - 8}" text-anchor="middle">${lab}</text>`;
    }
    if (d.holiday) svg += `<circle cx="${cx}" cy="${H - 22}" r="2" style="fill:var(--off)"/>`;
  });
  if (goal) svg += `<line class="goal" x1="${P.l}" x2="${W - P.r}" y1="${y(goal)}" y2="${y(goal)}"/><text class="goal-lbl" x="${W - P.r}" y="${y(goal) - 6}" text-anchor="end">Meta ${hm(goal)}</text>`;
  svg += `</svg>`;
  el.innerHTML = svg;

  const tt = $("#tt");
  const show = (g) => {
    const d = days[+g.dataset.i];
    const dt = parseDate(d.date);
    const kind = d.holiday ? ` · ${esc(d.holiday)}` : d.is_weekend ? " · fim de semana" : "";
    tt.innerHTML = `${WD[dt.getDay()]}, ${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}${kind}<br><b class="num">${hm(d.worked_seconds)}</b> trabalhado${d.future ? "" : ` · saldo <b class="num">${hm(d.balance_seconds, true)}</b>`}`;
    const box = el.getBoundingClientRect(), card = el.parentElement.getBoundingClientRect();
    const scale = box.width / W;
    const cx = (P.l + slot * +g.dataset.i + slot / 2) * scale + box.left - card.left;
    const top = y(d.worked_seconds) * scale + box.top - card.top - 8;
    tt.style.left = Math.min(Math.max(cx, 80), card.width - 80) + "px";
    tt.style.top = top + "px";
    tt.style.opacity = 1;
  };
  $$("g.col", el).forEach((g) => {
    g.addEventListener("pointerenter", () => show(g));
    g.addEventListener("pointerleave", () => (tt.style.opacity = 0));
    g.addEventListener("click", () => { const d = days[+g.dataset.i]; if (!d.future) location.hash = `#/day/${d.date}`; });
  });
}

// ---------------------------------------------------------------- settings
const minToHHMM = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const hhmmToMin = (s) => {
  const m = String(s || "").trim().match(/^(\d{1,2})(?:[:hH](\d{1,2}))?$/);
  if (!m || +(m[2] || 0) > 59) return NaN;
  return +m[1] * 60 + +(m[2] || 0);
};
const dur = (attrs, val) => `<input class="input time" type="text" inputmode="numeric" maxlength="5" placeholder="00:00" ${attrs} value="${minToHHMM(val)}">`;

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

function userRowHTML(u) {
  const meta = u.invited_by ? `convidado por ${esc(u.invited_by)}` : "acesso total (ADMIN_EMAILS)";
  return `<div class="hol">
    <span class="n">${esc(u.email)}${u.admin ? ` <span class="badge tag">admin</span>` : ""}<br><span style="font-size:12px;color:var(--muted)">${meta}</span></span>
    ${u.admin ? "" : `<button class="link" data-udel="${esc(u.email)}">Remover</button>`}
  </div>`;
}

async function renderSettings() {
  stopTimers();
  let st, hols, me;
  try { [st, hols, me] = await Promise.all([api("/api/settings"), api("/api/holidays"), api("/api/me")]); } catch (e) { return fail(e); }
  S.settings = st;
  const isAdmin = me.via === "google" && me.admin;
  let users = [];
  if (isAdmin) { try { users = await api("/api/users"); } catch (e) { /* lista fica vazia; seção some se der erro */ } }
  const y = new Date().getFullYear();
  const notifyOn = localStorage.getItem("ponto-notify") === "1";
  const origin = location.origin;
  shell(`
    <header class="topbar"><div><div class="eyebrow">Ajustes</div><h1 class="title">Preferências</h1></div></header>

    <div class="section-head"><span class="section-title">Carga horária por dia</span><span class="link">HH:MM</span></div>
    <section class="card group"><div class="field col">
      <div class="week-grid">${WD_SHORT.map((w, i) => `<label>${w}${dur(`data-wd="${i}"`, st.weekday_targets[i])}</label>`).join("")}</div>
      <div class="hint">Feriados cadastrados têm meta zero automaticamente.</div>
    </div></section>

    <div class="section-head"><span class="section-title">Pausas e lembretes</span></div>
    <section class="card group">
      <div class="field"><div><div class="fl">Meta de almoço</div><div class="hint">Usada na previsão de saída</div></div>${dur('id="lunch"', st.lunch_goal_minutes)}</div>
      <div class="field"><div><div class="fl">Alerta de pausa longa</div><div class="hint">Avisa se a pausa passar disso</div></div>${dur('id="pause-alert"', st.pause_alert_minutes)}</div>
      <div class="field"><div><div class="fl">Jornada máxima aberta</div><div class="hint">Lembra de encerrar o dia</div></div>${dur('id="max-cont"', st.max_continuous_minutes)}</div>
    </section>

    <div class="section-head"><span class="section-title">Etiquetas</span></div>
    <section class="card group">
      <div class="field col"><input class="input wide" id="tags" value="${esc(st.tags.join(", "))}" placeholder="Presencial, Home Office, Viagem"><div class="hint">Separe por vírgulas.</div></div>
      <div class="field"><div class="fl">Etiqueta padrão de novos dias</div>
        <select class="select" id="default-tag"><option value="">Nenhuma</option>${st.tags.map((t) => `<option ${t === st.default_tag ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
    </section>

    <div class="section-head"><span class="section-title">Notificações</span></div>
    <section class="card group">
      <div class="field"><div><div class="fl">Alertas no navegador</div><div class="hint">Enquanto o app estiver aberto</div></div>
        <label class="switch"><input type="checkbox" id="notify" ${notifyOn ? "checked" : ""}><span></span></label></div>
      <div class="field col"><div class="fl">Webhook / push (ntfy)</div>
        <input class="input wide" id="webhook" type="url" value="${esc(st.webhook_url)}" placeholder="https://ntfy.sh/meu-topico-secreto">
        <div class="inline"><select class="select" id="wh-format"><option value="ntfy" ${st.webhook_format === "ntfy" ? "selected" : ""}>ntfy (texto)</option><option value="json" ${st.webhook_format === "json" ? "selected" : ""}>JSON genérico</option></select>
        <button class="btn" id="wh-test">Testar</button></div>
        <div class="hint">O servidor verifica a cada minuto e avisa pausa longa, jornada esquecida e meta atingida — mesmo com o app fechado.</div></div>
    </section>

    <div class="section-head"><span class="section-title">Feriados</span><button class="link" id="import-br">+ Nacionais ${y}</button></div>
    <section class="card group">
      <div class="field"><div class="inline" style="width:100%"><input class="input" type="date" id="hol-date" style="flex:0 0 150px"><input class="input" id="hol-name" placeholder="Nome (ex.: Aniversário da cidade)" style="flex:1"><button class="btn primary" id="hol-add">${I.plus}</button></div></div>
      <div id="hol-list">${hols.length ? hols.map((h) => `<div class="hol"><span class="d">${h.date.split("-").reverse().join("/")}</span><span class="n">${esc(h.name)}</span><button class="link" data-hdel="${h.id}">Remover</button></div>`).join("") : `<div class="empty" style="padding:18px">Nenhum feriado cadastrado.</div>`}</div>
    </section>

    <div class="section-head"><span class="section-title">Exportação e backup</span></div>
    <section class="card group">
      <div class="field"><div><div class="fl">Espelho de ponto (CSV)</div><div class="hint">Compatível com Excel</div></div>
        <div class="inline"><input class="input" type="month" id="exp-month" value="${isoDate(new Date()).slice(0, 7)}"><button class="btn" id="exp-csv">${I.download}</button></div></div>
      <div class="field"><div><div class="fl">Backup do banco</div><div class="hint">Arquivo SQLite completo</div></div><a class="btn" href="/api/backup">${I.download} Baixar</a></div>
    </section>

    ${isAdmin ? `
    <div class="section-head"><span class="section-title">Acesso ao app</span></div>
    <section class="card group"><div class="field col">
      <div class="hint">Convide outras contas Google. Cada pessoa só enxerga os próprios registros de ponto.</div>
      <div class="inline" style="width:100%"><input class="input wide" id="inv-email" type="email" placeholder="nome@gmail.com" style="flex:1"><button class="btn primary" id="inv-add">${I.plus}</button></div>
      <div id="user-list">${users.length ? users.map(userRowHTML).join("") : `<div class="empty" style="padding:18px">Ninguém convidado ainda.</div>`}</div>
    </div></section>
    ` : ""}

    <div class="section-head"><span class="section-title">Widget Android / Atalhos</span></div>
    <section class="card group"><div class="field col">
      <div class="hint">Use o <b>API_TOKEN</b> do seu <code>.env</code> no cabeçalho <code>Authorization: Bearer …</code> (veja o README).</div>
      ${["play", "pause", "stop?mode=end", "stop?mode=pause"].map((a) => `<div class="code">POST ${origin}/api/action/${a}</div>`).join("")}
      <div class="code">GET ${origin}/api/status</div>
    </div></section>

    <div class="section-head"><span class="section-title">Sessão</span><span class="link">Fuso: ${esc(st.timezone)}</span></div>
    <section class="card group"><div class="field"><div><div class="fl">Sair deste dispositivo</div><div class="hint" id="me"></div></div><button class="btn danger" id="logout">Sair</button></div></section>
    <footer class="app-version num" id="app-version">Ponto v${APP_VERSION}</footer>
  `, "settings", { title: "Ajustes" });
  // versão do servidor: se for diferente, o celular ainda está com a cópia antiga do app
  fetch("/api/health", { cache: "no-store" }).then((r) => r.json()).then((h) => {
    const el = $("#app-version"); if (!el || !h.version) return;
    el.textContent = h.version === APP_VERSION ? `Ponto v${APP_VERSION}` : `App v${APP_VERSION} · servidor v${h.version}`;
    if (h.version !== APP_VERSION) el.insertAdjacentHTML("beforeend", `<div class="hint">Feche e abra o app para carregar a versão nova.</div>`);
  }).catch(() => { const el = $("#app-version"); if (el) el.textContent = `Ponto v${APP_VERSION} · offline`; });

  const save = async (patch, msg = "Salvo") => {
    if (Object.values(patch).flat().some((v) => typeof v === "number" && Number.isNaN(v))) return toast("Use o formato HH:MM", true);
    try { S.settings = await api("/api/settings", { method: "PUT", body: patch }); toast(msg); vibrate(); } catch (e) { fail(e); }
  };
  $$("[data-wd]").forEach((inp) => inp.onchange = () => save({ weekday_targets: $$("[data-wd]").map((x) => hhmmToMin(x.value)) }));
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
  $("#hol-add").onclick = async () => {
    const date = $("#hol-date").value, name = $("#hol-name").value.trim();
    if (!date || !name) return toast("Informe data e nome", true);
    try { await api("/api/holidays", { method: "POST", body: { date, name } }); toast("Feriado adicionado"); renderSettings(); } catch (e) { fail(e); }
  };
  $("#import-br").onclick = async () => {
    try { for (const [date, name] of brHolidays(y)) await api("/api/holidays", { method: "POST", body: { date, name } }); toast(`Feriados nacionais de ${y} importados`); renderSettings(); } catch (e) { fail(e); }
  };
  $$("[data-hdel]").forEach((b) => b.onclick = async () => { try { await api(`/api/holidays/${b.dataset.hdel}`, { method: "DELETE" }); renderSettings(); } catch (e) { fail(e); } });
  $("#exp-csv").onclick = () => { const m = $("#exp-month").value; if (m) location.href = `/api/export/csv?month=${m}`; };
  $("#me").textContent = me.via === "google" ? `Conectado como ${me.email}` : me.via === "pin" ? "Conectado com PIN" : "";
  $("#logout").onclick = async () => {
    await loadPending();
    if (S.pending.length) {
      await syncNow();
      if (S.pending.length) return toast("Há marcações ainda não enviadas. Conecte-se à internet antes de sair.", true);
    }
    await api("/api/logout", { method: "POST" }).catch(() => {});
    // a cópia offline é da conta que saiu: não pode aparecer para outra conta neste aparelho
    Object.keys(localStorage).filter((k) => k.startsWith("ponto-cache:")).forEach((k) => localStorage.removeItem(k));
    S.day = null; S.settings = null; S.conflicts = [];
    renderLogin();
  };

  if (isAdmin) {
    $("#inv-add").onclick = async () => {
      const email = $("#inv-email").value.trim();
      if (!email || !email.includes("@")) return toast("Informe um e-mail válido", true);
      try { await api("/api/users", { method: "POST", body: { email } }); toast("Convite adicionado"); renderSettings(); } catch (e) { fail(e); }
    };
    $$("[data-udel]").forEach((b) => b.onclick = async () => {
      if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Toque de novo para remover"; return; }
      try { await api(`/api/users/${encodeURIComponent(b.dataset.udel)}`, { method: "DELETE" }); toast("Acesso removido"); renderSettings(); } catch (e) { fail(e); }
    });
  }
}

// ---------------------------------------------------------------- router
async function route() {
  leavePlanner();
  $("#modal-root").innerHTML = "";
  const h = location.hash.replace(/^#/, "") || "/";
  await loadPending();
  try {
    // com cópia guardada, abre na hora com ela e atualiza em segundo plano
    const cs = localStorage.getItem(CACHE_KEY("/api/settings"));
    if (!S.settings && cs) { S.settings = JSON.parse(cs); api("/api/settings").then((v) => (S.settings = v)).catch(() => {}); }
    if (!S.settings) S.settings = await api("/api/settings");
    const ch = localStorage.getItem(CACHE_KEY("/api/holidays"));
    if (ch && !S.holidays.length) S.holidays = JSON.parse(ch);
    api("/api/holidays").then((h) => (S.holidays = h)).catch(() => {});
  } catch (e) {
    if (e.status === 0) return renderOfflineFirstRun();
    return fail(e);
  }
  if (h.startsWith("/day/")) return renderDay(h.slice(5));
  if (h === "/reports") return renderReports();
  if (h === "/settings") return renderSettings();
  if (h === "/ano" || h === "/planos") return renderPlanner(h.slice(1));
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
      else if (a === "play" || a === "pause") doAction(a, a === "pause" ? $("#b-pause") : $("#b-play"));
    }
  } catch (e) { fail(e); }
}

function renderOfflineFirstRun() {
  $("#root").innerHTML = `<div class="login"><div class="box view"><img class="logo" src="/icons/icon.svg" alt="">
    <h1>Sem conexão</h1><p>Abra o Ponto com internet uma vez neste aparelho. Depois disso ele funciona offline.</p>
    <button class="btn primary block" onclick="location.reload()">Tentar de novo</button></div></div>`;
}

window.addEventListener("online", () => { setOffline(false); syncNow().then(() => $("#timer") && refreshHome(true)); });
window.addEventListener("offline", () => setOffline(true));
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "synced") loadPending().then(() => $("#timer") && refreshHome(true)); });

if (S.authError) history.replaceState(null, "", "/" + location.hash);
window.addEventListener("hashchange", route);
document.addEventListener("visibilitychange", () => { if (!document.hidden && $("#timer")) refreshHome(true); });
let resizeT; window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => $("#chart") && renderReports(), 250); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
route();
