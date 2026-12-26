import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, example, skip, start } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app;
before(async () => { if (!skip) app = await start({ data: example() }); });
after(async () => { await app?.stop(); await closeBrowser(); });
const year = (y = 2026) => app.call("GET", `/api/planner/year/${y}`);
const item = async (title) => (await year()).plans.flatMap((p) => p.items).find((i) => i.title === title);
// a tela se redesenha quando o ano recarrega: arrastar antes disso pegaria um elemento que já saiu
const undo = async (page) => {
  await Promise.all([page.waitForResponse((r) => /\/year\//.test(r.url())), page.click("#toast button")]);
  await page.waitForSelector("#toast", { state: "hidden" }); await page.waitForTimeout(100);
};
const view = (page, name) => page.click(`.kt >> text=${name}`);
const until = async (check, what) => { for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };
const row = (page, title) => page.locator(`.w-r:has(.w-n b:text-is("${title}"))`);
async function pull(page, el, dx, side = "middle") {
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox(), x = side === "end" ? b.x + b.width - 1 : side === "start" ? b.x + 1 : b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + 2, { steps: 5 }); await page.mouse.up();
}
const week = (page) => page.$eval(".w-m div", (e) => e.getBoundingClientRect().width / 53);

test("quadro: arrastar muda a situação e aparece no ano", opts, async () => {
  const page = await app.open("#/planos");
  await page.dragAndDrop('.kk:has-text("Vender pela internet")', '.kc[data-st="done"]');
  await page.waitForSelector('.kc[data-st="done"] .kk:has-text("Vender pela internet")');
  await page.reload(); await page.waitForSelector('.kc[data-st="done"] .kk:has-text("Vender pela internet")');
  await page.click('#tabs span:text-is("Ano")'); await page.waitForSelector(".bc");
  assert.match(await page.textContent(".bc >> nth=0"), /2 de 4/);
  assert.equal(await page.locator(".bc >> nth=0 >> .s-done").count(), 2);
  await page.click('#tabs span:text-is("Planos")'); await page.waitForSelector(".kb");
  await page.dragAndDrop('.kk:has-text("Vender pela internet")', '.kc[data-st="partial"]');
  await page.waitForSelector('.kc[data-st="partial"] .kk:has-text("Vender pela internet")'); await undo(page);
  await page.waitForSelector('.kc[data-st="done"] .kk:has-text("Vender pela internet")');
  const { id, title, note, start, end } = await item("Vender pela internet");
  await app.call("PUT", `/api/planner/plan-items/${id}`, { title, note, start, end, status: "partial" });
  assert.deepEqual(page.errors, []);
});

test("quadro: filtro por categoria, incluir e mudar de categoria", opts, async () => {
  const page = await app.open("#/ano");
  await page.click('.bc:has-text("Lazer")'); await page.waitForSelector(".kb");
  assert.equal(await page.getAttribute('.kf button:has-text("Lazer")', "aria-pressed"), "true");
  assert.equal(await page.locator(".kk").count(), 4);
  await page.click('.kc[data-st="stopped"] .kn');
  assert.equal(await page.$eval("#fc", (s) => s.selectedOptions[0].text), "Lazer"); assert.equal(await page.inputValue("#fz"), "stopped");
  await page.fill("#ft", "Acampar"); await page.click("dialog .go"); await page.waitForSelector('.kk:has-text("Acampar")');
  await page.click('.kk:has-text("Acampar")'); await page.selectOption("#fc", { label: "Futuro" }); await page.click("dialog .go");
  await page.waitForSelector('.kf [aria-pressed=true]:has-text("Todas")');
  assert.ok((await year()).plans.find((p) => p.name === "Futuro").items.some((i) => i.title === "Acampar"));
  await page.click('.kk:has-text("Acampar")'); await page.click("dialog [data-a=del]"); await page.waitForSelector('.kb:not(:has-text("Acampar"))');
  await page.click('#tabs span:text-is("Ano")'); await page.click("text=Ver tudo"); await page.waitForSelector(".kb");
  assert.equal(await page.locator(".kk").count(), 14);
});

for (const width of [1280, 390]) test(`mês: ramo liga o subitem ao item, com o nome sempre à vista (${width})`, opts, async () => {
  const plan = (await year()).plans[0], item = await app.call("POST", `/api/planner/plans/${plan.id}/items`, { title: "Obra", status: "doing", start: "2026-05-04", end: "2026-08-31" });
  for (const [title, start] of [["Projeto", "2026-05-04"], ["Pintura", "2026-05-11"], ["Limpeza final", "2026-05-30"]]) await app.call("POST", `/api/planner/plan-items/${item.id}/subitems`, { title, start, end: "2026-06-20" });
  const page = await app.open("#/ano", { width }); await page.evaluate(() => { location.hash = "#/ano"; });
  while (!(await page.textContent(".mt0 h2")).startsWith("Maio")) await page.click('.mt0 [aria-label="Mês anterior"]');
  await page.$eval(".sr", (e) => { e.scrollLeft = 9999; });
  const got = await page.$$eval(".pms .su", (l) => l.map((e) => { const n = e.querySelector("b"), a = n.getBoundingClientRect(), b = e.querySelector("small").getBoundingClientRect(); return { text: n.textContent, md: e.classList.contains("md"), free: a.right <= b.left && n.scrollWidth <= n.clientWidth + 1, branch: getComputedStyle(e.querySelector("span"), "::before").height }; }));
  const r = width > 700 ? 44 : 50;
  assert.deepEqual(got.filter((g) => ["Projeto", "Pintura", "Limpeza final"].includes(g.text)), [["Projeto", false, r - 5], ["Pintura", true, 2 * r - 20], ["Limpeza final", true, 3 * r - 20]].map(([text, md, h]) => ({ text, md, free: true, branch: `${h}px` })));
  await app.call("DELETE", `/api/planner/plan-items/${item.id}`); assert.deepEqual(page.errors, []);
});

test("categoria: anel na escolhida, cor livre e edição pelos Ajustes", opts, async () => {
  const page = await app.open("#/planos", { width: 390 }), color = async () => (await year()).plans.find((p) => p.name === "Lazer").color, before = await color();
  await page.click('.kf button:has-text("Lazer")');
  assert.notEqual(await page.$eval(".kf [aria-pressed=true] i", (e) => getComputedStyle(e).boxShadow), "none");
  assert.equal(await page.$eval(".kf [aria-pressed=true] span", (e) => getComputedStyle(e).textDecorationLine), "none");
  const edit = await page.locator(".kf .ke").boundingBox(); assert.ok(edit.x + edit.width <= 391, JSON.stringify(edit)); // sempre à vista no celular
  await page.click(".kf .ke"); await page.waitForSelector("dialog[open]"); await page.fill("#co", "#2255cc"); await page.click("dialog .go");
  await page.waitForSelector("text=Categoria alterada."); assert.equal(await color(), "#2255cc");
  await page.click("header [data-a=settings]"); await page.click('dialog [data-a=plan]:has-text("Lazer")'); await page.waitForSelector("#co");
  assert.equal(await page.inputValue("#co"), "#2255cc"); assert.ok(await page.isChecked(".cf .oc [type=radio]"));
  await page.check(`.cf input[value="${before}"]`, { force: true }); await page.click("dialog .go"); await page.waitForSelector("dialog", { state: "hidden" });
  assert.equal(await color(), before); assert.deepEqual(page.errors, []);
});

test("categoria: criar, trocar a cor, excluir com confirmação e desfazer", opts, async () => {
  const page = await app.open("#/planos"), before = (await year()).plans.find((p) => p.name === "Estudos");
  await page.click("header >> text=+ Categoria"); await page.fill("#ft", "Casa"); await page.check(".cf input >> nth=3", { force: true }); await page.click("dialog .go");
  await page.click('.kf button:has-text("Casa")'); await page.click("text=Editar categoria");
  assert.ok(await page.isChecked(".cf input >> nth=3")); await page.click("dialog [data-a=del]"); await page.waitForSelector('.kf:not(:has-text("Casa"))');
  await page.click('.kf button:has-text("Estudos")'); await page.click("text=Editar categoria"); await page.click("dialog [data-a=del]");
  await page.waitForSelector('#er:has-text("4 itens")'); assert.equal((await year()).plans.length, 5);
  await page.click("dialog [data-a=del]"); await page.waitForSelector('.kf:not(:has-text("Estudos"))'); await undo(page); await page.waitForSelector('.kf button:has-text("Estudos")');
  const strip = (p) => JSON.parse(JSON.stringify(p, (k, v) => (k === "id" ? undefined : v))), plans = (await year()).plans;
  assert.deepEqual(strip(plans.find((p) => p.name === "Estudos")), strip(before));
  assert.equal(plans.findIndex((p) => p.name === "Estudos"), 1);
});

test("cronograma: mover, esticar, limites e desfazer", opts, async () => {
  const page = await app.open("#/planos"); await view(page, "Cronograma");
  const step = await week(page), dates = async (t) => { const i = await item(t); return [i.start, i.end]; };
  const t = "Vender pela internet", old = await item(t);
  await pull(page, row(page, t).locator(".w-tk > .w-b").first(), -2 * step);
  await until(async () => (await dates(t))[0] === "2026-07-27", "moveu 14 dias");
  const moved = await item(t);
  assert.equal(moved.end, "2026-12-14"); assert.equal(moved.subitems[0].start, "2026-07-27");
  await undo(page); await until(async () => (await dates(t))[0] === old.start, "desfez");
  assert.deepEqual((await item(t)).subitems.map((s) => [s.start, s.end]), old.subitems.map((s) => [s.start, s.end]));
  await pull(page, row(page, t).locator(".w-tk > .w-b").first(), 20 * step, "start");
  await page.clock.runFor(300); assert.deepEqual(await dates(t), [old.start, old.end], "para no subitem");
  const c = "Caminhar", walk = await item(c);
  await pull(page, row(page, c).locator(".w-b"), -3 * step, "end");
  await until(async () => (await dates(c))[1] !== walk.end, "encolheu");
  assert.equal((new Date(walk.end) - new Date((await dates(c))[1])) / 864e5, 21);
  await undo(page); await until(async () => (await dates(c))[1] === walk.end, "desfez o fim");
  await row(page, t).locator(".w-n").click();
  const sub = row(page, t).locator('.w-sr:has-text("Escolher os produtos") .w-b');
  await pull(page, sub, -5 * step); await page.clock.runFor(300);
  assert.equal((await item(t)).subitems[0].start, old.start, "o subitem para no limite do item");
  const chip = page.locator(".p-gc").first(), name = (await chip.textContent()).trim();
  await chip.scrollIntoViewIfNeeded();
  const from = await chip.boundingBox(), to = await page.locator(".w-r .w-tk > i:nth-child(20)").last().boundingBox();
  await page.mouse.move(from.x + 20, from.y + 10); await page.mouse.down(); await page.mouse.move(to.x + 4, to.y + 4, { steps: 8 }); await page.mouse.up();
  await until(async () => (await item(name)).start, "ganhou prazo");
  const [s, e] = await dates(name); assert.equal((new Date(e) - new Date(s)) / 864e5, 29);
  await undo(page); await until(async () => !(await item(name)).start, "voltou a ficar sem prazo");
  assert.deepEqual(page.errors, []);
});

test("cronograma: abrir, concluir subitens e fechar o plano", opts, async () => {
  const page = await app.open("#/planos"); await view(page, "Cronograma");
  const t = "Vender pela internet", arrow = row(page, t).locator(".w-n"), old = await item(t);
  await arrow.focus(); await page.keyboard.press("Enter"); await page.waitForSelector(".w-s");
  assert.equal(await arrow.getAttribute("aria-expanded"), "true"); assert.ok(await arrow.evaluate((b) => b === document.activeElement));
  assert.match(await arrow.textContent(), /3 de 5, 1 atrasado/);
  await row(page, t).locator('.w-sr:has-text("Primeiros anúncios") .ckb').click();
  await page.waitForFunction(() => [...document.querySelectorAll(".w-n")].some((n) => /4 de 5$/.test(n.textContent)));
  assert.equal(await page.locator("text=Marcar plano como feito").count(), 0);
  await row(page, t).locator('.w-sr:has-text("Primeira venda") .ckb').click(); await page.waitForSelector("text=Marcar plano como feito");
  assert.equal((await item(t)).status, "partial");
  await page.waitForSelector("#toast button"); const before = await page.textContent("#toast");
  await page.click("text=Marcar plano como feito"); await until(async () => (await item(t)).status === "done", "feito");
  await page.waitForFunction((old) => document.querySelector("#toast").textContent !== old, before); // o aviso novo: antes dele, "Desfazer" é o da ação anterior
  await undo(page); await until(async () => (await item(t)).status === "partial", "voltou");
  for (const s of old.subitems) await app.call("PUT", `/api/planner/plan-subitems/${(await item(t)).subitems.find((x) => x.title === s.title).id}`, { title: s.title, start: s.start, end: s.end, done: s.done });
});

test("subitem: incluir fora do prazo avisa; dentro, grava", opts, async () => {
  const page = await app.open("#/planos"); await view(page, "Cronograma");
  await row(page, "Caminhar").locator(".w-n").click(); await page.click("text=+ Subitem"); await page.fill("#ft", "Comprar tênis");
  await page.fill("#fe", "2027-05-01"); await page.click("dialog .go"); await page.waitForSelector('#er:has-text("O prazo precisa ficar entre")');
  await page.fill("#fs", "2026-12-24"); await page.fill("#fe", "2026-12-26"); await page.click("dialog .go"); await page.waitForSelector('.w-sr:has-text("Comprar tênis")');
  await row(page, "Caminhar").locator(".w-b").first().click(); await page.fill("#fe", "2026-12-25"); await page.click("dialog .go");
  await page.waitForSelector('#er:has-text("ficaria fora deste prazo")'); await page.keyboard.press("Escape");
  await page.click(".w-sr >> text=Comprar tênis"); await page.click("dialog .pn"); await page.click("dialog [data-a=del]"); await page.waitForSelector('.w-s:not(:has-text("Comprar tênis"))');
});

test("checklist: totais, marcar e desfazer", opts, async () => {
  const page = await app.open("#/planos"); await view(page, "Checklist");
  const totals = () => page.locator(".ck header span").allTextContents(), before = (await totals()).map(Number);
  const plans = (await year()).plans.flatMap((p) => p.items);
  assert.equal(before.reduce((a, b) => a + b), plans.reduce((n, i) => n + (i.subitems.length || 1), 0));
  assert.equal(await page.locator('.ckr b:text-is("Vender pela internet")').count(), 0);
  const box = page.locator('.ckr:has(b:text-is("Primeiros anúncios")) .ckb');
  assert.equal(await page.locator('.k-late .ckr:has(b:text-is("Primeiros anúncios"))').count(), 1);
  await box.click(); await page.waitForSelector('.k-done .ckr:has(b:text-is("Primeiros anúncios"))');
  assert.deepEqual((await totals()).map(Number), [before[0] - 1, before[1], before[2] + 1]);
  await undo(page); await page.waitForSelector('.k-late .ckr:has(b:text-is("Primeiros anúncios"))');
  assert.deepEqual((await totals()).map(Number), before);
});

test("trazer pendências para o ano novo e desfazer", opts, async () => {
  const page = await app.open("#/ano"); await page.click('[aria-label="Próximo ano"]');
  await page.click("text=Trazer o que não terminou em 2026"); await page.waitForSelector(".bc");
  assert.ok((await year(2027)).plans.length > 0); await undo(page);
  await page.waitForSelector("text=Nenhum plano em 2027."); assert.equal((await year(2027)).plans.length, 0);
});

test("prazo do plano não muda dias úteis nem a contagem de datas", opts, async () => {
  const page = await app.open("#/ano"), totals = () => page.evaluate(() => [document.querySelector(".sc").textContent, document.querySelector(".sg.on .n0").textContent]);
  const before = await totals();
  assert.match(await page.textContent('.pms button:has-text("Vender pela internet")'), /Faltam 4 dias.*28/s);
  await page.click('.pms button:has-text("Vender pela internet")'); await page.selectOption("#fz", "done"); await page.click("dialog .go");
  await page.waitForSelector('.pms .dn:has-text("Vender pela internet")'); assert.deepEqual(await totals(), before);
  await undo(page); await page.waitForSelector('.pms button:not(.dn):has-text("Vender pela internet")');
});

test("desfazer depois de trocar de tela atualiza a tela aberta", opts, async () => {
  const page = await app.open("#/planos");
  await page.click('.kk:has-text("Planejar férias")'); await page.click("dialog [data-a=del]");
  await page.waitForSelector("#toast:not([hidden]) button");
  await page.click('#tabs span:text-is("Ano")'); await page.waitForSelector(".tw");
  const lazer = page.locator('.bc:has-text("Lazer")');
  await page.waitForFunction(() => /2 de 3/.test(document.querySelector("#v").textContent));
  await page.click("#toast button");
  await page.waitForFunction(() => /3 de 4/.test(document.querySelector("#v").textContent), null, { timeout: 5000 });
  assert.match(await lazer.textContent(), /3 de 4/);
});

test("régua do mês: subitens aparecem com o próprio nome, item de outro ano diz o ano e A fazer também tem barra", opts, async () => {
  const a = await start({ now: "2026-12-24T12:00:00" });
  try {
    const add = async (year, item) => { const plan = await a.call("POST", "/api/planner/plans", { year, name: "Investimentos" }); return a.call("POST", `/api/planner/plans/${plan.id}/items`, { title: "Investimentos", ...item }); };
    await add(2026, { status: "doing", start: "2026-02-01", end: "2027-03-31" });
    const { id } = await add(2027, { status: "todo", start: "2027-01-01", end: "2027-12-31" });
    for (const [title, start, end] of [["Aplicação", "2027-01-25", "2027-02-28"], ["Ferramentas", "2027-01-01", "2027-01-31"], ["Depois", "2027-05-01", "2027-05-31"], ["Sem data", null, null]]) await a.call("POST", `/api/planner/plan-items/${id}/subitems`, { title, start, end });
    for (const width of [1280, 390]) {
      const page = await a.open("#/ano", { width }); await page.click('[data-a="year"][data-v="1"]'); await page.waitForSelector('#yl:has-text("2027")');
      if (width < 641) await page.evaluate(() => document.querySelector(".bk0")?.click());
      await page.waitForSelector(".pms");
      assert.deepEqual(await page.$$eval(".pms button>span", (s) => s.map((e) => e.textContent.trim())), ["Investimentosde 2026", "Investimentos", "Ferramentas", "Aplicação"]);
      assert.match(await page.textContent(".pms header"), /2 em curso/);
      const bars = await page.$$eval(".pms button u:not(.pa)", (u) => u.map((e) => getComputedStyle(e).backgroundColor)); assert.ok(bars.length === 4 && bars.every((c) => c !== "rgba(0, 0, 0, 0)"), String(bars));
      // o nome fica à vista mesmo quando o subitem começa fora da parte visível da régua, sem cobrir o prazo
      const seen = await page.$$eval(".pms button", (b) => b.map((e) => { const [n, d] = [e.querySelector("span"), e.querySelector("small")].map((x) => x.getBoundingClientRect()); return n.left >= 0 && n.right <= innerWidth && n.right <= d.left + 1; }));
      assert.deepEqual(seen, [true, true, true, true], `${width}`);
      await page.click('.pms .su:has-text("Ferramentas")'); await page.waitForSelector("dialog[open]"); assert.equal(await page.textContent("#dt"), "Ferramentas");
      assert.deepEqual(page.errors, []); await page.close();
    }
  } finally { await a.stop(); }
});
