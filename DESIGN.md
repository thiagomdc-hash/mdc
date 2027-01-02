# Guia de design: estilo Orbita

Este guia descreve o visual do Orbita (v1.7.22) para replicar em outros apps. Os valores vêm do CSS em uso. Os nomes de tokens e classes foram trocados por nomes genéricos, para funcionar em qualquer projeto.

**Como usar com uma IA:** coloque este arquivo na raiz do projeto como `DESIGN.md` e peça:

> Siga o `DESIGN.md` em todas as telas. Comece pelo CSS da seção 10 e não crie cores, tamanhos de texto ou sombras fora dele. Antes de entregar, confira a lista da seção 11 em 1280 px e em 390 px.

---

## 1. A ideia

Parece uma página impressa, não um painel. O papel é claro, a tinta é preta e quem organiza a tela são linhas finas e alinhamento. A cor aparece pouco e sempre informa algo.

1. **Linhas no lugar de caixas.** Seções são separadas por fios de 1 px. Cartão branco só para itens que se movem ou se abrem, como num quadro.
2. **Cantos retos.** Botões, cartões, campos e janelas não têm raio. Círculo é para o que é redondo por natureza: ponto de situação, ação principal, "agora".
3. **Preto age, amarelo aponta.** O botão principal é preto. O amarelo marca só o agora: hoje, a posição atual, a tela aberta. Nunca é cor de texto nem de botão comum.
4. **Números grandes e leves.** Títulos e números de destaque usam peso 200 ou 300. O destaque vem do tamanho, não do negrito.
5. **Texto pequeno, com contraste.** A interface é densa (11,5 a 14 px), por isso o cinza é escuro.
6. **Sem sombra decorativa.** Só a janela sobre a página tem sombra.

## 2. Cores

O tema é só claro. Não há modo escuro.

### Base

| Token | Valor | Uso |
|---|---|---|
| `--paper` | `#ffffff` | fundo da página, cabeçalho, cartões |
| `--panel` | `#f1f0ea` | área de conteúdo |
| `--band` | `#e3e1d8` | faixa de título no topo do conteúdo, hover sobre o painel |
| `--rule` | `#cbc8bc` | fios sobre o painel |
| `--ink` | `#111111` | texto principal, botão principal, foco |
| `--ink-hover` | `#4a4a46` | hover do botão preto |
| `--text-2` | `#4c4c47` | texto secundário, rótulos |
| `--text-3` | `#5d5d58` | texto de apoio, dica de campo |
| `--mark` | `#77776f` | contornos e marcas neutras. Em texto, só acima de 24 px |
| `--track` | `#8f8f89` | trilho de linhas do tempo e eixos |

### Destaque

| Token | Valor | Uso |
|---|---|---|
| `--now` | `#edc662` | hoje, agora, tela aberta. Preenchido, leva contorno preto de 1 a 1,5 px |
| `--now-soft` | `#f7e6b5` | seleção, hover de ação redonda |

### Situação

Use sempre as mesmas cores para as mesmas ideias, em barra, ponto ou bloco.

| Token | Valor | Significa |
|---|---|---|
| `--done` | `#567d68` | feito, na meta, trabalhando |
| `--doing` | `#4b678c` | em andamento |
| `--partial` | `#a57d2f` | pausa, atenção |
| `--stopped` | `#a3523f` | parado, atrasado, gravando |
| `--todo` | contorno `--mark`, fundo branco | a iniciar |

Em **texto**, use os tons mais escuros: `#3f614f` (positivo), `#3d5a80` (em andamento) e `#8f3a2b` (negativo, atraso). Erro e "Excluir" usam `#7d2216`.

### Símbolo nos ícones

| Cor | Valor |
|---|---|
| Verde | `#a4ad97` |
| Terracota | `#d09a85` |
| Areia | `#e2c39f` |

Só nos ícones do menu e na engrenagem. Todos ficam em traço de 1,3 px, e só o da tela aberta ganha essas cores.

### Categorias

São tons fechados, com peso parecido, para nenhuma categoria gritar. Ofereça nesta ordem:

