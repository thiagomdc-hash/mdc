import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start, workday } from "./browser.mjs";

const opts = { skip, timeout: 60000 }, NOW = "2026-12-24T15:12:08";
let app;
before(async () => {
  if (skip) return;
  app = await start({ now: NOW });
  for (const d of [21, 22]) await workday(app, `2026-12-${d}`, "start 08:00, pause 12:00, resume 13:00, stop 17:30", "Presencial");
  await workday(app, "2026-12-23", "start 09:00, pause 12:00, resume 13:00, stop 16:00", "Viagem");
  await workday(app, "2026-12-24", "start 08:04, pause 12:02, resume 13:01", "Presencial");
});
after(async () => { await app?.stop(); await closeBrowser(); });
const text = (page, sel) => page.textContent(sel);
const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };
const alone = async (fn, options) => { const a = await start({ now: NOW, ...options }); try { await fn(a); } finally { await a.stop(); } };

test("hoje: linha do dia, relógio e resumo dizem o mesmo", opts, async () => {
  const page = await app.open();
  await page.waitForSelector("#s-bank:not([hidden])");
  assert.match(await text(page, "#hd"), /06:09 desde 08:04.*Faltam 01:51.*saída às 17:03/s);
  assert.match(await text(page, "#timer"), /^06:09:\d\d$/);
  assert.equal(await text(page, "#timer-sub"), "Meta de 08:00, 76%");
  assert.match(await text(page, ".ck section:nth-child(3)"), /Trabalhado06:09.*Pausas00:59.*Saldo do dia-01:50.*Saída prevista17:03/s);
  const report = await app.call("GET", "/api/report?start=2026-12-01&end=2026-12-24");
  const shown = (await text(page, "#s-bank dd")).split(":").map(Number), minutes = shown[0] * 60 - shown[1];
  assert.ok(Math.abs(minutes - report.summary.bank_seconds / 60) <= 1.1, `${minutes} e ${report.summary.bank_seconds / 60}`);
  assert.deepEqual(page.errors, []);
});

test("a jornada inteira pelos botões, com a trava do Encerrar", opts, () => alone(async (a) => {
  const page = await a.open(), state = async () => (await a.call("GET", "/api/status")).state;
  assert.equal((await text(page, "#hd")).trim(), "Nenhuma marcação hoje");
  assert.equal(await page.isDisabled("#b-pause"), true);
  const step = async (sel, want) => { await page.click(sel); await until(async () => (await state()) === want, want); };
  await step('#b-play:has-text("Iniciar")', "working"); await page.clock.runFor(61000);
  await step("#b-pause", "paused"); assert.match(await text(page, "#st-label"), /^Em pausa há/);
  await page.clock.runFor(61000);
  await step('#b-play:has-text("Retomar")', "working"); await page.clock.runFor(61000);
  await page.click("#b-stop"); await page.waitForSelector("dialog[open]");
  assert.equal(await state(), "working");
  await page.click("dialog [data-close]"); await page.waitForSelector("dialog", { state: "detached" });
  await page.click("#b-stop"); await step("#st-end", "closed");
  await page.waitForSelector('#b-play:has-text("Reabrir")');
  assert.match(await text(page, "#hd"), /Dia encerrado/);
  await page.clock.runFor(61000);
  await step("#b-play", "working");
  await page.clock.runFor(61000);
  await page.click("#b-stop"); await step("#st-pause", "paused");
  assert.deepEqual(page.errors, []);
}));

