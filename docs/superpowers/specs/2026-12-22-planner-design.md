# Ponto + Planner — etapa 1: o ano em doze rodas

**Visual aprovado em 24/12/2026: "Fios".** Referência clicável, com dados fictícios:
`docs/superpowers/specs/2026-12-24-planner-visual.html`. Medidas, cores e proporções saem dela;
em conflito com o texto, este documento vence.

## Intenção
Área de planejamento **dentro do app Ponto**: um endereço, um login, um container e um backup. O produto final
cobre tarefas e finanças; será feito por etapas. Esta etapa substitui a planilha anual do dono:
datas do ano, período de trabalho e planos por categoria.

O dono pediu: Docker na VPS Oracle, por etapas, calendário anual, agendas, atividades por categoria.
Escolheu primeiro um app separado e depois juntar ao Ponto; vale a junção, com o menu "Dois espaços" e o Ponto no visual do Planner. As propostas nossas estão marcadas com **(decisão nossa)**.

## Objetivos
- Ver o ano inteiro de uma vez, com quanto passou e quanto falta.
- Marcar datas de um ou vários dias, com tipo (cor), detalhe e situação.
- Marcar períodos de trabalho e saber os dias úteis.
- Manter planos do ano por categoria, com situação, e levar o que sobrou para o ano seguinte.

## Fora desta etapa
Valores financeiros, horário e repetição de datas **(decisão nossa: o visual aprovado não os tem)**,
Google Agenda, notificações, edição sem internet, compartilhar entre pessoas.

## O que seria um fracasso
- Data aparecer no dia errado (fuso, ano bissexto, virada de ano).
- Uma pessoa ver dados de outra.
- Perder o que foi digitado ou importado.
- O Planner derrubar o Ponto, ou o Ponto perder registros ou marcações sem internet.
- Dados pessoais do dono irem para este repositório, que é público.

## Abordagem
O Planner é um módulo do Ponto (FastAPI, SQLite, JavaScript puro): servidor em `app/planner/`, telas em
`app/static/planner/`, rotas em `/api/planner/` e tabelas próprias `planner_*` no mesmo banco. O isolamento é
regra: as tabelas do Ponto não são alteradas; as telas do Planner só carregam quando abertas, e um erro nelas
mostra "Não foi possível abrir o Planner" sem afetar o Ponto. Descartados: app separado (pelo dono) e framework
com build e PostgreSQL (mais memória e manutenção sem ganho neste tamanho).

**O Ponto muda só na aparência.** Regras de cálculo, API, widget, atalhos do ícone, alertas, fila sem internet,
CSV, backup, convites e endereços (`#/`, `#/reports`, `#/day/…`, `#/settings`) continuam iguais.

## Telas
**Dois espaços.** No topo, **Ponto | Planner**: o escolhido em negrito com fio preto embaixo. O app abre no Ponto, e
cada espaço volta na última tela em que estava. No Ponto: **Hoje** e **Relatórios**, botão "+ Marcação". No Planner:
**Ano** e **Planos**, botão "+ Data" ou "+ Categoria". **Ajustes** abre os do espaço atual. No celular, os dois
espaços viram uma barra fixa embaixo: Ponto, Relatórios, Ano e Planos. Endereços do Planner: `#/ano` e `#/planos`.
As áreas são separadas por fios, sem sombras nem cartões arredondados.

**Ponto: Hoje**
- *Linha do dia*, no lugar da linha do ano, da entrada até a saída prevista: cinza no que passou, ocre `#a57d2f` nas
  pausas, ponto mostarda em agora, preta no que falta, risquinho a cada hora cheia. Acima, "06:09 desde 08:04" e
  "Faltam 01:51, saída às 17:03"; depois, "Meta cumprida, +00:12"; no fim, "Dia encerrado". Antes da primeira
  marcação, só o fio e "Nenhuma marcação hoje". Em dia sem meta, sem saída prevista.