Ameixa `#7a5577`, Petróleo `#2f7480`, Oliva `#73753a`, Rosa `#a3557a`, Violeta `#6a63a0`, Café `#7d5f48`, Grafite `#4a4a46`.

- **Etiqueta:** ponto de 8 px na cor, texto na cor e fundo com 12% da cor.
- **Categoria não é situação.** Categoria aparece em ponto ou etiqueta; situação aparece em barra ou bloco.

## 3. Tipografia

Fonte única: **Hanken Grotesk**, variável, licença OFL. Sirva os arquivos do próprio app. A alternativa é `system-ui, sans-serif`.

| Papel | Tamanho / linha | Peso | Espaçamento |
|---|---|---|---|
| Relógio, número herói | 84 / 96 | 200 | -0,045em |
| Título da tela | 36 / 1,1 (celular 30) | 300 | -0,045em |
| Título de período, como o mês | 27 / 44 (celular 22) | 300 | -0,035em |
| Número de resumo | 30 / 34 | 300 | -0,02em |
| Número em lista de destaque | 24 / 28 | 400 | -0,02em |
| Título da faixa | 15 | 700 | -0,01em |
| Título de coluna | 13,5 | 600 | 0 |
| Nome de item | 13 / 18 | 500 ou 600 | 0 |
| Texto corrido | 14 / 1,45 | 400 | 0 |
| Botões e links | 13 (em janela 12,5) | 500 | 0 |
| Apoio, legenda | 12 / 18 | 400 | 0 |
| Detalhe, prazo, menu | 11,5 / 16 | 400 | 0 |
| Rótulo de campo | 11 / 14 | 400 | 0 |

- Horas, valores e datas em coluna usam `font-variant-numeric: tabular-nums`.
- A parte menos importante de um número fica menor e em cinza: os segundos em `04:00:00` têm 34 px.
- Não use CAIXA ALTA nem itálico.

## 4. Espaço e estrutura

- Largura máxima de 1480 px. Margem lateral: `max(16px, 2vw)`.
- Entre colunas: 36 px, com o fio no meio (18 px de cada lado).
- Linha de lista: 9 a 12 px acima e abaixo, com fio de 1 px em cima.
- Entre blocos: 24 px. Entre grandes seções: 52 px.
- Ponto de virada: **800 px**. Abaixo disso é celular.

```
┌──────────────────────────────────────────────────────────┐
│ ◔ Título leve        menu com ícones        ⟳ ⚙ [+ Novo] │  branco
│ contexto à esquerda                      Falta X  detalhe │
├────────────●━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┤  linha de progresso
│ Título da faixa   resumo                  filtros, visões │  --band, 51 px
├──────────────────┬──────────────────┬────────────────────┤
│ coluna           │ coluna           │ coluna             │  --panel
└──────────────────┴──────────────────┴────────────────────┘
                 degradê do painel para o branco
```

- **Faixa e painel vão de ponta a ponta** da janela, mas o conteúdo respeita a margem.
- **O painel termina em degradê** de `--panel` para branco, em cerca de 150 px. Não há rodapé.
- **Celular:** as colunas viram uma só, e o fio vertical vira horizontal. O menu desce para uma barra fixa. O botão principal vira um quadrado de 44 px com `+`.
- Linhas do tempo largas rolam para o lado dentro da própria área. A página nunca rola para o lado.

## 5. Componentes

### Botões

| Tipo | Aparência |
|---|---|
| Principal | fundo `--ink`, texto branco, 44 px de altura, 16 px nas laterais. Um por tela |
| Secundário | só texto, sem fundo nem borda. Sublinha no hover |
| Destrutivo | só texto, `#7d2216`, à esquerda da janela. Pede um segundo clique ou oferece "Desfazer" |
| Ícone | área de 44 px, ícone de 24 px |
| Ação redonda | círculo de 56 px, branco, contorno preto de 1,5 px, texto embaixo. Só para a ação central do app |

- Desativado: 50% de opacidade ou contorno `#c4c2b7`.
- **O hover é discreto:** sublinha o texto (3 px de distância) ou troca o fundo. Nada cresce nem levanta.