test("editar, recusar horário impossível, incluir e excluir marcação", opts, () => alone(async (a) => {
  await workday(a, "2026-12-24", "start 08:04, pause 12:02, resume 13:01");
  const page = await a.open();
  await page.click('.pt-o button:has-text("Pausa")'); await page.waitForSelector("dialog[open]");
  await page.fill("dialog [name=time]", "07:00:00"); await page.click("#ev-save");
  await until(async () => (await text(page, "#ev-err")) !== "", "aviso na janela");
  assert.equal(await page.locator("dialog[open]").count(), 1);
  await page.fill("dialog [name=time]", "12:10:00"); await page.fill("dialog [name=note]", "<b>almoço</b>"); await page.click("#ev-save");
  await page.waitForSelector('.pt-o li:has-text("12:10")');
  assert.match(await text(page, ".pt-o .o-pa"), /editado.*<b>almoço<\/b>/s);
  await page.click("#add-ev"); await page.selectOption("dialog [name=type]", "stop"); await page.fill("dialog [name=time]", "15:00:00"); await page.keyboard.press("Enter");
  await page.waitForSelector(".pt-o .o-fi");
  await page.click(".pt-o .o-fi button"); await page.click("#ev-del");
  assert.equal(await text(page, "#ev-del"), "Clique de novo para excluir");
  await page.click("#ev-del"); await page.waitForSelector(".pt-o .o-fi", { state: "detached" });
  await page.click('[data-tag="Viagem"]'); await page.waitForSelector('[data-tag="Viagem"][aria-pressed=true]');
  await page.click('[data-tag="Viagem"]'); await page.waitForSelector('[data-tag="Viagem"][aria-pressed=false]');
  assert.equal((await a.call("GET", "/api/day/2026-12-24")).tag, null);
  assert.deepEqual(page.errors, []);
}));

test("relatórios: semana, mês, setas, filtro, CSV e detalhe do dia", opts, async () => {
  const page = await app.open("#/reports");
  await page.waitForSelector(".pt-ch");
  assert.equal(await text(page, ".bh h2"), "21 a 27 de dezembro");
  assert.match(await text(page, ".pt-d"), /Dias na meta2 de 4/);
  assert.equal(await page.locator("#hist .pt-r").count(), 4);
  await page.selectOption("#tag-filter", "Viagem"); await page.waitForFunction(() => document.querySelectorAll("#hist .pt-r").length === 1);
  await page.selectOption("#tag-filter", ""); await page.waitForFunction(() => document.querySelectorAll("#hist .pt-r").length === 4);
  await page.click("#next"); assert.equal(await text(page, ".bh h2"), "28 de dezembro a 3 de janeiro de 2027");
  assert.equal(await page.evaluate(() => document.activeElement.id), "next");
  await page.click("#prev"); await page.click("#m-month"); await page.waitForSelector(".pt-ch.m");
  assert.equal(await text(page, ".bh h2"), "Dezembro");
  assert.equal(await page.locator("#hist .pt-r:visible").count(), 10);
  await page.click("#hist-all"); assert.equal(await page.locator("#hist .pt-r:visible").count(), 24);
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("text=Baixar CSV")]);
  assert.match(file.suggestedFilename(), /\.csv$/);
  await page.click('.pt-ch [data-date="2026-12-23"]'); await page.waitForSelector("#day-note");
  assert.match(await text(page, "#hd"), /06:00 desde 09:00.*Dia encerrado/s);
  await page.fill("#day-note", "cliente"); await page.locator("#day-note").blur();
  await until(async () => (await app.call("GET", "/api/day/2026-12-23")).note === "cliente", "observação salva");
  await page.click("#day-back"); await page.waitForSelector(".pt-ch.m");
  assert.deepEqual(page.errors, []);
});

test("limpar o dia pede confirmação", opts, () => alone(async (a) => {
  await workday(a, "2026-12-23", "start 09:00, stop 16:00");
  const page = await a.open("#/day/2026-12-23");
  await page.click("#clear-day"); assert.equal(await page.locator(".pt-o li").count(), 2);
  await page.click("#clear-day"); await page.waitForSelector(".pt-o", { state: "detached" });
  assert.equal((await a.call("GET", "/api/day/2026-12-23")).events.length, 0);
}));

