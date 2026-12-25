/* Trabalho ou pessoal, e em qual plano: conta (tasks.js) e telas do Ponto e do Planner. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import "../../app/static/tasks.js";
import { closeBrowser, skip, start, workday } from "./browser.mjs";

const D = "2026-12-22", at = (t) => `${D}T${t}:00`, now = (t) => new Date(at(t)).getTime();
const ev = (list) => list.split(", ").map((x) => { const [event_type, t] = x.split(" "); return { event_type, ts: at(t) }; });
const task = (kind, t, title, id = title) => ({ id: kind + t, kind, ts: at(t), title, item_id: id });
const min = (s) => Math.round(s / 60);

test("tasks.js: pessoal na pausa, plano por trecho e volta à empresa", () => {
  const base = { work_date: D, events: ev("start 08:00, pause 12:00, resume 13:00, pause 15:00"), tasks: [task("company", "07:58", "Relatório"), task("company", "10:00", "Curso"), task("personal", "15:00", "Meu site")] };
  let v = taskView(base, now("16:12"));
  assert.equal(v.personal.task.title, "Meu site");
  assert.deepEqual([min(v.personal.seconds), min(v.inPause), min(v.personalSeconds), v.company.title], [72, 72, 72, "Curso"]);
  assert.deepEqual(v.entries.map((e) => [e.event?.event_type || e.task.kind, e.state, e.plan?.title || "", min(e.seconds)]), [
    ["start", "working", "Relatório", 120], ["company", "working", "Curso", 120], ["pause", "paused", "", 60], ["resume", "working", "Curso", 120], ["pause", "paused", "", 0], ["personal", "personal", "", 72]]);
  // retomar encerra, mesmo antes de o servidor confirmar
  v = taskView({ ...base, events: [...base.events, ...ev("resume 16:00")] }, now("17:00"));
  assert.equal(v.personal, null);
  assert.deepEqual([min(v.personalSeconds), min(v.inPause)], [60, 60]);
  // pausa do próprio projeto pessoal
  v = taskView({ ...base, tasks: [...base.tasks, task("personal_pause", "15:30")] }, now("17:00"));
  assert.deepEqual([v.personal.paused, v.personal.task.title, min(v.personal.seconds)], [true, "Meu site", 30]);
  v = taskView({ ...base, tasks: [...base.tasks, task("personal_stop", "15:30")] }, now("17:00"));
  assert.deepEqual([v.personal, min(v.personalSeconds)], [null, 30]);
  assert.deepEqual(taskView({ work_date: D, events: [] }, now("10:00")).entries, []);
});

const PLANS = [["Trabalho", "#7a5577", false, ["Relatório anual", "Treinamento"]], ["Projetos", "#2f7480", true, ["Meu site"]]];
export async function plans(app, year = 2026) {
  const ids = {};
  for (const [name, color, personal, items] of PLANS) {
    const p = await app.call("POST", "/api/planner/plans", { year, name, color });
    for (const title of items) ids[title] = (await app.call("POST", `/api/planner/plans/${p.id}/items`, { title, personal, status: "doing", start: `${year}-12-01`, end: `${year}-12-30` })).id;
  }
  return ids;
}
const txt = (page, sel) => page.locator(sel).innerText();

after(closeBrowser);
const opts = { skip, timeout: 40000 };
for (const width of [1280, 390]) {
  test(`Hoje: escolher plano, ir para o pessoal e voltar (${width})`, opts, async () => {
    const app = await start({ now: at("18:00") });
    try {
      await plans(app);
      await workday(app, D, "start 08:00, pause 12:00, resume 13:00");
      const page = await app.open("#/", { width });
      await page.clock.setSystemTime(new Date(`${at("16:24")}-03:00`));  // o servidor está adiante: os toques valem na hora do aparelho
      await page.waitForSelector(".wk");
      assert.match(await txt(page, ".wk"), /Trabalhando em\s+Sem plano/);
      await page.click("#swap"); await page.waitForSelector(".wop [data-id]:not([data-id=''])");
      assert.match(await txt(page, ".wop"), /Trabalho\s+Relatório anual\s+Treinamento\s+Sem plano\s+agora\s+Pessoal, não conta para a empresa\s+Meu site/);
      await page.click("text=Relatório anual");
      await page.waitForFunction(() => document.querySelector(".wk b").textContent === "Relatório anual");
      await page.clock.runFor(120000);
      const worked = await txt(page, "#s-worked");
      await page.click("#swap"); await page.click(".wop >> text=Meu site");
      await page.waitForFunction(() => document.querySelector("#st-label").textContent === "Projeto pessoal");
      await page.clock.runFor(5 * 60000);
      assert.match(await txt(page, "#timer"), /^00:0[45]/);
      assert.equal(await txt(page, "#timer-sub"), "Não conta para a empresa");
      assert.equal(await txt(page, "#s-worked"), worked);
      assert.equal(await txt(page, "#s-pause"), "01:00");  // só o almoço
      assert.match(await txt(page, "#s-own"), /Projeto pessoal\s+00:0[45]/);
      assert.match(await txt(page, ".co"), /Trabalho em pausa, 07:2\d\s+Voltar/);
      assert.equal(await page.isDisabled("#b-play"), true);
      await page.click("#b-pause");
      await page.waitForFunction(() => document.querySelector("#st-label").textContent === "Projeto pessoal em pausa");
      await page.click("#b-play");
      await page.waitForFunction(() => document.querySelector("#st-label").textContent === "Projeto pessoal");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.click("#back");
      await page.waitForFunction(() => document.querySelector("#st-label").textContent === "Trabalhando");
      assert.equal(await txt(page, ".wk b"), "Relatório anual");  // a empresa volta para o plano de antes
      await page.waitForFunction(() => !S.pending.length && !S.syncing);
      const day = await app.call("GET", `/api/day/${D}`);
      assert.deepEqual(day.events.map((e) => e.event_type), ["start", "pause", "resume", "pause", "resume"]);
      assert.deepEqual(day.tasks.map((x) => x.kind), ["company", "personal", "personal_pause", "personal", "personal_stop"]);
      assert.deepEqual(page.errors, []);
    } finally { await app.stop(); }
  });
}

test("sem internet: a troca fica na fila e é enviada depois", opts, async () => {
  const app = await start({ now: at("16:24") });
  try {
    await plans(app); await workday(app, D, "start 08:00");
    const page = await app.open("#/");
    await page.click("#swap"); await page.click("[data-close]");
    await page.route("**/api/**", (r) => r.abort());
    await page.click("#swap"); await page.click(".wop >> text=Meu site");
    await page.waitForFunction(() => document.querySelector("#st-label").textContent === "Projeto pessoal" && S.pending.length === 2);
    await page.click("#b-stop");
    await page.waitForFunction(() => document.querySelector("#st-label").textContent.startsWith("Em pausa"));
    await page.unroute("**/api/**");
    await page.evaluate(() => syncNow());
    await page.waitForFunction(() => !S.pending.length);
    const day = await app.call("GET", `/api/day/${D}`);
    assert.deepEqual([day.state, day.tasks.map((x) => x.kind)], ["paused", ["personal", "personal_stop"]]);
  } finally { await app.stop(); }
});

test("corrigir, incluir e excluir trechos; dia e Relatórios", opts, async () => {
  const app = await start({ now: at("18:00") });
  try {
    const ids = await plans(app);
    await workday(app, D, "start 08:00, pause 12:00, resume 14:00, stop 17:00");
    await app.call("POST", `/api/day/${D}/tasks`, { item_id: ids["Relatório anual"], time: "09:00" });
    const page = await app.open(`#/day/${D}`);
    await page.click("[data-add]"); await page.selectOption("[name=type]", "task");
    await page.selectOption("#ev-plan [name=item]", { label: "Meu site" });
    await page.fill("[name=time]", "12:30:00"); await page.fill("#ev-form [name=end]", "13:30:00"); await page.click("#ev-save");
    await page.waitForSelector(".o-pe");
    assert.match(await txt(page, ".pt-o"), /Relatório anual\s+09:00\s+03:00 em Relatório anual/);
    assert.match(await txt(page, ".pt-o"), /Meu site\s*pessoal\s+12:30\s+01:00 no projeto pessoal/);
    assert.match(await txt(page, ".pt-d"), /Pausas\s+01:00\s+Projeto pessoal\s+01:00/);
    await page.click(".o-pe button"); await page.fill("[name=end]", "14:30:00"); await page.click("#tk-form .go");
    await page.waitForFunction(() => document.querySelector("#tk-form .err").textContent.includes("jornada estava em andamento"));
    await page.fill("[name=end]", "13:00:00"); await page.click("#tk-form .go");
    await page.waitForFunction(() => document.querySelector(".pt-o").textContent.includes("00:30 no projeto pessoal"));
    await page.goto(`${app.base}/#/reports`);
    await page.waitForSelector(".hp");
    assert.match(await txt(page, ".hp"), /Horas por plano\s+Trabalho\s+07:00\s+Relatório anual\s+06:00\s+Sem plano\s+01:00\s+Pessoal\s+00:30\s+Meu site\s+00:30/);
    assert.equal(await page.locator(".pt-ch i.p").count(), 1);
    await page.goto(`${app.base}/#/day/${D}`);
    await page.click(".o-pe button"); await page.click("#tk-del"); await page.click("#tk-del");
    await page.waitForFunction(() => !document.querySelector(".o-pe"));
    assert.deepEqual(page.errors, []);
  } finally { await app.stop(); }
});

test("Planner: item de trabalho ou pessoal e horas no mês", opts, async () => {
  const app = await start({ now: at("18:00") });
  try {
    const ids = await plans(app);
    await workday(app, D, "start 08:00, pause 12:00");
    await app.call("POST", `/api/day/${D}/tasks`, { item_id: ids["Relatório anual"], time: "08:00" });
    await app.call("POST", `/api/day/${D}/tasks`, { item_id: ids["Meu site"], time: "12:30", end: "13:45" });
    const page = await app.open("#/ano");
    const rows = await page.locator(".pms button").allInnerTexts();
    assert.ok(rows.some((r) => /Relatório anual\s*4:00/.test(r)) && rows.some((r) => /Meu site\s*1:15 pessoal/.test(r)), rows.join("|"));
    await page.goto(`${app.base}/#/planos`); await page.waitForSelector(".kp");
    const saved = () => page.waitForFunction(() => !document.querySelector("dialog[open]"));
    const chosen = () => page.$eval("[name=pe]:checked", (e) => e.value), options = async () => Object.fromEntries((await app.call("GET", "/api/tasks/options")).map((o) => [o.title, o.personal]));
    await page.click("text=Treinamento"); await page.waitForSelector("dialog[open] .se");
    assert.equal(await chosen(), "0");
    await page.check("[name=pe][value='1']", { force: true }); await page.click("#f button.go"); await saved();
    assert.deepEqual(await options(), { "Relatório anual": false, Treinamento: true, "Meu site": true });
    // novo: começa como o último da categoria, muda com ela e respeita o que a pessoa marcou
    await app.call("POST", "/api/planner/plans", { year: 2026, name: "Vazia", color: "#73753a" });
    await page.reload(); await page.waitForSelector(".kp");
    await page.click('[data-a="new-item"]'); await page.waitForSelector("dialog[open] .se");
    assert.equal(await chosen(), "1");
    await page.selectOption("#fc", { label: "Vazia" }); assert.equal(await chosen(), "0");
    await page.selectOption("#fc", { label: "Projetos" }); assert.equal(await chosen(), "1");
    await page.check("[name=pe][value='0']", { force: true });
    await page.selectOption("#fc", { label: "Trabalho" }); assert.equal(await chosen(), "0");
    await page.fill("#ft", "Proposta"); await page.click("#f button.go"); await saved();
    assert.equal((await options()).Proposta, false);
    assert.deepEqual(page.errors, []);
  } finally { await app.stop(); }
});

/* planner.css só carrega ao abrir o Planner e fica na página: nada do Ponto pode mudar depois disso. */
for (const width of [1280, 390]) {
  test(`o Ponto fica igual depois de passar pelo Planner (${width})`, opts, async () => {
    const app = await start({ now: at("16:24") });
    try {
      const ids = await plans(app);
      await workday(app, D, "start 08:04, pause 12:02, resume 13:01, pause 15:12", "Presencial");
      await app.call("POST", `/api/day/${D}/tasks`, { item_id: ids["Relatório anual"], time: "08:04" });
      await app.call("POST", `/api/day/${D}/tasks`, { item_id: ids["Meu site"], time: "15:12" });
      const looks = (page, sel) => page.$$eval(`${sel}, ${sel} *`, (all) => all.map((e) => {
        const b = e.getBoundingClientRect(), c = getComputedStyle(e);
        return [e.tagName, e.className?.baseVal ?? e.className, Math.round(b.left), Math.round(b.width), Math.round(b.height), c.display, c.color, c.backgroundColor, c.fontSize, c.fontWeight, c.margin, c.padding].join("|");
      }));
      const tour = async (planner) => {
        const page = await app.open(planner ? "#/planos" : "#/", { width }), out = {};
        if (planner) { await page.waitForSelector(".kp"); await page.evaluate(() => { location.hash = "#/"; }); }
        await page.waitForSelector("#swap"); assert.equal(await page.locator("#planner-css").count(), planner ? 1 : 0);
        out.hoje = await looks(page, ".wk");
        await page.click("#swap"); await page.waitForSelector("dialog[open]"); out.trocar = await looks(page, "dialog[open]"); await page.click("[data-close]");
        await page.click(".o-pe button"); await page.waitForSelector("#tk-form"); out.corrigir = await looks(page, "dialog[open]"); await page.click("[data-close]");
        await page.evaluate(() => { location.hash = "#/reports"; }); await page.waitForSelector(".hp"); out.relatorios = await looks(page, ".hp");
        assert.deepEqual(page.errors, []);
        return out;
      };
      const direct = await tour(false), after = await tour(true);
      for (const k of Object.keys(direct)) assert.deepEqual(after[k], direct[k], k);
    } finally { await app.stop(); }
  });
}

