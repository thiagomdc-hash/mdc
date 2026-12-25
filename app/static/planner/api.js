/* Chamadas à API do Planner. O Planner não grava sem internet: avisa e mantém o que foi digitado. */
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function request(method, path, body) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 12000);
  let res, data = null;
  try {
    res = await fetch(`/api/planner${path}`, {
      method, credentials: "same-origin", signal: ctrl.signal,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.headers.get("content-type")?.includes("json")) data = await res.json();
  } catch {
    throw new ApiError(0, method === "GET" ? "Sem conexão. O Planner precisa de internet para abrir." : "Sem conexão. Nada foi gravado: tente de novo quando a internet voltar.");
  } finally { clearTimeout(timer); }
  if (res.ok) return data;
  if (res.status === 401) throw new ApiError(401, "Sua sessão expirou. Entre de novo para continuar.");
  let message = data?.detail ?? `Erro ${res.status}`;
  // as mensagens nossas chegam com "Value error, "; as da biblioteca vêm em inglês
  if (Array.isArray(message)) message = [...new Set(message.map((d) => (/^Value error, /.test(d.msg) ? d.msg.slice(13) : `Confira o campo ${d.loc.slice(1).join(" › ") || "enviado"}.`)))].slice(0, 3).join(" ");
  throw new ApiError(res.status, message);
}