test("todos os campos dos Ajustes salvam", opts, () => alone(async (a) => {
  const page = await a.open("#/settings"), saved = (key, want) => until(async () => JSON.stringify((await a.call("GET", "/api/settings"))[key]) === JSON.stringify(want), key);
  const type = async (sel, value) => { await page.fill(sel, value); await page.locator(sel).blur(); };
  await type('[data-wd="4"]', "7:30"); await saved("weekday_targets", [480, 480, 480, 480, 450, 0, 0]);
  await type("#lunch", "00:45"); await saved("lunch_goal_minutes", 45);
  await type("#pause-alert", "01:30"); await saved("pause_alert_minutes", 90);
  await type("#max-cont", "11:00"); await saved("max_continuous_minutes", 660);
  await type("#lunch", "abc"); await page.waitForSelector("#toast.err");
  await type("#webhook", "https://1.1.1.1/teste"); await saved("webhook_url", "https://1.1.1.1/teste");
  await page.selectOption("#wh-format", "json"); await saved("webhook_format", "json");
  await type("#tags", "Presencial, Curso"); await saved("tags", ["Presencial", "Curso"]);
  await page.waitForFunction(() => document.querySelector("#default-tag").options.length === 3);
  await page.selectOption("#default-tag", "Curso"); await saved("default_tag", "Curso");
  const boss = await a.open("#/settings", { cookie: a.admin }); // os feriados são do administrador
  await boss.fill("#hol-date", "2026-12-08"); await boss.fill("#hol-name", "Padroeira"); await boss.click("#hol-add");
  await boss.waitForSelector('#hol-list:has-text("Padroeira")');
  await boss.click("#hol-list [data-hdel]"); await boss.waitForSelector("text=Nenhum feriado cadastrado.");
  await boss.click("#import-br"); await boss.waitForFunction(() => document.querySelectorAll("#hol-list .pt-r").length === 13);
  assert.deepEqual(boss.errors, []);
  assert.equal(await page.locator("#inv-add").count(), 0);
  await page.click("#logout"); await page.waitForSelector("#google-btn");
  assert.equal(await page.locator(".login input").count(), 0); assert.doesNotMatch(await page.textContent(".login"), /PIN/); // só o Google
  assert.deepEqual(page.errors, []);
}));

test("mudar a carga do dia atualiza o banco do mês", opts, () => alone(async (a) => {
  await workday(a, "2026-12-23", "start 08:00, stop 16:00");
  const page = await a.open("#/"), bank = () => text(page, "#s-bank dd");
  await page.waitForSelector("#s-bank:not([hidden])"); const before = await bank();
  await page.click('header [aria-label="Ajustes"]'); await page.waitForSelector("#logout");
  await page.fill('[data-wd="3"]', "00:00"); await page.locator('[data-wd="3"]').blur();
  await until(async () => (await a.call("GET", "/api/settings")).weekday_targets[3] === 0, "carga salva");
  await page.click('#tabs span:text-is("Ponto")'); await page.waitForSelector("#s-bank:not([hidden])");
  await until(async () => (await bank()) !== before, "banco refeito"); // o valor de antes pode aparecer até o dia chegar do servidor
}));

test("sem a linha do dia, o Ponto registra do mesmo jeito", opts, () => alone(async (a) => {
  const page = await a.open("#/settings"); await page.route("**/dayline.js", (r) => r.abort());
  await page.goto(`${a.base}/#/`); await page.reload(); await page.waitForSelector("#timer");
  await page.click("#b-play"); await until(async () => (await a.call("GET", "/api/status")).state === "working", "início");
  assert.deepEqual(page.errors, []);
}));

test("convites só para administrador", opts, async () => {
  const page = await app.open("#/settings", { cookie: app.admin });
  await page.waitForSelector("#logout"); assert.deepEqual((await page.$$eval(".pt-bk", (l) => l.map((e) => e.previousElementSibling.textContent.trim()))).slice(-3), ["Acesso ao app", "Agentes de IA", "Sessão"]);
  await page.waitForSelector("#inv-add");
  await page.fill("#inv-email", "nova@example.com"); await page.click("#inv-add");
  const remove = page.locator('[data-udel="nova@example.com"]');
  await remove.click(); assert.equal(await remove.textContent(), "Confirmar");
  await remove.click(); await remove.waitFor({ state: "detached" });
});