- *Faixa* com a data por extenso e as etiquetas do dia. *Três colunas:* relógio de 84 px com situação, meta e os
  botões Pausa, Iniciar/Retomar/Reabrir e Encerrar (o possível em destaque, os outros apagados); Linha do tempo,
  em que clicar numa marcação a edita; Resumo com trabalhado, pausas, saldo do dia, saída prevista e banco do mês.
- Avisos (pausa longa, jornada aberta, conflito, marcação esperando internet) em linha de texto com fio à esquerda
  na cor do estado, logo abaixo da faixa. A trava do Encerrar e as demais janelas seguem o estilo das janelas do Planner.

**Ponto: Relatórios.** Faixa com o período, setas e Semana | Mês, e o filtro de etiqueta. Colunas: Resumo (média,
total, banco de horas, dias na meta), Horas por dia (barras retas; na meta `#567d68`, abaixo `#b9c7be`, hoje mostarda
com contorno; linha tracejada da meta) e Histórico com "Baixar CSV". Clicar num dia abre o detalhe dele, na mesma linguagem.

**Ponto: Ajustes.** Tudo o que existe hoje, no estilo das janelas. Cores de estado: trabalhando `#567d68`, em
pausa `#a57d2f`, encerrado `#77776f`, negativo `#8f3a2b`.

**Ano**, de cima para baixo:
1. *Linha do ano*, na largura toda, no lugar do fio que separava o cabeçalho; aparece nas telas do Planner.
   Em proporção real: fina e cinza no que passou, grossa e preta no que falta, com um risquinho na
   virada de cada mês. O ponto de hoje, mostarda `#edc662`, tem 10 px e termina onde começa o trecho que falta.
   Acima dela, "N dias passaram" à esquerda e "Faltam N dias" com os dias úteis à direita.
   *Caixa de planos*, encostada na linha, fundo `#f1f0ea`. Faixa de título `#e3e1d8` com "Planos",
   "N de M feitos", legenda das situações em uso e "Ver tudo". Uma coluna por categoria, separadas por
   fio: nome, um segmento por item e "N de M". No celular, uma categoria por linha.
2. *Doze rodas*, 2 linhas de 6. Cada dia é uma marca no aro, com o número do lado de fora:
   comum = traço cinza; trabalho = traço preto; fim de semana = bolinha vazada; feriado = traço
   vermelho; data = barra larga na cor do tipo, com um furinho se cair em fim de semana; hoje = pino
   em mostarda `#edc662`: haste e círculo do número numa forma só, com um único contorno preto, no
   lugar da marca do dia. Dentro da haste, uma linha com a cor da marca de hoje: a do tipo, se houver
   data, ou vermelha, se for feriado, ambas com fio branco em volta; preta fina, se for só trabalho;
   nenhuma nos demais dias. No centro, mês e quantidade de datas.
   Cada marca fica no centro do seu dia, com passo igual na volta toda (360° ÷ dias do mês); marcas
   vizinhas nunca se encostam, nem em datas de vários dias.
   *Fim de plano:* bolinha na cor da categoria entre a marca e o centro, no dia em que o plano termina; com
   categorias diferentes no mesmo dia, dividida nas cores. A dica traz os nomes.
   Abaixo, a legenda, que também liga e desliga cada tipo.
