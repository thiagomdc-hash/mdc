/* Ponto — fila offline de marcações (IndexedDB).
   Usada pela página (app.js) e pelo service worker (sincronização em segundo plano).
   Cada item: { client_id, action, ts, event_type, note } ou, na troca de plano,
   { client_id, action, ts, item_id, task: nome e cor } — ts é a hora local do toque.
   `owner` é a conta que estava aberta; `manual`, horário informado pela pessoa. */
"use strict";

const OUTBOX = (() => {
  const DB_NAME = "ponto", STORE = "outbox";
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "client_id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
    });
  };
  let flushing = null;

  return {
    add: (item) => run("readwrite", (s) => s.put(item)),
    all: () => run("readonly", (s) => s.getAll())
      .then((items) => (items || []).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))),
    remove: (ids) => run("readwrite", (s) => { ids.forEach((id) => s.delete(id)); return null; }),

    /** Envia a fila ao servidor. Devolve a resposta de /api/sync, ou null se a fila estava vazia.
        Lança erro sem internet (a fila fica intacta). O servidor ignora repetidos pelo client_id. */
    flush() {
      if (flushing) return flushing;
      flushing = (async () => {
        const items = await this.all();
        if (!items.length) return null;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);  // conexão pendurada não trava a fila
        const res = await fetch("/api/sync", {
          signal: ctrl.signal,
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ events: items.map(({ client_id, action, ts, note, item_id, owner, manual }) => ({ client_id, action, ts, note: note || null, item_id: item_id ?? null, owner: owner || null, manual: !!manual })) }),
        });
        clearTimeout(timer);
        if (!res.ok) { const err = new Error(`sync ${res.status}`); err.status = res.status; throw err; }
        const data = await res.json();
        await this.remove(data.results.filter((r) => r.status !== "other").map((r) => r.client_id));  // aplicadas, repetidas ou em conflito; as de outra conta esperam por ela
        return data;
      })().finally(() => { flushing = null; });
      return flushing;
    },
  };
})();