test("sem internet: abre, registra e envia uma única vez", opts, () => alone(async (a) => {
  await workday(a, "2026-12-24", "start 08:04");
  const page = await a.open("", { workers: "allow" }), context = page.context();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => { for (const k of await caches.keys()) if (await (await caches.open(k)).match("/dayline.js")) return true; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload(); await page.waitForSelector("#timer");
  assert.match(await text(page, "#hd"), /desde 08:04/);
  await page.click("#b-pause");
  await page.waitForSelector('#sync-pill:has-text("1 marcação esperando internet")');
  assert.match(await text(page, ".pt-o li:last-child"), /Pausa.*esperando internet/s);
  assert.equal((await a.call("GET", "/api/status")).state, "working");
  await context.setOffline(false);
  await until(async () => (await a.call("GET", "/api/status")).state === "paused", "envio");
  await page.waitForSelector("#sync-pill", { state: "hidden" });
  const events = (await a.call("GET", "/api/day/2026-12-24")).events;
  assert.deepEqual(events.map((e) => e.event_type), ["start", "pause"]);
}));

test("dois toques seguidos: o segundo sai assim que o primeiro envio termina", opts, () => alone(async (a) => {
  const page = await a.open(), sent = [];
  let release; const held = new Promise((r) => { release = r; });
  await page.context().route("**/api/sync", async (r) => { sent.push(r.request().postDataJSON().events.map((e) => e.action)); if (sent.length === 1) await held; await r.continue(); });
  await page.click("#b-play"); await until(() => sent.length === 1, "o primeiro envio não saiu");
  await page.waitForSelector("#b-pause:enabled"); await page.click("#b-pause"); await page.waitForSelector("#b-pause:disabled");
  assert.equal(sent.length, 1);
  release();
  await until(async () => (await a.call("GET", "/api/status")).state === "paused", "a pausa ficou presa na fila");
  await page.waitForSelector("#sync-pill", { state: "hidden" });
  assert.deepEqual(sent, [["play"], ["pause"]]);
  assert.deepEqual(page.errors, []);
}));

test("atalho do ícone registra uma vez e limpa o endereço", opts, () => alone(async (a) => {
  await workday(a, "2026-12-24", "start 08:04");
  const page = await a.open("?action=pause");
  await until(async () => (await a.call("GET", "/api/status")).state === "paused", "pausa");
  assert.equal(await page.evaluate(() => location.search), "");
  await page.reload(); await page.waitForSelector("#timer"); await page.waitForTimeout(300);
  assert.equal((await a.call("GET", "/api/day/2026-12-24")).events.length, 2);
}));

test("avisos: pausa longa e meta cumprida", opts, () => alone(async (a) => {
  await workday(a, "2026-12-24", "start 08:04, pause 12:02");
  const page = await a.open();
  await page.waitForSelector('#alerts:has-text("Pausa passou de 01:15")');
  await workday(a, "2026-12-24", "resume 12:10"); await a.call("PUT", "/api/settings", { weekday_targets: [480, 480, 480, 300, 480, 0, 0] });
  await page.reload(); await page.waitForSelector('#alerts:has-text("Meta do dia cumprida")');
  assert.match(await text(page, "#hd"), /Meta cumprida, \+02:00/);
  assert.equal(await page.isVisible("#exit-card"), false);
}));

test("layout: sem rolagem lateral, texto legível e contraste", opts, async () => {
  const audit = () => {
    const rgb = (c) => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const bad = [];
    for (const el of document.querySelectorAll("#root *")) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !el.checkVisibility() || el.closest(":disabled, svg, option")) continue;
      const style = getComputedStyle(el), size = parseFloat(style.fontSize);
      if (size < 11.5) bad.push(`${size}px: ${el.textContent.trim().slice(0, 30)}`);
      let back = el; while (back && !rgb(getComputedStyle(back).backgroundColor)[3]) back = back.parentElement;
      const a = lum(rgb(style.color)), b = lum(back ? rgb(getComputedStyle(back).backgroundColor) : [255, 255, 255]);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < (size >= 24 ? 3 : 4.5)) bad.push(`${ratio.toFixed(2)}: ${el.textContent.trim().slice(0, 30)}`);
    }
    if (document.documentElement.scrollWidth > innerWidth) bad.push(`rolagem lateral: ${document.documentElement.scrollWidth}`);
    return bad;
  };
  await Promise.all([1280, 1024, 390, 360].map(async (width) => {
    for (const [hash, ready] of [["", "#s-bank:not([hidden])"], ["#/reports", ".pt-ch"], ["#/day/2026-12-23", "#day-note"], ["#/settings", "#logout"]]) {
      const page = await app.open(hash, { width });
      await page.waitForSelector(ready);
      assert.deepEqual(await page.evaluate(audit), [], `${width} px, ${hash}`);
      if (hash === "#/reports") { await page.click("#m-month"); await page.waitForSelector(".pt-ch.m"); assert.deepEqual(await page.evaluate(audit), [], `${width} px, mês`); }
      await page.close();
    }
  }));
});

