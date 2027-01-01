/* Planos de exemplo: dois de trabalho e um pessoal. */
const PLANS = [["Trabalho", "#7a5577", false, ["Relatório anual", "Treinamento"]], ["Projetos", "#2f7480", true, ["Meu site"]]];
export async function plans(app, year = 2026) {
  const ids = {};
  for (const [name, color, personal, items] of PLANS) {
    const p = await app.call("POST", "/api/planner/plans", { year, name, color });
    for (const title of items) ids[title] = (await app.call("POST", `/api/planner/plans/${p.id}/items`, { title, personal, status: "doing", start: `${year}-12-01`, end: `${year}-12-30` })).id;
  }
  return ids;
}
