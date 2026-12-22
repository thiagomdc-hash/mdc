# Planner — etapa 1: calendário anual e tarefas por categoria

## Intenção
App pessoal de planejamento, separado do Ponto, publicado em Docker na mesma VPS Oracle.
O produto final cobre tarefas e finanças; será feito por etapas. Esta etapa entrega um
calendário anual com compromissos e listas de tarefas por categoria.

O dono pediu: app em Docker na VPS Oracle, por etapas, calendário anual, agendas, tarefas por
categoria. Escolheu: app separado do Ponto. O restante são propostas nossas; as marcadas com
**(decisão nossa)** podem ser mudadas.

## Objetivos
- Ver o ano inteiro de uma vez e abrir qualquer dia.
- Criar compromissos: título, categoria, observação, dia inteiro ou com horário, um ou vários dias,
  repetição semanal, mensal ou anual, com fim opcional.
- Criar tarefas por categoria, com data opcional. Sem data = "A planejar".
- Criar, renomear, recolorir e excluir categorias; filtrar o ano por elas.

## Fora desta etapa
Valores financeiros, metas, sincronização com Google Agenda, notificações, edição offline,
compartilhar calendários entre pessoas.

## O que seria um fracasso
- Compromisso aparecer no dia errado (fuso, mês curto, ano bissexto).
- Uma pessoa ver dados de outra.
- Publicar o Planner derrubar o Ponto.

## Abordagens
1. **App próprio, na pasta `planner/` deste repositório — escolhida.** Mesma base do Ponto
   (FastAPI, SQLite, JavaScript puro), com container, banco e endereço próprios.
   Custo: um segundo app para manter e parte do login repetida.
2. **Área dentro do Ponto.** Um só login, backup e container. Descartada pelo dono.
3. **Framework com etapa de build (React/Next) e PostgreSQL.** Mais recursos prontos, porém mais
   memória e manutenção, sem ganho para este tamanho de app.

A pasta no mesmo repositório é **(decisão nossa)**: o app não importa nada do Ponto e pode ir para
um repositório próprio depois.

## Telas
Três abas: **Ano**, **Tarefas**, **Ajustes**. Tema claro, em português, visual da mesma família do Ponto.

**Ano, no computador (largura ≥ 900 px).** Uma linha por mês, colunas 1 a 31:

    2027   ‹ ›  [Hoje]        ● Casa ● Trabalho ○ Finanças
         1  2  3  4  5  6  7  8  9 ...
    JAN  ◦     ▬▬▬▬ viagem ▬▬▬▬
    FEV        ■  ■           ■ +2

Até 3 faixas por mês; o excedente de cada dia vira "+N". Fins de semana sombreados, feriados e o dia
de hoje destacados.

**Ano, no celular.** 12 mini-meses, começando no domingo. Quanto mais itens no dia, mais escuro
(0, 1, 2, 3, 4 ou mais).

**Painel do dia.** Ao tocar num dia: feriado, compromissos (dia inteiro primeiro, depois por horário),
tarefas da data e botões para adicionar. No dia de hoje, inclui as tarefas atrasadas. Lateral no
computador, folha inferior no celular.

**Tarefas.** Agrupadas por categoria; dentro de cada uma: atrasadas, com data, A planejar e concluídas
(recolhidas). Entrada rápida por categoria.

**Ajustes.** Categorias, conta conectada, sair e, para administradores, baixar backup.

## Regras
- Datas em `YYYY-MM-DD` e horas em `HH:MM`, sem conversão de fuso. "Hoje" vem do servidor (`TZ`).
- Fim não pode ser anterior ao início. Horário de fim exige horário de início.
- Repetição mensal no dia 31 usa o último dia dos meses curtos; anual em 29/02 usa 28/02 nos anos
  comuns. O dia original é sempre a referência (31/jan → 28/fev → 31/mar).
- Um compromisso que atravessa a virada do ano aparece nos dois anos.
- Editar um compromisso repetido altera a série toda. Ao excluir, escolhe-se "só este dia" ou "todos".
  **(decisão nossa)**
- Tarefas não se repetem nesta etapa. **(decisão nossa)**
- Excluir uma categoria mantém os itens, em "Sem categoria". **(decisão nossa)**
- Primeiro acesso cria Casa, Trabalho, Finanças, Saúde e Pessoal. Excluídas não voltam.
- Feriados nacionais calculados, sem cadastro; Carnaval e Corpus Christi aparecem como ponto
  facultativo. Feriado local pode ser um compromisso anual. **(decisão nossa)**

## Acesso e dados
- Login com Google (mesmo cliente do Ponto, com novo endereço de retorno) e/ou PIN.
- Entram só os e-mails de `ADMIN_EMAILS` e `ALLOWED_EMAILS`. Cada conta vê só os próprios dados.
- Todo acesso a um item confere o dono; item de outra pessoa responde 404.
- Backup do banco completo só para administradores ou pelo `API_TOKEN`.
- Sem internet, o app abre e avisa que está sem conexão; não grava.

## Publicação
As portas 80 e 443 da VPS já são do servidor HTTPS do Ponto. Ele passa a atender também
`PLANNER_DOMAIN` e a encaminhar para o container do Planner por uma rede Docker compartilhada,
`mdc_web`. Com `PLANNER_DOMAIN` vazio, o Ponto continua exatamente como hoje. Sem domínio próprio,
serve `planner.<ip-com-traços>.sslip.io`. O Planner também sobe sozinho, em outra VPS, com HTTPS próprio.

## Livre para quem construir
Nomes internos, ícones, espaçamentos, textos de apoio e animações.