test("fundo de borda a borda e página centrada em qualquer largura", opts, async () => {
  await Promise.all([2560, 1920, 1280, 800, 390].map(async (width) => {
    for (const hash of ["#/", "#/reports", "#/settings", "#/planos", "#/ano"]) {
      const page = await app.open(hash, { width }), at = `${width} px, ${hash}`;
      if (hash === "#/settings") await page.waitForSelector("#logout");
      await page.addStyleTag({ content: "#pb { display: none !important; }" });
      const { full, wrap, top, height } = await page.evaluate(() => {
        const box = document.querySelector(".kz, .px").getBoundingClientRect(), w = document.querySelector(".wrap").getBoundingClientRect();
        return { full: document.documentElement.scrollWidth, wrap: [w.left, w.right], top: box.top + scrollY, height: box.height };
      });
      assert.ok(Math.abs(wrap[0] - (full - wrap[1])) <= 1, `centro: ${at} ${wrap}`);
      assert.equal(full, width, `rolagem: ${at}`);
      // o meio do degradê tem a mesma cor nas duas bordas e no conteúdo
      const strip = (x) => page.screenshot({ fullPage: true, clip: { x, y: top, width: 2, height: Math.min(height, 100) } }).then((b) => page.evaluate(async (src) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob()), g = new OffscreenCanvas(2, img.height).getContext("2d");
        g.drawImage(img, 0, 0); return [...g.getImageData(0, 0, 2, img.height).data];
      }, b.toString("base64")));
      const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 2); // o navegador granula o degradê em 1 nível
      const [left, inner, right] = [await strip(0), await strip(Math.ceil(wrap[0]) + 4), await strip(full - 2)];
      assert.ok(same(left, inner) && same(inner, right), `fundo: ${at}`);
      await page.close();
    }
  }));
});

