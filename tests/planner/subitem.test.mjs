/* Caixa do subitem: abre bloqueada, com o checklist antes das observações; o lápis libera a edição. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeBrowser, skip, start } from "./browser.mjs";

const opts = { skip, timeout: 60000 };
let app, item;
before(async () => {
  if (skip) return;
  app = await start({ now: "2027-01-12T12:00:00" });
  const plan = await app.call("POST", "/api/planner/plans", { year: 2027, name: "Investimentos" });
  item = await app.call("POST", `/api/planner/plans/${plan.id}/items`, { title: "Investimentos", status: "doing", start: "2027-01-01", end: "2027-12-31" });
});
after(async () => { await app?.stop(); await closeBrowser(); });

const add = (title, more = {}) => app.call("POST", `/api/planner/plan-items/${item.id}/subitems`, { title, start: "2027-01-01", end: "2027-01-31", ...more });
const saved = async (id) => (await app.call("GET", "/api/planner/year/2027")).plans[0].items[0].subitems.find((s) => s.id === id);
const until = async (check, what) => { for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };
async function box(title, options = {}) {
  const page = await app.open("#/planos", options); await page.click(".kt >> text=Cronograma");
  await page.click(".w-n"); await page.click(`.w-sr >> text=${title}`); await page.waitForSelector("dialog[open]");
  return page;
}
const texts = (page) => page.$$eval("dialog .ci", (l) => l.map((e) => [e.querySelector("input")?.value ?? e.textContent.trim(), e.querySelector(".ckb").getAttribute("aria-checked") === "true"]));
const CHECKS = [{ text: "Comparar", done: true }, { text: "Abrir conta", done: false }, { text: "Definir valor", done: false }];

for (const width of [1280, 390]) test(`abre bloqueada; marcar e adicionar gravam na hora (${width})`, opts, async () => {
  const { id } = await add(`Ferramentas ${width}`, { note: "Sem taxa.\nVer dia 5.", checks: CHECKS }), page = await box(`Ferramentas ${width}`, { width });
  assert.equal(await page.textContent("#dt"), `Ferramentas ${width}`);
  assert.match(await page.textContent("dialog .sb"), /1 jan a 31 jan.*Faltam 19 dias/);
  assert.equal(await page.locator("dialog :is(#ft,#fs,#fe,#fn,.ci input,.go,[data-a=del])").count(), 0, "nada preenchido pode ser editado");
  assert.equal(await page.textContent("dialog .nt"), "Sem taxa.\nVer dia 5."); assert.match(await page.textContent("dialog .pg"), /2 pendentes/);
  assert.ok(await page.evaluate(() => document.querySelector("dialog .cl").compareDocumentPosition(document.querySelector("dialog .nt")) & Node.DOCUMENT_POSITION_FOLLOWING), "checklist antes das observações");
  assert.notEqual(await page.evaluate(() => document.activeElement.tagName), "INPUT", "não abre o teclado do celular");
  await page.click('dialog .ci:has-text("Abrir conta") .ckb'); await until(async () => (await saved(id)).checks[1].done, "marcou"); assert.match(await page.textContent("dialog .pg"), /1 pendente$/);
  await page.fill("#fa", "  Aporte automático "); await page.press("#fa", "Enter"); await until(async () => (await saved(id)).checks.length === 4, "adicionou");
  assert.equal(await page.inputValue("#fa"), ""); assert.equal(await page.evaluate(() => document.activeElement.id), "fa", "pronto para o próximo");
  await page.fill("#fa", "Sem apertar Enter"); await page.click("dialog [data-a=close]"); await until(async () => (await saved(id)).checks.length === 5, "o que ficou escrito também entra");
  await page.click(`.w-sr >> text=Ferramentas ${width}`); await page.check("#fk"); await until(async () => (await saved(id)).done, "concluiu"); await page.keyboard.press("Escape");
  await page.waitForSelector(`.w-sr.k-done:has-text("Ferramentas ${width}")`);
  const s = await saved(id); assert.deepEqual([s.title, s.start, s.end, s.note], [`Ferramentas ${width}`, "2027-01-01", "2027-01-31", "Sem taxa.\nVer dia 5."]);
  const d = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.equal(d[0], d[1]); assert.deepEqual(page.errors, []); await page.close();
});

test("o lápis libera tudo; Cancelar volta a bloquear; Salvar grava e dá para desfazer", opts, async () => {
  const { id } = await add("Aplicação", { note: "Antes", checks: CHECKS }), page = await box("Aplicação"), old = await saved(id);
  await page.click("dialog .pn"); assert.equal(await page.inputValue("#ft"), "Aplicação"); await page.fill("#ft", "Outro"); await page.click('dialog >> text="Cancelar"');
  assert.equal(await page.textContent("#dt"), "Aplicação"); assert.deepEqual(await saved(id), old);
  await page.click("dialog .pn"); await page.fill("#ft", "Aplicações"); await page.fill("#fe", "2027-02-10"); await page.fill("#fn", "Depois");
  await page.fill("dialog .ci:nth-child(2) input", "Abrir a conta"); await page.press("dialog .ci:nth-child(2) input", "Enter"); assert.ok(await page.isVisible("#ft"), "Enter numa tarefa não salva a caixa");
  await page.click("dialog .ci:nth-child(3) .x"); await page.click("dialog .ci:nth-child(2) .ckb"); await page.fill("#fa", "Nova"); assert.deepEqual(await saved(id), old, "só grava ao salvar");
  await page.click("dialog .go"); await page.waitForSelector('.w-sr:has-text("Aplicações")');
  const s = await saved(id); assert.deepEqual([s.title, s.end, s.note, s.checks], ["Aplicações", "2027-02-10", "Depois", [{ text: "Comparar", done: true }, { text: "Abrir a conta", done: true }, { text: "Nova", done: false }]]);
  await page.click("#toast button"); await until(async () => (await saved(id)).title === "Aplicação", "desfez"); assert.deepEqual(await saved(id), old);
  await page.waitForSelector('.w-sr:has-text("Aplicação")'); await page.click('.w-sr >> text="Aplicação"'); await page.click("dialog .pn"); await page.click("dialog [data-a=del]");
  await until(async () => !(await saved(id)), "excluiu"); await page.click("#toast button");
  const back = async () => (await app.call("GET", "/api/planner/year/2027")).plans[0].items[0].subitems.find((x) => x.title === "Aplicação");
  await until(back, "voltou"); assert.deepEqual({ ...(await back()), id }, old, "a exclusão desfeita traz checklist e observações"); assert.deepEqual(page.errors, []); await page.close();
});

test("observação vazia já abre para escrever, e marcar uma tarefa não apaga o rascunho", opts, async () => {
  const { id } = await add("Vazio", { checks: CHECKS }), page = await box("Vazio");
  await page.fill("#fn", "Rascunho"); await page.click("dialog .ci:nth-child(2) .ckb"); await until(async () => (await saved(id)).checks[1].done, "marcou");
  assert.equal(await page.inputValue("#fn"), "Rascunho"); assert.equal((await saved(id)).note, "");
  await page.click("dialog .go"); await until(async () => (await saved(id)).note === "Rascunho", "gravou"); assert.equal((await saved(id)).checks[1].done, true);
  await page.click(".w-sr >> text=Vazio"); assert.equal(await page.textContent("dialog .nt"), "Rascunho"); await page.close();
});

test("sem internet a marca volta e a caixa avisa; arrastar o prazo mantém checklist e observações", opts, async () => {
  const { id } = await add("Rede", { note: "Fica", checks: CHECKS }), page = await box("Rede");
  await page.context().setOffline(true); await page.click("dialog .ci:nth-child(2) .ckb"); await page.waitForSelector('#er:has-text("Sem conexão")');
  assert.deepEqual(await texts(page), [["Comparar", true], ["Abrir conta", false], ["Definir valor", false]]);
  await page.fill("#fa", "Não some"); await page.press("#fa", "Enter"); await until(async () => (await page.inputValue("#fa")) === "Não some", "o texto volta para o campo");
  await page.fill("#fa", ""); await page.context().setOffline(false); await page.click("dialog .ci:nth-child(2) .ckb"); await until(async () => (await saved(id)).checks[1].done, "marcou");
  await page.keyboard.press("Escape"); await page.click('.w-sr:has-text("Rede") .ckb'); await until(async () => (await saved(id)).done, "feito");
  const s = await saved(id); assert.deepEqual([s.note, s.checks.length], ["Fica", 3]); assert.deepEqual(page.errors, []); await page.close();
});

test("subitem novo já nasce com checklist e observações; lista longa rola dentro da caixa", opts, async () => {
  const page = await app.open("#/planos", { width: 390, height: 700 }); await page.click(".kt >> text=Cronograma"); await page.click(".w-n"); await page.click("text=+ Subitem");
  await page.fill("#ft", "Novo"); await page.fill("#fa", "Um"); await page.press("#fa", "Enter"); await page.fill("#fa", "Dois"); await page.fill("#fn", "Nota"); await page.click("dialog .go");
  const find = async () => (await app.call("GET", "/api/planner/year/2027")).plans[0].items[0].subitems.find((x) => x.title === "Novo");
  await until(find, "criou"); const s = await find(); assert.deepEqual([s.note, s.checks], ["Nota", [{ text: "Um", done: false }, { text: "Dois", done: false }]]);
  await app.call("PUT", `/api/planner/plan-subitems/${s.id}`, { title: "Novo", note: "x".repeat(300), checks: Array.from({ length: 40 }, (_, n) => ({ text: `Tarefa ${n} ${"palavra".repeat(6)}`, done: n < 9 })) });
  await page.click("#upd"); await page.waitForSelector('#toast:has-text("Atualizado")'); await page.click(".w-sr >> text=Novo");
  for (const edit of [false, true]) {
    if (edit) await page.click("dialog .pn");
    const d = await page.evaluate(() => { const e = document.querySelector("dialog"), b = e.getBoundingClientRect(); return [b.top >= 0, b.bottom <= innerHeight, e.scrollWidth <= e.clientWidth, e.scrollHeight > e.clientHeight]; });
    assert.deepEqual(d, [true, true, true, true], `edição: ${edit}`);
  }
  assert.deepEqual(page.errors, []); await page.close();
});
