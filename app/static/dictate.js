/* Ditado nos campos de texto, pelo reconhecimento de voz do próprio navegador.
   `mic(campo)` põe o botão ao lado do campo; sem suporte no navegador, devolve o campo como veio.
   `edit`: o botão só aparece com o campo selecionado, onde o espaço é pouco. */
"use strict";
(() => {
  const Engine = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
  const SILENCE = 6000, ERRORS = {
    "not-allowed": "Para ditar, permita o microfone nas configurações do navegador.",
    "service-not-allowed": "Para ditar, permita o microfone nas configurações do navegador.",
    "audio-capture": "Nenhum microfone encontrado.",
    "no-speech": "Não ouvi nada. Toque no microfone para tentar de novo.",
    network: "O ditado precisa de internet.",
  };
  globalThis.mic = (html, edit = false) => (Engine() && isSecureContext ? `<span class="mc${edit ? " ed" : ""}">${html}<button type="button" class="mc-b" aria-label="Ditar" aria-pressed="false" title="Ditar">${ICON}</button></span>` : html);

  /** Junta o que foi dito ao que já estava no campo, sem passar do limite dele. */
  globalThis.joinSpeech = (before, said, max = -1) => {
    let text = said.replace(/\s+/g, " ").trim();
    if (!text) return before;
    if (!before.trim() || /[.!?\n]\s*$/.test(before)) text = text[0].toUpperCase() + text.slice(1);
    const all = before + (!before || /\s$/.test(before) ? "" : " ") + text;
    return max >= 0 ? all.slice(0, Math.max(max, before.length)) : all;
  };

  let live = null, writing = false, hint = null, hintTimer = 0;
  const clearHint = () => { clearTimeout(hintTimer); hint?.remove(); hint = null; };
  /** O aviso fica embaixo da linha inteira, para não apertar o campo. */
  const say = (box, text, ms = 0) => {
    clearHint();
    hint = Object.assign(document.createElement("small"), { className: "mc-s", textContent: text });
    hint.setAttribute("role", "status");
    (box.closest(".cn, .ci, .hd") || box).after(hint);
    if (ms) hintTimer = setTimeout(clearHint, ms);
  };
  const emit = (field, type) => { writing = true; try { field.dispatchEvent(new Event(type, { bubbles: true })); } finally { writing = false; } };

  /** Encerra já e fica com o que está escrito no campo. */
  function finish(message) {
    if (!live) return;
    const { rec, box, button, field, start, timer } = live;
    live = null; clearTimeout(timer);
    rec.onresult = rec.onerror = rec.onend = null;
    try { rec.abort(); } catch { /* já tinha parado */ }
    box.classList.remove("on"); button.setAttribute("aria-pressed", "false"); button.setAttribute("aria-label", "Ditar"); button.title = "Ditar";
    if (message && box.isConnected) say(box, message, 8000); else clearHint();
    if (field.value !== start) emit(field, "change"); // a Observação do dia grava aqui, mesmo se a tela já mudou
  }
  const wait = (ms, then) => { clearTimeout(live.timer); live.timer = setTimeout(then, ms); };
  /** Para de ouvir, mas espera a última frase ser concluída. */
  function stop() {
    if (!live || live.stopping) return finish();
    live.stopping = true; wait(1500, () => finish());
    try { live.rec.stop(); } catch { finish(); }
  }

  function begin(button) {
    const box = button.closest(".mc"), field = box.querySelector("input, textarea"), rec = new (Engine())();
    const me = live = { rec, box, button, field, start: field.value, timer: 0, stopping: false };
    let heard = "", problem = "";
    // no Android, a escuta contínua repete as frases
    Object.assign(rec, { lang: "pt-BR", interimResults: true, continuous: !/Android/i.test(navigator.userAgent) });
    rec.onresult = (e) => {
      if (live !== me) return;
      if (!field.isConnected) return finish();
      heard = [...e.results].map((r) => r[0].transcript).join(" ");
      const all = globalThis.joinSpeech(me.start, heard), max = field.maxLength;
      field.value = globalThis.joinSpeech(me.start, heard, max);
      field.scrollTop = field.scrollHeight; field.scrollLeft = field.scrollWidth;
      emit(field, "input");
      if (live !== me) return;
      if (max >= 0 && all.length > max) finish(`O campo aceita até ${max} letras.`); else if (!me.stopping) wait(SILENCE, stop);
    };
    rec.onerror = (e) => { if (e.error !== "aborted") problem = ERRORS[e.error] || "O ditado não funcionou neste navegador."; };
    rec.onend = () => { if (live === me) finish(problem || (heard || me.stopping ? "" : ERRORS["no-speech"])); };
    box.classList.add("on"); button.setAttribute("aria-pressed", "true"); button.setAttribute("aria-label", "Parar de ditar"); button.title = "Parar de ditar";
    say(box, "Ouvindo… toque de novo para parar");
    // o pedido de permissão pode demorar: o silêncio só conta depois que começa a ouvir
    rec.onstart = () => { if (live === me && !me.stopping) wait(SILENCE + 4000, () => finish(ERRORS["no-speech"])); };
    try { rec.start(); } catch { finish("O ditado não funcionou neste navegador."); }
  }

  // o toque no botão não tira o cursor do campo
  document.addEventListener("mousedown", (e) => { if (e.target.closest?.(".mc-b")) e.preventDefault(); });
  // qualquer outro botão encerra antes de agir, e Salvar lê o texto que está na tela
  document.addEventListener("click", (e) => {
    const button = e.target.closest?.("button, a"), own = button?.matches(".mc-b");
    if (own && live?.button === button) return stop();
    if (button) finish();
    if (own) { e.preventDefault(); begin(button); }
  }, true);
  document.addEventListener("input", (e) => { if (!writing && e.target === live?.field) finish(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === live?.field) finish(); }, true);
  document.addEventListener("close", () => finish(), true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) finish(); });
  addEventListener("hashchange", () => finish());
})();