### Menu

- **Computador:** centralizado no cabeçalho e fixo no lugar. Ícone de 22 px dentro de um círculo de 38 px, nome embaixo em 11,5 px. A tela aberta tem **anel amarelo de 2 px** e nome em 600.
- **Celular:** barra branca fixa embaixo, com até 5 itens. A tela aberta tem um traço amarelo de 3 px no topo.

### Linha de progresso

É a assinatura visual. Trilho cinza de 1,5 px no que passou, barra preta de 5,5 px no que falta e um ponto amarelo com contorno preto no agora. Marcas finas dividem as partes. Em cima, o passado à esquerda, em cinza, e o que falta à direita, em negrito.

### Faixa e filtros

- Título à esquerda, resumo em cinza ao lado, filtros à direita.
- Opções exclusivas são texto simples. A escolhida fica preta, em 600, com traço de 2 px embaixo. Nada de pílulas.

### Listas e resumos

- **Resumo:** rótulo cinza à esquerda, valor em 600 à direita, fio em cima.
- **Linha do tempo:** ponto de 10 px na cor da situação, ligado ao próximo por um traço de 2 px. O último some em degradê.
- **Grupo que abre:** o item aberto ganha anel na cor da categoria, e os filhos aparecem embaixo, ligados por um fio de 1,5 px. Um aberto por vez.

### Cartão

Branco sobre o painel, reto, sem borda nem sombra. Margem interna de 12 px, 8 px entre cartões. Ordem: etiqueta, nome em 600, detalhe em cinza.

### Campos

- Só a linha de baixo: 1 px, `rgba(17,17,17,.24)`. No foco, fica preta com 2 px.
- Rótulo pequeno, sempre visível, acima. A dica dentro do campo não substitui o rótulo.
- Altura de 36 px com mouse e 44 px em tela de toque. No toque, o texto tem **16 px**, para o iPhone não dar zoom.

### Janela

- Até 420 px, vidro claro e desfocado, sombra larga e suave.
- Ordem: título de 14 px em 600, campos, erro, botões. Cancelar vem antes de Salvar, à direita. Excluir fica à esquerda.
- Janela com muito texto usa fundo sólido `#f4f3ee`, sem desfoque.

### Avisos

- **Passageiro:** barra preta embaixo, texto branco, raio de 12 px (a única exceção ao canto reto). Dura 2,6 s, ou 6 s quando tem "Desfazer".
- **Na página:** traço de 3 px à esquerda na cor da situação, sem fundo.

### Gráficos

- Barras lisas na cor da situação, sem grade. Meta em tracejado de 1 px, com o valor escrito.
- Hoje é amarelo com contorno preto. O passado perde força: 42% de opacidade.
- Legenda com quadradinho de 11 px. A cor nunca é a única pista: há sempre texto ou forma junto.

## 6. Ícones

- Só traço, sem preenchimento: 1,5 ou 1,6 px, pontas e cantos arredondados, `currentColor`, grade de 24 px. Lucide e Feather combinam.
- Ícone sozinho só quando é óbvio (atualizar, ajustes, adicionar), e sempre com `aria-label`.
- Sem emoji na interface.

## 7. Movimento

- 0,15 a 0,18 s, só em cor, opacidade ou um pequeno deslocamento.
- Sem animação de entrada, salto ou efeito em cascata.
- `prefers-reduced-motion` desliga tudo.

## 8. Texto

- Frases curtas, em português comum, na voz ativa.
- **Só a primeira letra maiúscula:** "Horas por dia", não "Horas Por Dia".
- Botão diz o que faz: "Salvar", "Ver a semana", "+ Marcação".
- Erro diz o que houve e o que fazer: "Sem conexão: não deu para confirmar a gravação. Tente de novo quando a internet voltar."
- Lista vazia ensina o próximo passo: "Nenhuma data neste mês. Clique num dia para incluir."
- Prefira o que a pessoa quer saber: "Faltam 4 dias" antes da data.

## 9. Acessibilidade