3. *Mês selecionado, em régua.* Setas de mês e nome; à direita "Faltam N dias" e úteis, "Começa em N dias"
   ou "Mês encerrado". Abaixo, a linha do mês, igual à do ano, com um risquinho por dia, e a caixa presa
   a ela, em quatro faixas:
   - título "Dias e datas", quantidade de datas e "+ Data";
   - um dia por coluna, com inicial da semana, número e a mesma marca das rodas. Embaixo, uma linha por
     data: com 5 dias ou mais no mês, barra na cor do tipo com nome e período; com menos, um bloco
     pequeno com o nome ao lado, que passa para a esquerda nos últimos 6 dias do mês;
   - "Planos", só quando há plano com prazo no mês: "N em curso, M terminam neste mês" e uma linha por plano,
     do que termina antes para o que termina depois, alinhada aos dias. Em cima, bolinha da categoria e nome;
     à direita, "Faltam N dias", "Falta 1 dia", "Termina hoje", "Feito" ou, em vermelho, "Prazo passou". A
     linha, na cor da situação, tem 4 px até hoje e 2 px, a 48%, no que falta; feito, vai cheia até o fim. O
     dia final é um círculo de 22 px com o número do dia, vazado, ou cheio quando feito. Plano que segue no
     mês seguinte termina em seta e mostra a data ("até 31 mar 2027"; no celular, só os dias que faltam). Um
     fio mostarda marca hoje em todas as linhas. Clicar abre o item;
   - totais: dias úteis, de fim de semana, úteis de trabalho e feriados, mais a lista de feriados.
   *Transição:* degradê suave de `#f1f0ea` para branco, só decorativo. Abaixo da caixa de planos desce
   130px (90 no celular), por trás do alto das rodas; acima do mês sobe 46px, no vão depois da legenda.
   O nome do mês e "Faltam N dias" ficam sobre o cinza cheio. Nada recortado atrás de texto.

   Clicar na data abre a edição, onde ficam detalhe e situação. No celular a régua rola para o lado e
   abre no dia de hoje. Clicar numa roda troca o mês e rola até ele se não estiver à vista.

Clicar num dia vazio abre "Incluir data"; num dia ocupado, lista o que há nele. Arrastar com o mouse
sobre os dias, na roda ou na régua, abre "Incluir data" com o período preenchido.
Durante a seleção, os dias ganham uma faixa mostarda claro `#f7e6b5` com contorno preto, sob as marcas e os
números, e o centro da roda mostra "N dias" e as datas. Se o período passa de um mês para outro, a
faixa aparece em cada roda. A régua mostra a mesma seleção, que só some ao fechar a janela.

**Mês ampliado.** Dois cliques em qualquer parte de uma roda (ou Enter no mês já selecionado) trocam as
doze rodas pela roda daquele mês, no espaço de 2×2, com o cronograma nas quatro colunas restantes; a altura
do quadro só cresce se as datas do mês não couberem. No celular, o cronograma fica abaixo da roda.
- *Cliques.* O clique simples continua igual (centro seleciona o mês, dia abre "Nova data"), mas sua ação
  espera 300 ms pelo segundo clique. Arrastar para marcar um período funciona nas duas rodas.
- *Cabeçalho.* Ícone de voltar próprio, sem texto, com 32×20 px: seta fina preta (traço de 1,4 px) com a
  bolinha mostarda de hoje na ponta direita, como a linha do ano. Com o mouse ou o foco do teclado, a bolinha
  corre 10 px em direção à seta. Dica e rótulo acessível "Voltar ao ano"; área de toque de 44×48 px. Depois dele, "Cronograma de {mês}" (só o mês no celular), setas de mês e "+ Data". O foco vai
  para o ícone só quando o mês é aberto pelo teclado. Também voltam: Esc, se não
  houver diálogo aberto, e dois cliques na roda grande.
- *Cronograma.* Fio vertical só com o que há no mês, em ordem de início: datas e feriados, com quadradinho na
  cor do tipo, dia ("23 a 28" se durar mais), nome, período, observação e situação. Feriado no mesmo dia de
  uma data de um dia entra na linha dela. Entre as datas, "N dias livres" e o intervalo, com fio pontilhado;
  livre = sem data nem feriado visível. Mês vazio = um único intervalo.
- *Dias na horizontal.* No topo, os dias 1 ao último (10,5 px, cinza; negrito nos dias com data ou feriado; hoje
  num círculo mostarda). Se a grade tiver menos de 460 px, só 1, 5, 10, 15, 20, 25, o último e hoje. Uma linha
  vertical `#f1f0eb` entre os dias, atrás dos textos. Fim de semana com fundo `rgba(120,116,96,.045)`; feriado
  com `rgba(168,74,57,.06)`, que vale também no fim de semana; facultativo não recebe fundo.