/* janela do app instalado em qualquer largura: a página nunca rola para o lado, nem mostra barra em parte dela */
test("nenhuma tela tem barra de rolagem horizontal", opts, async () => {
  const app = await start({ now: at("18:00") });
  try {
    await plans(app); await workday(app, D, "start 08:00, pause 12:00");
    await Promise.all([[1366, 800, 700], [1100, 799, 390], [1000, 640, 320]].map(async (widths) => {
      const page = await app.open("#/ano", { width: widths[0], isMobile: false, hasTouch: false });
      for (const width of widths) {
        await page.setViewportSize({ width, height: 760 });
        for (const hash of ["#/ano", "#/planos", "Cronograma", "Checklist", "#/", "#/reports", `#/day/${D}`]) {
          if (hash[0] === "#") await page.evaluate((h) => { location.hash = h; }, hash); else await page.click(`.kt >> text=${hash}`);
          await page.waitForSelector({ "#/ano": ".pms", "#/planos": ".kp", "#/": "#swap", "#/reports": ".pt-ch" }[hash] || "#v");
          const bad = await page.evaluate(() => {
            const root = document.documentElement, scrolls = (e) => { const c = getComputedStyle(e); return /auto|scroll/.test(c.overflowX) && c.scrollbarWidth !== "none" && e.scrollWidth > e.clientWidth; };
            return [root.scrollWidth - root.clientWidth, ...[...document.querySelectorAll("body *")].filter(scrolls).map((e) => e.className)];
          });
          assert.deepEqual(bad, [0], `${hash} em ${width}`);
        }
      }
      assert.deepEqual(page.errors, []);
    }));
  } finally { await app.stop(); }
});