- Contraste de texto: no mínimo 4,5:1 também sobre `--band`. Por isso `--mark` e `--track` não servem para texto pequeno.
- Área de toque de 44 px, mesmo com desenho menor.
- Foco visível: contorno preto de 2 px, a 2 px de distância. Em campos, a linha preta.
- Escolhas com `aria-pressed`, tela aberta com `aria-current="page"`, grupo com `aria-expanded`, avisos com `role="status"`.
- Ao redesenhar a tela, o foco volta para o mesmo botão.

## 10. CSS inicial

Copie e use como base.

```css
/* Baixe a Hanken Grotesk variável (Google Fonts, licença OFL) e ajuste o caminho */
@font-face { font-family: "Hanken Grotesk"; font-weight: 100 900; font-display: swap; src: url("/fonts/hanken-grotesk-latin.woff2") format("woff2"); }

:root {
  color-scheme: light;
  --paper: #fff; --panel: #f1f0ea; --band: #e3e1d8; --rule: #cbc8bc;
  --ink: #111; --ink-hover: #4a4a46; --text-2: #4c4c47; --text-3: #5d5d58; --mark: #77776f; --track: #8f8f89;
  --now: #edc662; --now-soft: #f7e6b5;
  --done: #567d68; --doing: #4b678c; --partial: #a57d2f; --stopped: #a3523f;
  --ok-text: #3f614f; --doing-text: #3d5a80; --bad-text: #8f3a2b; --error: #7d2216;
  --font: "Hanken Grotesk", system-ui, sans-serif;
}
* { box-sizing: border-box; min-width: 0; }
[hidden] { display: none !important; }
html { overflow-y: scroll; scrollbar-color: #77776f #f1f0ea; -webkit-tap-highlight-color: transparent; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.45 var(--font); overflow-x: clip; }
h1, h2, h3, p, dl, dd { margin: 0; }
a { color: inherit; text-decoration: none; }
button, input, select, textarea { font: inherit; color: inherit; }
button { background: none; border: 0; padding: 0; cursor: pointer; }
:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.wrap { max-width: 1480px; margin-inline: auto; padding: 18px max(16px, 2vw) 56px; }
.num { font-variant-numeric: tabular-nums; }

/* cabeçalho e menu */
.top { position: relative; display: flex; align-items: center; gap: 8px; margin-bottom: 22px; }
.top h1 { font-weight: 300; font-size: 36px; line-height: 1.1; letter-spacing: -.045em; margin-right: auto; }
.icon { width: 44px; height: 44px; display: grid; place-items: center; }
.icon svg, .nav svg { fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.icon svg { width: 24px; height: 24px; }
.icon:hover { color: var(--text-3); }
.nav { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); display: flex; gap: 6px; }
.nav a { position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px; width: 78px; font-size: 11.5px; line-height: 14px; color: var(--text-3); }
.nav svg { width: 38px; height: 38px; padding: 8px; border-radius: 50%; }
.nav a:hover { color: var(--ink); }
.nav a:hover svg { box-shadow: inset 0 0 0 1px #c4c2b7; }
.nav [aria-current] { color: var(--ink); font-weight: 600; }
.nav [aria-current] svg { box-shadow: inset 0 0 0 2px var(--now); }

/* botões */
.btn { min-height: 44px; padding: 0 16px; font-size: 13px; font-weight: 500; }
.btn:hover { text-decoration: underline; text-underline-offset: 4px; }
.btn.primary { background: var(--ink); color: #fff; }
.btn.primary:hover { background: var(--ink-hover); text-decoration: none; }
.btn.danger { color: var(--error); }
.btn:disabled { opacity: .5; cursor: default; }
.link { min-height: 44px; font-size: 12px; font-weight: 500; color: var(--text-2); }
.link:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
.round { display: inline-flex; flex-direction: column; align-items: center; gap: 8px; width: 68px; font-size: 12px; font-weight: 500; }
.round span { width: 56px; height: 56px; border: 1.5px solid var(--ink); border-radius: 50%; background: #fff; display: grid; place-items: center; }
.round:hover:enabled span { background: var(--now-soft); }
.round:disabled { color: var(--mark); cursor: default; }
.round:disabled span { border-color: #c4c2b7; background: none; }

/* linha de progresso: --p de 0 a 100, a parte que já passou */
.progress-text { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; margin-bottom: 5px; font-size: 13px; line-height: 18px; color: var(--text-2); }
.progress-text strong { font-size: 14px; font-weight: 600; color: var(--ink); margin-right: 10px; }
.progress { position: relative; z-index: 1; height: 16px; }
.progress::before { content: ""; position: absolute; inset: 7px 0 auto; height: 1.5px; background: var(--track); }
.progress i { position: absolute; top: 5px; right: 0; left: calc(var(--p) * 1%); height: 5.5px; background: var(--ink); }
.progress b { position: absolute; top: 3px; left: calc(var(--p) * 1%); width: 10px; height: 10px; border-radius: 50%; background: var(--now); border: 1.5px solid var(--ink); transform: translateX(-100%); }

/* painel de ponta a ponta, faixa e colunas */
.panel { position: relative; margin-top: -8.5px; background: var(--panel); box-shadow: 0 0 0 100vmax var(--panel); clip-path: inset(0 -100vmax); }
.band { display: flex; align-items: center; flex-wrap: wrap; gap: 0 14px; min-height: 51px; background: var(--band); box-shadow: 0 0 0 100vmax var(--band); clip-path: inset(0 -100vmax); }
.band h2 { font-size: 15px; font-weight: 700; letter-spacing: -.01em; }
.band > span { font-size: 13px; color: var(--text-2); }
.options { display: flex; gap: 18px; margin-left: auto; }
.options button { min-height: 44px; font-size: 13px; color: var(--text-2); }
.options button::after { content: ""; display: block; height: 2px; margin: 3px 0 -5px; }
.options [aria-pressed=true] { color: var(--ink); font-weight: 600; }
.options [aria-pressed=true]::after { background: var(--ink); }
.cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 36px; }
.cols > section { position: relative; padding: 6px 0 24px; }
.cols > section + section::before { content: ""; position: absolute; left: -18px; top: 0; bottom: 0; width: 1px; background: var(--rule); }
.cols header { display: flex; align-items: center; gap: 8px; min-height: 44px; }
.cols h3 { font-size: 13.5px; font-weight: 600; margin-right: auto; }
.fade { height: 152px; margin-top: -2px; border-image: linear-gradient(var(--panel), var(--paper)) 0 fill / 0 / 0 100vmax; }

/* destaque, resumo, linha do tempo, cartão */
.hero { font-size: 84px; line-height: 96px; font-weight: 200; letter-spacing: -.045em; font-variant-numeric: tabular-nums; }
.hero small { font-size: 34px; letter-spacing: -.02em; color: var(--mark); }
.status { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; color: var(--text-2); }
.status::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: var(--c, var(--mark)); }
.stats div { display: flex; justify-content: space-between; align-items: baseline; border-top: 1px solid var(--rule); padding: 12px 0; font-size: 13px; line-height: 20px; }
.stats dt { color: var(--text-2); }
.stats dd { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
.bad { color: var(--bad-text); }
.good { color: var(--ok-text); }
.steps { list-style: none; margin: 2px 0 0; padding: 0; }
.steps li { --c: var(--done); position: relative; display: grid; grid-template-columns: 1fr auto; padding: 0 0 18px 24px; font-size: 13px; line-height: 20px; }
.steps li::before { content: ""; position: absolute; left: 4px; top: 15px; bottom: -5px; width: 2px; background: var(--c); }
.steps li::after { content: ""; position: absolute; left: 0; top: 5px; width: 10px; height: 10px; border-radius: 50%; background: var(--c); }
.steps li:last-child::before { bottom: 6px; background: linear-gradient(var(--c), transparent); }
.steps b { font-weight: 600; }
.steps small { grid-column: 1 / -1; font-size: 12px; line-height: 18px; color: var(--text-2); }
.card { display: block; width: 100%; padding: 12px; margin-bottom: 8px; background: var(--paper); text-align: left; }
.card b { display: block; font-size: 13px; line-height: 18px; font-weight: 600; }
.card:hover b { text-decoration: underline; text-underline-offset: 3px; }
.card small { font-size: 12px; color: var(--text-2); }
.tag { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; margin-bottom: 6px; font-size: 11.5px; line-height: 16px; color: color-mix(in srgb, var(--c) 88%, #000); background: color-mix(in srgb, var(--c) 12%, #fff); }
.tag::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
.segments { display: flex; gap: 3px; }
.segments i { flex: 1; height: 8px; background: var(--c); }

/* campos e janela */
.field { display: block; margin-top: 12px; font-size: 11px; line-height: 14px; color: #2b2b28; }
.field :is(input, select, textarea) { display: block; width: 100%; height: 36px; padding: 0; font-size: 13px; color: var(--ink); background: transparent; border: 0; border-radius: 0; border-bottom: 1px solid rgba(17, 17, 17, .24); transition: border-color .15s; }
.field textarea { height: auto; min-height: 62px; padding: 8px 0; line-height: 20px; }
.field :is(input, select, textarea):hover { border-bottom-color: rgba(17, 17, 17, .55); }
.field :is(input, select, textarea):focus { outline: none; border-bottom-color: var(--ink); box-shadow: 0 1px 0 var(--ink); }
::placeholder { color: var(--text-3); opacity: 1; }
dialog { width: min(420px, calc(100vw - 24px)); padding: 22px 24px 18px; color: var(--ink); background: rgba(255, 255, 255, .4); border: 1px solid rgba(255, 255, 255, .65); -webkit-backdrop-filter: blur(28px) contrast(.6) brightness(1.25) saturate(1.5); backdrop-filter: blur(28px) contrast(.6) brightness(1.25) saturate(1.5); box-shadow: 0 24px 60px rgba(17, 17, 17, .16); }
dialog::backdrop { background: rgba(17, 17, 17, .26); }
dialog h2 { font-size: 14px; line-height: 18px; font-weight: 600; }
dialog .btn { min-height: 36px; font-size: 12.5px; }
.pair { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; }
.actions { display: flex; align-items: center; justify-content: flex-end; margin-top: 16px; }
.actions .danger { margin-right: auto; padding-left: 0; }

/* avisos */
.toast { position: fixed; left: 50%; bottom: 18px; z-index: 9; transform: translateX(-50%); display: flex; align-items: center; gap: 14px; width: max-content; max-width: calc(100vw - 24px); min-height: 48px; padding: 2px 16px; border-radius: 12px; background: var(--ink); color: #fff; font-size: 13.5px; }
.toast button { min-height: 44px; font-weight: 700; text-decoration: underline; }
.notice { border-left: 3px solid var(--c, var(--mark)); padding: 2px 0 2px 12px; font-size: 13px; line-height: 20px; }

@media (max-width: 799px) {
  .wrap { padding-bottom: 150px; }
  .top h1 { font-size: 30px; }
  .cols { grid-template-columns: minmax(0, 1fr); }
  .cols > section + section::before { left: 0; right: 0; bottom: auto; width: auto; height: 1px; }
  .nav { position: fixed; inset: auto 0 0; z-index: 7; transform: none; gap: 0; background: var(--paper); border-top: 1px solid #c4c2b7; padding-bottom: env(safe-area-inset-bottom); }
  .nav a { flex: 1; width: auto; min-height: 58px; justify-content: center; }
  .nav svg { width: 21px; height: 21px; padding: 0; border-radius: 0; box-shadow: none !important; }
  .nav [aria-current]::before { content: ""; position: absolute; top: -1px; left: 24%; right: 24%; height: 3px; background: var(--now); }
  .toast { bottom: 84px; }
}
@media (pointer: coarse) {
  .field :is(input, select, textarea) { font-size: 16px; height: 44px; }
  dialog .btn { min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
@media (prefers-reduced-transparency: reduce) { dialog { background: #fff; -webkit-backdrop-filter: none; backdrop-filter: none; } }
```