- *Período na linha.* Sob cada data ou feriado, uma linha fina `#c4c3bb` com o período preenchido (12 px de
  altura) na cor do tipo a 42%, 62% com o mouse, e uma bolinha mostarda em hoje. O preenchimento e os números
  coincidem com a coluna do dia (1 px). Entre 641 e 1279 px as linhas ficam mais compactas.
- *Hoje.* Bolinha mostarda e "Hoje, N" entre as linhas; antes dela o fio é fino e cinza, depois é grosso e
  preto. Data que atravessa hoje fica antes.
- *Ligação.* Passar o mouse numa linha destaca os dias na roda, e vice-versa. Clicar na linha abre a edição;
  num feriado, "Nova data" naquele dia.
- *Movimento.* A roda cresce da posição original em 340 ms; sem animação com `prefers-reduced-motion`.

**Meses passados.** A roda de um mês cujo último dia já passou fica mais clara: marcas e aro com 42% de
opacidade, números `#8f8f89`, números marcados e nome do mês `#74746e`. O mês atual e os próximos ficam na
cor cheia. Com o mouse ou o foco do teclado, o mês passado volta à cor
cheia; selecionado, ganha o centro cinza escuro `#4a4a46` como os outros. Num ano passado, os doze ficam claros; num ano futuro, nenhum.

**Fundo.** Na tela Ano, as cores vão de borda a borda da janela, em qualquer largura: faixas de título,
caixa de planos, degradê e área do mês, que segue em cinza até o fim da página. O conteúdo continua na
largura da página (até 1480 px, centrado). O fundo não cria rolagem lateral.

**Alinhamentos.** Tolerância de 1 px:
- margem única: setas, textos, linhas, colunas e legenda começam e terminam no mesmo ponto, também dentro
  das faixas de cor, que não têm recuo próprio; colunas de planos e de totais separadas por 36 px, com a
  divisória no meio;
- abas sempre no centro da página, sem mudar de lugar entre telas;
- faixas "Planos" e "Dias e datas" com a mesma altura (51 px) e letra (15 px);
- totais do mês em 5 colunas, com as divisórias na mesma posição das de planos (com 5 categorias);
- régua: letras, números e marcas em três linhas fixas, centradas na coluna; círculo de hoje com pelo
  menos 4 px livres acima e abaixo; barra de cada data começa e termina nas marcas dos seus dias, e
  mostra o período só com 8 dias ou mais (nas menores, na dica);
- faixas de título ("Planos", "Dias e datas"): textos no centro vertical da área entre a régua e o fim da faixa;
- quadro de Planos: primeira e última colunas nas margens da página; faixa na mesma altura da aba Ano;
- linhas do ano e do mês com a mesma espessura, em posição de pixel inteiro.

**Larguras.** Parâmetro fixo: **a página nunca fica mais estreita que 1024 px, sempre com 6 rodas por
linha**. Janela menor que isso rola para o lado, sem reorganizar nada. A exceção é o celular (até
640 px), com layout próprio: 2 rodas por linha e uma categoria de planos por linha. De 1024 a 1120 px
os números dos dias sobem de 14 para 15,5 unidades do desenho, para não ficarem menores que 10 px.
No celular
aparecem os números 1, múltiplos de 5 até 30, começo e fim de cada data, e hoje.

**Textos.** Ano em 36 px (30 no celular), nome do mês selecionado em 27, títulos de 13 a 15, texto de 13 a
13,5 e apoio em 12, que é o mínimo. As rodas têm escala própria. Campos de formulário em 16 px no
celular, para o iPhone não ampliar a tela.

**Janelas** (datas, itens, ajustes). Fundo branco com 60% de transparência (`rgba(255,255,255,.4)`) e
`backdrop-filter: blur(28px) contrast(.6) brightness(1.25) saturate(1.5)`, que clareia o que está atrás, contorno fino claro, página escurecida em 26%; 420 px de largura. Título 14 px, rótulos
11, campos 13 e botões 12,5. Campos só com uma linha embaixo, preta e mais grossa no campo em foco; seta
própria nas listas. Rótulos em `#2b2b28` e textos em vermelho
("Excluir" e erros) em `#7d2216`: contraste mínimo de 4,5 também sobre a roda escura. "Excluir" e "Cancelar" só como texto, "Salvar" em bloco preto. Em telas de
toque, campos com 16 px (evita o zoom automático do iPhone) e 44 px de altura. Fundo opaco com
`prefers-reduced-transparency`.

