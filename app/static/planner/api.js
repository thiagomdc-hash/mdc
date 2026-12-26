/* Chamadas à API do Planner e a cópia de cada ano neste aparelho.
   Sem internet dá para consultar a cópia; para gravar, não: a tela avisa e mantém o que foi digitado. */
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// mesmo prefixo das cópias do Ponto: "Sair" apaga todas
const PREFIX = "ponto-cache:planner:";
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
export function saveCopy(owner, year, data) {
  try { localStorage.setItem(PREFIX + year, JSON.stringify({ owner, saved: Date.now(), data })); } catch { /* sem espaço: segue sem cópia */ }
}
/** Cópia de um ano, só para a conta que a guardou: {year, saved, data} ou null. */
export function copyOf(owner, year) {
  const copy = read(PREFIX + year);
  return copy?.data && copy.owner === owner ? { year, ...copy } : null;
}
/** Cópia do ano pedido ou, se não houver, a do ano mais recente. */
export function bestCopy(owner, year) {
  const years = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => +k.slice(PREFIX.length)).sort((a, b) => b - a);
  return [year, ...years].reduce((found, y) => found || copyOf(owner, y), null);
}

/** A semana de hoje na tela Agenda. */
const WEEK = "ponto-cache:agenda";
export function saveWeek(owner, start, data) {
  try { localStorage.setItem(WEEK, JSON.stringify({ owner, start, saved: Date.now(), data })); } catch { /* sem espaço: segue sem cópia */ }
}
export const weekCopy = (owner, start) => { const copy = read(WEEK); return copy?.owner === owner && copy.start === start ? copy : null; };

// Pedidos de inclusão sem resposta: o servidor pode ter gravado. Repetir o mesmo pedido leva a mesma chave, e ele não grava de novo.
const unanswered = new Map();
export const forgetUnanswered = () => unanswered.clear();
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function request(method, path, body, limit = 12000) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), limit);
  const sent = body === undefined ? undefined : JSON.stringify(body), same = `${path} ${sent}`, headers = body === undefined ? {} : { "Content-Type": "application/json" };
  if (method === "POST") {
    if (!unanswered.has(same)) unanswered.set(same, newKey());
    headers["Idempotency-Key"] = unanswered.get(same);
  }
  let res, data = null;
  try {
    res = await fetch(`/api/planner${path}`, {
      method, credentials: "same-origin", signal: ctrl.signal,
      headers, body: sent,
    });
    if (res.headers.get("content-type")?.includes("json")) data = await res.json();
  } catch {
    throw new ApiError(0, method === "GET" ? "Sem conexão. Tente de novo quando a internet voltar." : "Sem conexão: não deu para confirmar a gravação. Tente de novo quando a internet voltar.");
  } finally { clearTimeout(timer); }
  if (res.status < 500) unanswered.delete(same);
  if (res.ok) return data;
  if (res.status === 401) throw new ApiError(401, "Sua sessão expirou. Entre de novo para continuar.");
  let message = data?.detail ?? `Erro ${res.status}`;
  // as mensagens nossas chegam com "Value error, "; as da biblioteca vêm em inglês
  if (Array.isArray(message)) message = [...new Set(message.map((d) => (/^Value error, /.test(d.msg) ? d.msg.slice(13) : `Confira o campo ${d.loc.slice(1).join(" › ") || "enviado"}.`)))].slice(0, 3).join(" ");
  throw new ApiError(res.status, message);
}