### Exemplo de tela

```html
<div class="wrap">
  <header class="top">
    <h1>Hoje</h1>
    <nav class="nav" aria-label="Telas">
      <a href="#" aria-current="page"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>Início</a>
      <a href="#"><svg viewBox="0 0 24 24"><path d="M5 20v-6M12 20V4M19 20v-9"/></svg>Relatórios</a>
      <a href="#"><svg viewBox="0 0 24 24"><path d="M4 6h9M4 12h16M4 18h12"/></svg>Planos</a>
    </nav>
    <button class="btn primary">+ Item</button>
  </header>

  <p class="progress-text"><span>04:00 desde 08:00</span><span><strong>Faltam 04:00</strong>saída às 16:00</span></p>
  <div class="progress" style="--p:50"><i></i><b></b></div>

  <main class="panel">
    <div class="band">
      <h2>Quinta, 24 de dezembro</h2><span>2 de 5 feitos</span>
      <div class="options"><button aria-pressed="true">Dia</button><button aria-pressed="false">Semana</button></div>
    </div>
    <div class="cols">
      <section>
        <header><h3>Agora</h3></header>
        <span class="status" style="--c:var(--done)">Trabalhando</span>
        <p class="hero">04:00<small>:12</small></p>
        <button class="round"><span><svg viewBox="0 0 24 24" width="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 7v10M15 7v10"/></svg></span>Pausar</button>
      </section>
      <section>
        <header><h3>Linha do tempo</h3><button class="link">Ver o dia</button></header>
        <ol class="steps">
          <li><b>Início</b><time class="num">08:00</time><small>02:00 trabalhando</small></li>
          <li style="--c:var(--partial)"><b>Pausa</b><time class="num">10:00</time><small>00:15 de pausa</small></li>
          <li><b>Retorno</b><time class="num">10:15</time></li>
        </ol>
        <button class="card"><span class="tag" style="--c:#2f7480">Estudos</span><b>Terminar o curso</b><small>Faltam 4 dias</small></button>
      </section>
      <section>
        <header><h3>Resumo</h3></header>
        <dl class="stats">
          <div><dt>Trabalhado</dt><dd>04:00</dd></div>
          <div><dt>Saldo do dia</dt><dd class="bad">-04:00</dd></div>
          <div><dt>Saída prevista</dt><dd>16:15</dd></div>
        </dl>
        <div class="segments" role="img" aria-label="1 feito, 1 em andamento, 1 parado"><i style="--c:var(--done)"></i><i style="--c:var(--doing)"></i><i style="--c:var(--stopped)"></i></div>
      </section>
    </div>
  </main>
  <div class="fade"></div>
</div>

<dialog aria-labelledby="t">
  <h2 id="t">Incluir item</h2>
  <label class="field">Título<input></label>
  <div class="pair"><label class="field">De<input type="date"></label><label class="field">Até<input type="date"></label></div>
  <div class="actions"><button class="btn danger">Excluir</button><button class="btn">Cancelar</button><button class="btn primary">Salvar</button></div>
</dialog>
```

## 11. Conferência

- [ ] Só um botão preto por tela.
- [ ] O amarelo aparece só no agora, na seleção e na tela aberta.
- [ ] Nenhum canto arredondado além de círculos e do aviso passageiro.
- [ ] Nenhuma sombra além da janela.
- [ ] Seções separadas por fio, não por caixa.
- [ ] Título e números grandes em peso 200 ou 300.
- [ ] Horas e valores alinhados, com `tabular-nums`.
- [ ] Texto em `--ink`, `--text-2`, `--text-3` ou nos tons de texto da seção 2.
- [ ] Em 390 px: uma coluna, menu embaixo, toque de 44 px e página sem rolagem lateral.
- [ ] Teclado: foco visível em tudo o que se clica.

## 12. O que adaptar em cada app

**Mantenha:** a fonte, o papel e a tinta, os fios, os cantos retos, a linha de progresso e o sentido do amarelo.

**Troque à vontade:** o logo, as categorias e seus nomes, o número herói e o que a linha de progresso mede (dia, projeto, orçamento, curso).

**Para ter cor própria:** troque só `--now` e `--now-soft`. Escolha um tom claro em que o texto preto continue legível.