**Planos.** Quadro por situação, com o mesmo fundo da aba Ano de borda a borda: faixa `#e3e1d8` encostada na linha
do ano, área `#f1f0ea` e degradê de 150 px até o branco.
- *Faixa.* "Planos", "N de M feitos" e, à direita, o filtro de categorias ("Todas" e uma por categoria). Com uma
  escolhida, a contagem é só dela e aparece "Editar categoria". No celular, o filtro rola na horizontal.
- *Colunas.* A fazer, Andamento, Parcial, Parado e Feito, nas mesmas posições das cinco divisões da aba Ano
  (36 px entre elas, divisória no meio), com cor e quantidade. No celular, uma embaixo da outra.
- *Cartões.* Brancos, com marcador da categoria, nome e detalhe. Arrastar com o mouse muda a
  situação, com "Desfazer"; clicar abre a edição, com categoria, situação, início, fim e posição.
- *Marcador.* Bolinha de 8 px e nome da categoria sobre a mesma cor bem clara (13%); a bolinha se repete no
  filtro. Sete cores, diferentes das de situação: `#7a5577`, `#2f7480`, `#73753a`, `#a3557a`, `#6a63a0`,
  `#7d5f48`, `#4a4a46`. Categoria nova recebe a primeira livre do ano; troca-se em "Editar categoria". A cor
  acompanha a categoria ao trazer pendências para o ano seguinte.
- *Incluir.* "+ Item" em cada coluna já traz a situação dela e a categoria filtrada.
- *Quadro | Cronograma | Checklist.* Alternância na faixa, ao lado do título; abre no Quadro e o filtro vale nos três.
- *Subitens.* Cada item pode ter subitens com nome, início, fim e concluído. Os prazos ficam **sempre dentro do
  prazo do item**: subitem com prazo exige item com prazo, e o item não pode encolher a ponto de deixar um
  subitem de fora ("O subitem … ficaria fora deste prazo."). Mover o item leva os subitens junto. Trazer
  pendências para o ano seguinte leva os subitens não concluídos, sem prazo.
- *Cronograma.* Um quadradinho por semana do ano (53 ou 54, conforme o início da semana), 3 px entre eles,
  meses em cima. Uma linha por item com prazo, em ordem de início, com os feitos no fim; à esquerda (262 px), seta,
  nome, bolinha da categoria e resumo ("3 de 5, 1 atrasado", "Faltam 7 dias", "146 dias de atraso").
  Cores da semana: concluído `#567d68`, atrasado `#a3523f`, em andamento `#4b678c`, ainda vem (branco com contorno
  `#77776f`), fora do prazo `#e3e1d8`, esta semana mostarda `#edc662`. Em item com subitens, a cor da semana vem deles,
  na ordem atrasado, em andamento, ainda vem, concluído; semana sem subitem usa a do item. A seta abre os
  subitens embaixo, com caixa de concluir, fim e blocos mais baixos (9 px), "+ Subitem" e "Editar plano". Com
  todos concluídos, aparece "Marcar plano como feito"; o item não fecha sozinho.
- *Arrastar no Cronograma.* Com o mouse, mover ou puxar a ponta anda de semana em semana, para no limite do item ou
  dos subitens e tem "Desfazer". "Sem prazo", embaixo, guarda os demais: arrastar um deles para uma semana
  cria um prazo de 30 dias. Clicar nos blocos abre a edição, que aceita qualquer dia. No toque, as datas mudam
  na janela. No celular, os blocos ocupam a largura toda, embaixo do nome.