test("ícone do app: no cabeçalho, na aba e no app instalado", opts, async () => {
  const size = (page, s) => page.$eval(s, (i) => (i.checkVisibility() && i.complete ? [i.naturalWidth > 0, Math.round(i.getBoundingClientRect().height)] : null));
  for (const [width, px] of [[1280, 28], [390, 26], [320, 26]]) for (const hash of ["#/", "#/reports", "#/planos"]) {
    const page = await app.open(hash, { width }); await page.waitForLoadState("load");
    await page.waitForFunction(() => document.querySelector(".mk-o").naturalWidth > 0); assert.deepEqual(await size(page, ".mk-o"), [true, px]); assert.equal(await page.$eval(".mk-o", (i) => getComputedStyle(i).backgroundColor), "rgba(0, 0, 0, 0)");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    // tudo na mesma linha, e a seta do ano (ou o título) na margem quando não há ícone antes
    const row = await page.evaluate(() => {
      const shown = [...document.querySelectorAll("header.row > *")].filter((e) => e.checkVisibility() && e.offsetWidth && !e.matches(".tabs, .grow")), mid = shown.map((e) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
      return Math.max(...mid) - Math.min(...mid);
    });
    assert.ok(row <= 4, `${width} ${hash}: cabeçalho quebrou a linha (${row})`);
    await page.close();
  }
  const page = await app.open("");
  const links = await page.$$eval('link[rel="icon"], link[rel="apple-touch-icon"]', (l) => l.map((x) => x.getAttribute("href")));
  const manifest = await (await fetch(`${app.base}/manifest.webmanifest`)).json();
  const icons = [...manifest.icons, ...manifest.shortcuts.flatMap((s) => s.icons)];
  for (const src of [...links, ...icons.map((i) => i.src)]) assert.match((await fetch(app.base + src)).headers.get("content-type"), /^image\//, src);
  for (const { src, sizes } of icons.filter((i) => i.type === "image/png")) {
    const real = await page.evaluate(async (u) => { const b = await createImageBitmap(await (await fetch(u)).blob()); return `${b.width}x${b.height}`; }, src);
    assert.equal(real, sizes, src);
  }
});

test("cabeçalho: engrenagem abre Ajustes e o botão de adicionar encolhe no celular", opts, async () => {
  for (const width of [1280, 390, 320]) for (const [hash, name, opened] of [["#/", "+ Marcação", "#settings, #logout"], ["#/ano", "+ Data", "dialog[open]"], ["#/planos", "+ Categoria", "dialog[open]"]]) {
    const page = await app.open(hash, { width }), head = page.locator("header.row"), phone = width < 641;
    const add = head.getByRole("button", { name, exact: true }), gear = head.locator('[aria-label="Ajustes"]');
    const [a, g] = [await add.boundingBox(), await gear.boundingBox()];
    assert.deepEqual([g.width, g.height], [44, 44]); assert.ok(a.height >= 44);
    assert.equal(a.width === 44, phone, `${width} ${hash}: ${a.width}`);
    assert.equal(await add.locator("svg").isVisible(), phone);
    assert.ok(a.x + a.width <= width - 15 && Math.abs(a.y + a.height / 2 - g.y - g.height / 2) <= 2, "alinhados e dentro da margem");
    await add.click(); await page.waitForSelector("dialog[open]"); await page.keyboard.press("Escape"); await page.waitForSelector("dialog[open]", { state: "detached" });
    await gear.click(); await page.waitForSelector(opened);
    if (hash === "#/") assert.equal(await gear.getAttribute("aria-current"), "page");
    await page.close();
  }
});

test("topo fixo: do ícone à linha do tempo, com o resto rolando por baixo", opts, () => alone(async (a) => {
  await workday(a, "2026-12-24", "start 08:04");
  for (const [width, height] of [[1280, 640], [390, 700]]) for (const hash of ["#/", "#/reports", "#/settings", "#/ano", "#/planos"]) {
    const page = await a.open(hash, { width, height }), at = `${width} ${hash}`; await page.waitForSelector("#hd .ln0");
    await page.evaluate(() => { document.querySelector("#v").style.minHeight = "2400px"; }); // tela curta também precisa rolar
    const box = () => page.evaluate(() => { const q = (s) => Math.round(document.querySelector(s).getBoundingClientRect().top * 10) / 10; return [q("header.row"), q("#yl"), q("#hd .ln0")]; });
    const before = await box(); await page.evaluate(() => scrollTo(0, 500));
    assert.deepEqual(await box(), before, `${at}: topo ficou no lugar`);
    // nada do conteúdo aparece nem recebe clique acima da linha, de ponta a ponta
    const leaks = await page.evaluate((y) => { const out = []; for (let i = 2; i < innerWidth; i += 16) for (let j = 2; j < y; j += 8) { const e = document.elementFromPoint(i, j); if (e?.closest("#v")) out.push(`${i},${j}`); } return out; }, before[2] + 7);
    assert.deepEqual(leaks, [], at);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.close();
  }
  // trocar de tela começa do alto
  let page = await a.open("#/planos", { width: 1280, height: 500 }); await page.evaluate(() => scrollTo(0, 300));
  await page.click('#tabs span:text-is("Ano")'); await page.waitForSelector(".mp"); assert.equal(await page.evaluate(() => scrollY), 0); await page.close();
  // o que o app rola até a vista não para atrás do topo
  page = await a.open("#/ano", { width: 1280, height: 640 });
  const top = (s) => page.evaluate((q) => document.querySelector(q).getBoundingClientRect().top - document.querySelector("#hd .ln0").getBoundingClientRect().bottom, s);
  await page.evaluate(() => document.querySelector(".mp").scrollIntoView({ block: "start" })); assert.ok(await top(".mp") >= 0);
  await page.dblclick('.tw .sg[data-v="2026-01"]').catch(() => page.dblclick(".tw .sg >> nth=0")); await page.waitForSelector(".bw .v"); await page.waitForTimeout(450); assert.ok(await top(".bw") >= -1, "roda grande abaixo do topo");
  await page.close();
  // celular deitado: sobra pouca altura, o topo rola junto
  page = await a.open("#/", { width: 844, height: 390 }); await page.waitForSelector("#hd .ln0"); await page.evaluate(() => scrollTo(0, 200));
  assert.ok(await page.evaluate(() => document.querySelector("header.row").getBoundingClientRect().bottom) < 0);
}));

test("celular: tocar não deixa marca azul do navegador; o foco do teclado continua", opts, async () => {
  for (const hash of ["#/", "#/reports", "#/settings", "#/ano", "#/planos"]) {
    const page = await app.open(hash, { width: 390 }); await page.waitForSelector("#hd .ln0");
    if (hash === "#/ano") { await page.locator("header.row .ad").tap(); await page.waitForSelector("dialog[open]"); }
    const colors = await page.evaluate(() => [...new Set([...document.querySelectorAll("*")].map((e) => getComputedStyle(e).webkitTapHighlightColor))]);
    assert.deepEqual(colors, ["rgba(0, 0, 0, 0)"], hash);
    await page.close();
  }
  const page = await app.open("#/"); await page.waitForSelector("#hd .ln0"); await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "solid");
});