/* a resposta de uma tela pode chegar depois de a pessoa já ter ido para outra */
test("resposta atrasada não troca a tela em que a pessoa está", opts, async () => {
  const app = await start({ now: at("18:00") });
  try {
    await workday(app, D, "start 08:00, pause 12:00");
    for (const [from, slow, to, mark] of [["#/", "**/api/status*", "#/reports", ".pt-ch"], ["#/settings", "**/api/holidays", "#/", "#timer"], [`#/day/${D}`, `**/api/day/${D}`, "#/reports", ".pt-ch"]]) {
      const page = await app.open("#/reports"); await page.waitForSelector(".pt-ch");
      if (from === "#/") { await page.evaluate(() => { location.hash = "#/"; }); await page.waitForSelector("#timer"); await page.evaluate(() => { location.hash = "#/reports"; }); await page.waitForSelector(".pt-ch"); }
      let held = 0, hold = true; const free = [];
      await page.route(slow, async (r) => { if (hold) { held++; await new Promise((ok) => free.push(ok)); } await r.continue().catch(() => {}); });
      await page.evaluate((h) => { location.hash = h; }, from);
      for (let i = 0; i < 100 && !held; i++) await new Promise((r) => setTimeout(r, 30));
      assert.ok(held, `${from} pediu dados`);
      hold = false; await page.evaluate((h) => { location.hash = h; }, to); await page.waitForSelector(mark);
      free.forEach((ok) => ok()); await new Promise((r) => setTimeout(r, 500));
      assert.equal(await page.locator(mark).count(), 1, `${from} voltou por cima de ${to}`);
      assert.deepEqual(page.errors, []); await page.close();
    }
  } finally { await app.stop(); }
});