- *Checklist.* Três colunas: Atrasado, Em aberto e Concluído, com quantidade. Entram os subitens e os itens que
  não têm subitens. Atrasado = fim antes de hoje e não concluído. Marcar a caixa muda de coluna, com "Desfazer".
- *Ligação.* Na aba Ano, clicar numa categoria abre o quadro filtrado nela; "Ver tudo" abre com todas.
**Ajustes do Planner.** Primeiro mês do ano, início da semana, períodos de trabalho, tipos de data, exportar e
importar os dados do Planner. Feriados, conta, convites e backup ficam nos Ajustes do Ponto, com um atalho aqui.

## Regras
- Datas em `YYYY-MM-DD`, sem conversão de fuso. "Hoje" vem do servidor (`TZ`).
- Fim não pode ser anterior ao início. Uma data que cruza a virada aparece nos dois anos.
- Se duas datas caem no mesmo dia, a roda mostra a cor da mais curta; a lista do dia mostra todas.
- Situação da data: A definir, Certo, Não rolou, Em dúvida. Do plano: A fazer, Andamento, Parcial,
  Parado, Feito. "N de M" conta só Feito.
- Cor do segmento por situação, nesta ordem: Feito `#567d68`, Andamento `#4b678c`, Parcial `#a57d2f`,
  Parado `#a3523f`, A fazer vazado. A cor nunca é o único sinal: há legenda, dica com o nome do item e
  descrição para leitor de tela.
- Tipos iniciais e cores: Feriado `#a84a39`, Férias `#111111`, Passeio `#4b678c`, Prazo `#a57d2f`,
  Visita `#43766c`, Facultativo `#847060`. O dono pode criar, renomear, recolorir e excluir; excluir
  deixa as datas "Sem tipo", em cinza. Feriado e Facultativo não são excluídos, porque controlam a
  exibição dos feriados automáticos.
- Feriados nacionais calculados. Carnaval (segunda e terça), Quarta-feira de Cinzas e Corpus Christi
  são facultativos. Os feriados cadastrados no Ponto (uma lista só para todas as contas, como hoje) valem também no
  Planner e vencem o calculado: um facultativo cadastrado vira feriado. No Ponto nada muda: só os cadastrados zeram a meta.
- Dia útil = segunda a sexta que não é feriado; facultativo conta como útil.
- Dias passados incluem hoje; dias que faltam vão de amanhã a 31/12. Ano futuro mostra "Começa em N
  dias"; ano passado, "encerrado".
- "Trazer o que não terminou" aparece quando o ano não tem planos e o anterior tem pendências. Copia
  as categorias com seus itens não feitos, mantendo a situação; o ano anterior não muda.
- Prazo do plano é opcional: início e fim, ou nenhum dos dois; só um preenchido vale para os dois. Ao trazer
  pendências, os itens vão sem prazo. Planos não alteram dias úteis, dias livres nem a contagem de datas.
- Excluir, editar e trazer pendências oferecem "Desfazer".
- Excluir uma categoria de planos exclui seus itens, com confirmação que diz quantos são.
- Importar só funciona com a conta sem datas e sem planos, e grava tudo ou nada. **(decisão nossa)**
- A conta nova começa com os tipos acima e mais nada.

## Acesso e dados
- O login, o PIN, os convites e as contas são os do Ponto. Cada conta vê só os próprios dados do Planner.
- Item de outra pessoa responde 404.
- O backup que já existe leva o banco inteiro, com o Planner junto.
- Sem internet, o Ponto segue registrando marcações como hoje; o Planner abre a última cópia de cada ano já aberto no aparelho,
  avisa de quando ela é e não grava.
- Os dados da planilha do dono entram por um arquivo de importação entregue a ele, fora do repositório.

## Publicação
Nada novo na VPS: mesmo container, domínio, porta e volume. Atualizar é o mesmo procedimento do Ponto. Antes da
primeira atualização com o Planner, baixar um backup. A atualização só cria tabelas; voltar à versão anterior
funciona com o mesmo banco.

## Livre para quem construir
Nomes internos, ícone do app, textos de apoio e animações discretas.
