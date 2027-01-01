# Orbita — jornada de trabalho e planejamento do ano, self-hosted

Um app, dois espaços:

- **Ponto:** registra a jornada com Iniciar, Pausa e Encerrar, prevê a hora de ir embora e gera relatórios com linha de
  meta, banco de horas e CSV. Em “Trabalhando em” se escolhe o plano do momento, da empresa ou pessoal. Funciona sem internet e tem endpoints prontos para widgets no Android.
- **Planner:** o ano em doze rodas, com datas por tipo, períodos de trabalho, feriados e as horas do Ponto por dia. Os planos do ano ficam por
  categoria, em quadro, cronograma ou checklist, com subitens e prazos. Cada subitem tem checklist próprio e observações.

Os dois usam o mesmo login, o mesmo banco e o mesmo backup. Cada conta vê só os próprios dados.

**Stack:** FastAPI + SQLite (stdlib, sem ORM) · PWA em HTML/CSS/JS puro (sem build, sem CDN) · Docker multi-arch
(`linux/arm64` e `linux/amd64`). O container usa cerca de 35 MB de RAM.

![Ponto, tela Hoje](docs/home-light.png)

![Planner, tela Ano](docs/planner-ano.png)

| Relatórios | Planos |
|---|---|
| ![](docs/reports.png) | ![](docs/planner-planos.png) |

| Trava do Encerrar | Ano no celular |
|---|---|
| ![](docs/stop-modal.png) | ![](docs/planner-celular.png) |

---

## 1. Estrutura de pastas

```
.
├── app/
│   ├── main.py                  # backend do Ponto (API, regras, alertas, CSV, backup)
│   ├── worklog.py               # plano em que se trabalha e tempo em projetos pessoais
│   ├── agents.py                # agentes de IA: chaves por pessoa e o endereço /mcp
│   ├── suggestions.py           # sugestões dos agentes, que a pessoa aprova
│   ├── planner/                 # backend do Planner: tabelas planner_*, rotas em /api/planner; meetings.py lê a agenda de reuniões; appointments.py, os compromissos criados aqui; routines.py, as rotinas da semana
│   └── static/                  # PWA servido pelo próprio FastAPI
│       ├── index.html
│       ├── app.js               # moldura, menu e telas Hoje / Dia / Relatórios / Ajustes
│       ├── dayline.js           # linha do dia: da entrada até a saída prevista
│       ├── dictate.js           # microfone para ditar nos campos de texto (reconhecimento de voz do navegador)
│       ├── meetings.js          # reuniões do dia: a de agora, a próxima, o tempo total
│       ├── routines.js          # rotinas: onde cabe na semana, a lista com anéis e a fila para marcar sem internet
│       ├── tasks.js             # a mesma conta de worklog.py, no aparelho
│       ├── planner/             # telas Ano, Planos e Agenda, carregadas só quando abertas
│       ├── fonts/               # Hanken Grotesk (licença OFL)
│       ├── styles.css           # estilos comuns e do Ponto
│       ├── outbox.js            # fila offline de marcações (IndexedDB), usada pela página e pelo SW
│       ├── sw.js                # service worker (shell offline + envio em segundo plano)
│       ├── manifest.webmanifest # PWA + atalhos de ícone (Play/Pausa/Stop)
│       └── icons/
├── tests/                       # test_app.py: Ponto; planner/: Planner e testes de tela (run.sh roda tudo)
├── Dockerfile                   # multi-stage, usuário não-root, healthcheck
├── docker-compose.yml           # app + Caddy (HTTPS) opcional
├── .env.example
└── requirements.txt
```

### Modelagem do banco (SQLite em `/data/ponto.db`)

```sql
daily_sessions (id, work_date UNIQUE 'YYYY-MM-DD', status idle|working|paused|closed,
                tag, note, created_at, updated_at)
time_events    (id, session_id → daily_sessions, event_type start|pause|resume|stop,
                ts 'YYYY-MM-DDTHH:MM:SS', source web|api|manual, note,
                original_ts  -- horário original quando editado manualmente
                edited_at, created_at,
                client_id UNIQUE  -- código gerado no aparelho (marcações offline)
               )
sync_conflicts (id, owner, client_id UNIQUE, action, ts, reason, dismissed, created_at)
settings       (key PRIMARY KEY, value JSON)
holidays       (id, date UNIQUE, name)
planner_calendars (owner PRIMARY KEY, url, synced_at, error, from_date, until_date, digest)
planner_meetings  (id, owner, title, place, start, end, all_day)
agent_keys     (id, owner, name, key_hash UNIQUE, planner 0|1, ponto 0|1, created_at, last_used, propose 0|1)
agent_suggestions (id, owner, agent_id, action, target, changes, before, kind, title, rows,
                status pending|approved|refused|undone, result, created_at, decided_at)
```

O Planner usa tabelas próprias, com prefixo `planner_`, no mesmo arquivo; as do Ponto não mudam.

Os horários são gravados na hora local (`TZ`), com precisão de segundos. `status` é um cache
derivado dos eventos e é recalculado a cada alteração.

### Regras de cálculo

Máquina de estados: `idle → start → working ⇄ (pause/resume) paused → stop → closed → resume → working`.

- **Trabalhado líquido** = soma dos intervalos `start|resume → pause|stop` (o intervalo em
  andamento conta até agora).
- **Pausas** = soma dos intervalos `pause → resume|stop`.
- **Saldo** = trabalhado − meta do dia. A meta vem do dia da semana; feriados e folgas têm meta 0.
  Os nacionais contam sozinhos a partir de 2027; os da cidade e os facultativos são incluídos em Ajustes. A folga é
  marcada na data do Planner (“Sem meta no Ponto nestes dias”) ou no Ponto, em **Dia não útil**, que pergunta o que é a data e a
  inclui no calendário da própria conta.
- **Hora de ir embora** = agora + (meta − trabalhado). Como só o tempo líquido conta, as pausas já
  feitas ficam automaticamente descontadas. Se ainda não houve pausa, também é mostrada a previsão
  *com almoço*, usando a meta de almoço configurada.
- **Planos e projetos pessoais:** cada item dos Planos é de trabalho ou pessoal, escolhido ao criar ou editar. As horas trabalhadas vão para
  o plano escolhido em “Trabalhando em”, que vale até a próxima troca. Iniciar um projeto pessoal pausa a jornada, e retomar a
  jornada encerra o projeto. O tempo pessoal fica fora do trabalhado, da meta, do saldo e do espelho em CSV (onde aparece só a
  pausa) e não é enviado aos agentes de IA. Em Planos, a visão **Horas** soma esse tempo por plano na semana, no mês e no ano, e cada
  cartão do Quadro mostra o total desde o começo.
- **Quadro dos Planos:** as colunas seguem o prazo (Atrasado, Próximos 7 dias, Até 30 dias, Depois e Sem prazo). A situação (Iniciar,
  Andamento, Parado ou Concluído) muda no próprio cartão; a barra do topo mostra o total de cada uma e filtra. Os concluídos ficam
  recolhidos no fim. “Parcial” saiu na 1.7.26: ao atualizar, esses planos passam para Andamento.
- **Cores das barras:** em Relatórios, o botão **Cores** troca as cores de “Horas por dia” (na meta, abaixo, hoje e pessoal). Ficam na conta
  e valem em todos os aparelhos dela.
- **Ditado:** os campos de texto têm um microfone que usa o reconhecimento de voz do navegador, em português. Precisa de HTTPS e,
  em geral, de internet; no Chrome o áudio vai para o Google. Onde o navegador não oferece o recurso (Firefox), o botão não aparece.
- Uma jornada que passa da meia-noite continua pertencendo ao dia em que começou.
- Edições manuais são validadas: a sequência de eventos tem que continuar coerente (ex.: não
  existe "retorno" antes do "início") e não se registra nada no futuro.

---

## 2. API

Autenticação (qualquer uma serve):

- **Navegador/PWA:** login com Google (`GET /api/auth/google/login`) → cookie de sessão HttpOnly assinado.
  `GET /api/auth/config` (público) informa se ele está configurado
  e `GET /api/me` mostra quem está conectado.
- **Widgets/scripts:** `Authorization: Bearer <API_TOKEN>`, `X-API-Key: <API_TOKEN>` ou `?token=<API_TOKEN>`.
- **Somente leitura:** `STATUS_TOKEN` (opcional) só vale em `GET /api/status`. Use esse no KWGT.
- **Agentes de IA:** cada pessoa gera a própria chave (`orb_…`) em Ajustes → Agentes de IA. Ela só vale em `/mcp`.

| Método | Rota | Descrição |
|---|---|---|
| POST/GET | `/api/action/play` | Inicia o dia ou retoma após pausa/encerramento |
| POST/GET | `/api/action/pause` | Registra uma pausa |
| POST/GET | `/api/action/stop?mode=end` | Encerra o dia |
| POST/GET | `/api/action/stop?mode=pause` | O Stop vira "apenas pausa" |
| POST/GET | `/api/action/stop` *(sem mode)* | **Trava:** não grava nada e responde `409 needs_confirmation` |
| GET | `/api/status` | Estado atual (JSON enxuto) |
| GET | `/api/day/{data}` · PATCH | Dia completo com eventos · altera etiqueta/observação |
| POST | `/api/day/{data}/events` | Marcação manual (`event_type`, `time`, `note`) |
| PATCH/DELETE | `/api/events/{id}` | Corrige horário/tipo/justificativa · exclui |
| GET | `/api/report?start=&end=&tag=` | Dias + resumo (média, banco de horas, dias acima da meta) |
| GET | `/api/export/csv?month=YYYY-MM` | Espelho de ponto (`;` + BOM UTF-8, abre direto no Excel) |
| GET | `/api/backup` | Cópia consistente do SQLite |
| — | `/api/planner/*` | Planner: `year/{ano}`, `events`, `types`, `work-periods`, `plans`, `plan-items`, `plan-subitems`, `settings`, `export`, `import`, `agenda`, `agenda/today`, `calendar`, `calendar/sync`, `appointments`, `routines`, `routines/{id}/marks/{dia}`, `routines/{id}/makeup` |
| POST | `/api/sync` | Recebe marcações feitas offline (`client_id`, `action`, `ts`); idempotente |
| GET · POST | `/api/conflicts` · `/api/conflicts/{id}/dismiss` | Marcações offline que não couberam no dia · dispensar |
| GET/PUT | `/api/settings` | Metas por dia da semana, almoço, alertas, etiquetas, webhook |
| GET/POST/DELETE | `/api/holidays` | Feriados |
| GET | `/api/days-off` | Feriados e folgas da conta, deste ano e do próximo |
| GET/POST/DELETE | `/api/agents` | Agentes de IA da pessoa conectada (só com login no app) |
| GET/POST | `/api/agents/suggestions…` | Sugestões dos agentes: listar, aprovar, recusar e desfazer (só com login no app) |
| POST | `/mcp` | Consulta e sugestões dos agentes de IA, no Model Context Protocol |
| GET | `/api/docs` | Swagger |

Modificadores das ações e do status: `?plain=1` devolve só uma linha de texto (bom para toast),
`?full=1` devolve o dia completo com os eventos.

```json
// GET /api/status
{
  "state": "working", "state_label": "Trabalhando", "work_date": "2026-12-14",
  "worked": "04:44", "pause": "00:52", "balance": "-03:16", "target": "08:00",
  "expected_exit": "17:50", "expected_exit_with_lunch": "17:50",
  "last_event": {"type": "resume", "time": "13:24:05"},
  "tag": "Home Office", "alerts": [],
  "text": "▶ Trabalhando · 04:44 · sai 17:50"
}
```

### Compromissos

A tela **Agenda** funciona sozinha, sem nenhum calendário ligado. **+ Compromisso** (ou um clique num horário livre da semana,
no computador) inclui título, lugar, dia, início e fim; clicar num compromisso muda ou exclui. **Dia inteiro**, na mesma janela, cria uma
data do Planner, e as datas do ano também aparecem na semana. Os compromissos de hoje entram na tela Hoje do Ponto, contam para as
sugestões das rotinas e vão na exportação. Não são enviados ao Outlook nem lidos pelos agentes de IA.

### Agenda de reuniões (Outlook e outros)

O Orbita lê o calendário publicado por um link ICS e mostra as reuniões na tela Hoje do Ponto e na tela **Agenda** do
Planner. Ele só lê: nada muda no Outlook. Para ligar:

1. No Outlook da web, abra **Configurações → Calendário → Calendários compartilhados**.
2. Em **Publicar um calendário**, escolha o calendário e **Pode exibir todos os detalhes**, e toque em **Publicar**.
3. Copie o link **ICS**. No Orbita, abra **Planner → Agenda** e cole em **Ligar a agenda do Outlook**.

Se a opção de publicar não aparecer, a empresa a desativou. O servidor lê o link a cada 15 minutos
(`CALENDAR_SYNC_MINUTES`; `0` desativa), e o botão de atualizar da tela Agenda lê na hora; o Outlook pode demorar mais para publicar uma mudança.
São guardados título, lugar, início e fim, de dois meses atrás a seis à frente. As reuniões não entram nas datas do Planner,
na exportação, nas metas do Ponto nem no que os agentes de IA leem.

### Rotinas

Academia, corrida, leitura: cada rotina tem uma meta de vezes por semana (segunda a domingo), uma duração e um horário
preferido. Crie a primeira em **Planner → Agenda** ou em **Ajustes do Planner → Rotinas**; ela passa a aparecer na tela Hoje.

- Tocar no centro do anel marca o dia, mesmo sem internet. Tocar no nome corrige o horário ou edita a rotina.
- A Agenda sugere onde o próximo cabe, desviando dos compromissos. As sugestões são calculadas na hora e nunca gravadas.
  Funciona também sem calendário ligado.
- Se faltou na semana passada, de segunda a quarta aparece o convite para repor: aceitar soma 1 à meta só daquela semana.
- Férias, viagens e datas "sem meta no Ponto" diminuem a meta na proporção dos dias. Cada tipo de data tem a opção
  **Pausar rotinas nestes dias**.

As rotinas não mudam as horas nem as metas do Ponto, não aparecem no ano nem nos planos, os agentes de IA não as leem, e elas
vão junto na exportação do Planner.

### Agentes de IA (Muse e outros)

Em **Ajustes → Agentes de IA → Ligar um agente**, dê um nome, marque o que ele pode ver e copie o endereço
(`https://SEU_DOMINIO/mcp`) e a chave, que aparece uma única vez. No agente, crie um conector com esse endereço e use a
chave como `Authorization: Bearer orb_…` (ou `X-API-Key`). O servidor precisa estar acessível por HTTPS.

| Ferramenta | Área | O que responde |
|---|---|---|
| `consultar_datas` (`inicio`, `fim`) | Planner | Datas, períodos de trabalho e feriados; sem argumentos, os próximos 90 dias |
| `consultar_planos` (`ano`) | Planner | Planos por categoria, com situação, prazos e subitens (com observações e checklist) |
| `consultar_ponto_do_dia` (`data`) | Ponto | Marcações, horas, saldo e saída prevista |
| `consultar_horas` (`inicio`, `fim`) | Ponto | Horas, média e banco de horas; sem argumentos, o mês até hoje |
| `propor_nova_data`, `propor_mudar_data` | Planner, com permissão de propor | Sugere criar ou mudar uma data (`recorrencia`: `nenhuma` ou `anual`) |
| `propor_novo_plano`, `propor_mudar_plano` | idem | Sugere criar ou mudar um plano |
| `propor_novo_subitem`, `propor_mudar_subitem` | idem | Sugere criar ou mudar um subitem, inclusive as observações (em tópicos, por exemplo) e novas tarefas no checklist |
| `consultar_sugestoes` | idem | O que a pessoa decidiu sobre as sugestões deste agente |

Propor é uma permissão à parte, desligada por padrão. **Nada muda no Planner até a pessoa aprovar:** um círculo amarelo no
topo do app mostra quantas sugestões esperam, e a lista mostra o que muda em cada uma. Se o item mudou depois da
sugestão, ela não grava por cima. **Aprovar todas** aprova de uma vez as que ainda valem, e cada uma pode ser desfeita. O agente nunca apaga e não altera o Ponto. No checklist, só acrescenta
tarefas; nas observações, propõe um texto novo, e a tela mostra o de antes e o de depois. O que ele consultar é enviado à empresa que o
opera. Para mudar as permissões de um agente, remova-o e ligue de novo.

---

## 3. Deploy na Oracle Cloud (Always Free)

**Shape:** a `VM.Standard.A1.Flex` (ARM64, ex.: 1 OCPU / 6 GB) é a mais folgada. A
`VM.Standard.E2.1.Micro` (AMD64, 1 GB) também roda bem. A imagem é a mesma nas duas
arquiteturas: o `docker build` na própria VM gera a versão certa.

### 3.0 Caminho rápido: instalação automática pelo console (recomendado)

O script [`deploy/oracle-cloud-init.sh`](deploy/oracle-cloud-init.sh) faz sozinho tudo o que as
seções 3.1 a 3.3 descrevem: swap, Docker, firewall da VM, clone do código, `.env` com segredos
aleatórios, HTTPS e backup diário. Sem domínio próprio, ele usa `<ip-com-traços>.sslip.io`,
um nome gratuito que aponta para o IP da VM e já recebe certificado HTTPS.

No [console da Oracle](https://cloud.oracle.com/?region=sa-saopaulo-1), região **Brazil East (São Paulo)**:

1. **Menu ☰ → Compute → Instances → Create instance.**
2. **Image and shape:**
   - *Change image* → **Canonical Ubuntu 24.04**;
   - *Change shape* → **Ampere → VM.Standard.A1.Flex**, 1 OCPU e 6 GB (*Always Free eligible*).
     Se aparecer *Out of capacity*, tente de novo mais tarde ou use **VM.Standard.E2.1.Micro** (AMD).
3. **Networking:** *Create new virtual cloud network* + *public subnet*, com
   **Assign a public IPv4 address** marcado.
4. **Add SSH keys:** *Generate a key pair for me* → **baixe a chave privada** (é a única chance).
5. **Show advanced options → Management → Paste cloud-init script:** cole o conteúdo de
   `deploy/oracle-cloud-init.sh`. Ajuste antes o topo do arquivo: o login com Google (seção 3.4), seu e-mail em `ADMIN_EMAILS` e, se tiver, o `DOMAIN`. O Google também pode ser preenchido depois, no `.env`.
6. **Create.** Anote o *Public IP address* da instância.
7. **Abra as portas na rede da Oracle:** na página da instância → *Subnet* → *Security Lists* →
   *Default Security List* → **Add Ingress Rules**:
   - Source CIDR `0.0.0.0/0`, IP Protocol **TCP**, Destination Port Range **80,443**;
   - (opcional) mais uma regra **UDP** porta **443**, para HTTP/3.
8. Espere uns **5–10 minutos** (o build roda na própria VM) e abra
   `https://SEU-IP-COM-TRACOS.sslip.io`. Por exemplo, o IP `150.230.10.20` vira
   `https://150-230-10-20.sslip.io`.

Para ver o andamento ou os segredos (`API_TOKEN` dos widgets, `STATUS_TOKEN` do KWGT):

```bash
ssh -i chave-baixada.key ubuntu@SEU_IP
sudo tail -f /var/log/ponto-install.log   # andamento da instalação
sudo cat ~/ponto/.env                      # segredos gerados
```

(Em vez de SSH local, você pode usar o **Cloud Shell**, ícone `>_` no topo do console.)

> Se o certificado HTTPS não sair (por limite de emissão do Let's Encrypt no sslip.io),
> crie um subdomínio grátis no [DuckDNS](https://www.duckdns.org) apontando para o IP, coloque-o
> em `DOMAIN` e `PUBLIC_URL` no `~/ponto/.env` e rode `docker compose --profile https up -d`.
>
> Para o **login com Google**, o URI de redirecionamento é `https://SEU_DOMINIO/api/auth/google/callback`
> (seção 3.4). Depois de editar o `.env`, rode `cd ~/ponto && docker compose --profile https up -d`.

As seções abaixo descrevem o mesmo processo à mão.

### 3.0b Instalação pelo Portainer

Se o servidor já tem Docker e Portainer:

1. Libere as portas **80 e 443** na Security List da Oracle e no iptables da VM (seção 3.1).
2. No Portainer: **Stacks → Add stack**, nome `ponto`, método **Repository**:
   - **Repository URL:** `https://github.com/thiagomdc-hash/mdc`
   - **Repository reference:** `refs/heads/claude/ecstatic-ramanujan-m7cj3n`
   - **Compose path:** `docker-compose.portainer.yml`
3. Em **Environment variables**, adicione:

   | Nome | Valor |
   |---|---|
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | login com Google, a única forma de entrar (seção 3.4) |
   | `ADMIN_EMAILS` | seu e-mail do Google |
   | `API_TOKEN` | token longo e aleatório (widgets) |
   | `SECRET_KEY` | outra sequência longa e aleatória |
   | `DOMAIN` | seu domínio, ou `SEU-IP-COM-TRACOS.sslip.io` |
   | `TZ` | `America/Sao_Paulo` |
   | `STATUS_TOKEN`, `ALLOWED_EMAILS`, `WEBHOOK_URL`, `WIDGET_OWNER` | opcionais |

   Para gerar os tokens, rode `openssl rand -hex 24` em qualquer terminal (inclusive o Cloud Shell
   da Oracle), ou use um gerador de senhas com 40 ou mais caracteres.
4. **Deploy the stack.** O primeiro deploy constrói a imagem no próprio servidor (1–3 min).
   Depois, abra `https://SEU_DOMINIO`.

**Para atualizar:**

1. No app, **Ajustes → Exportação e backup → Backup do banco → Baixar**. Guarde o arquivo.
2. No Portainer, abra a stack → **Pull and redeploy**, com *Re-pull image and redeploy* **desmarcado** (a imagem é montada no próprio servidor; marcado, dá erro).
3. Abra o app e toque em **Atualizar** (seta circular no topo): ele traz os dados e, se houver, a versão nova. Vindo da 1.6.0 ou anterior, que não têm o botão, feche e abra o app de novo. A versão aparece em **Ajustes → Sessão**.

**Para voltar à versão anterior:** na stack, troque *Repository reference* para uma branch ou tag que tenha a versão anterior e use
**Pull and redeploy** de novo. O mesmo banco serve nas duas versões: a 1.4.0 só criou tabelas `planner_*`, que a 1.3.1 ignora. Os
dados do Planner continuam lá e reaparecem quando a versão nova voltar.

### 3.1 Preparar a VM (Ubuntu 22.04/24.04)

```bash
# Docker + plugin compose
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
```

**Liberar portas 80/443.** Na Oracle isso é feito em dois lugares:

1. **Console OCI** → Networking → VCN → *Security List* (ou NSG) da sub-rede → *Add Ingress Rules*:
   origem `0.0.0.0/0`, TCP, portas `80` e `443`.
2. **Firewall da VM.** As imagens Ubuntu da Oracle vêm com regras `iptables` que bloqueiam tudo:
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80  -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
   (Oracle Linux: `sudo firewall-cmd --permanent --add-service={http,https} && sudo firewall-cmd --reload`.)

### 3.2 Domínio

O PWA (service worker, instalação, notificações) **exige HTTPS**. Aponte um registro DNS `A` para o
IP público da VM. Sem domínio próprio, um subdomínio gratuito do [DuckDNS](https://www.duckdns.org)
resolve (ex.: `meuponto.duckdns.org`).

### 3.3 Subir

```bash
git clone <este-repo> ponto && cd ponto
cp .env.example .env
# gere segredos fortes:
sed -i "s/^API_TOKEN=.*/API_TOKEN=$(openssl rand -hex 24)/; s/^SECRET_KEY=.*/SECRET_KEY=$(openssl rand -hex 32)/" .env
nano .env        # defina DOMAIN, PUBLIC_URL e o login com Google, seção 3.4 (e STATUS_TOKEN se for usar KWGT)

docker compose --profile https up -d --build
docker compose logs -f
```

O Caddy emite e renova o certificado Let's Encrypt sozinho. Depois é só abrir `https://SEU_DOMINIO`.

### 3.4 Login com Google

O login usa OpenID Connect com PKCE e não precisa de bibliotecas extras. Quem pode entrar com
Google é controlado por duas listas:

- **`ADMIN_EMAILS`** (variável de ambiente): acesso total — incluindo convidar/remover outras
  contas e baixar o backup completo (`/api/backup`).
- **convidados**: qualquer outra conta Google que um admin adicionar na própria tela do app
  (**Ajustes → Acesso ao app**, só aparece para quem está em `ADMIN_EMAILS`). Cada convidado só
  enxerga os **seus próprios** dias, eventos, etiquetas e configurações — convidar alguém não dá
  acesso ao histórico de mais ninguém, só ao `/api/backup` (que continua restrito a
  `ADMIN_EMAILS`).

`ALLOWED_EMAILS` só é lida **uma vez**, na primeira inicialização, para popular a lista de
convidados no banco (compatibilidade com instalações antigas) — depois disso ela não tem mais
nenhum efeito; gerencie a lista pela tela do app.

É a única forma de entrar. O login por PIN saiu na 1.7.22: `APP_PIN` não tem mais efeito e pode ser
apagado. Registros feitos por ele continuam no banco, na conta `pin`, mas nenhuma tela os mostra. Os widgets
usam a conta de `WIDGET_OWNER` (`google:voce@gmail.com`) ou, sem ela, a do administrador, se houver um só.

> **Tela de consentimento OAuth em modo "Teste" (ver passo 2 abaixo):** mesmo convidando alguém
> pela tela do app, a pessoa só consegue *completar* o login do Google se o e-mail dela também
> estiver cadastrado como "usuário de teste" no Google Cloud Console — essa é uma restrição do
> próprio Google, anterior ao seu app. Para convidar qualquer pessoa sem precisar cadastrá-la lá
> antes, publique o app em **Produção** na tela de consentimento OAuth.

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/) e crie um projeto (ex.: "Orbita").
2. **APIs e serviços → Tela de consentimento OAuth** (ou *Google Auth Platform*):
   - tipo de usuário **Externo**; nome do app "Orbita"; e-mail de suporte;
   - escopos: nenhum além dos padrão (`openid`, `email`). Como são escopos básicos, não é
     preciso passar por verificação do Google;
   - em **Público-alvo / Usuários de teste**, adicione o(s) seu(s) e-mail(s). Para uso pessoal, o app
     pode ficar em modo *Teste* para sempre — mas nesse modo **só os e-mails cadastrados aqui como
     usuários de teste conseguem logar**, mesmo convidando outras contas pela tela do app. Para
     convidar qualquer conta Google sem precisar cadastrá-la aqui antes, publique o app em
     **Produção** nesta tela.
3. **Credenciais (ou Clientes) → Criar ID do cliente OAuth** → tipo **Aplicativo da Web**:
   - **URIs de redirecionamento autorizados:** `https://SEU_DOMINIO/api/auth/google/callback`.
     O Google exige HTTPS. A única exceção é `http://localhost`, útil em desenvolvimento.
4. Copie o *ID do cliente* e a *chave secreta* para o `.env`:
   ```env
   GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   ADMIN_EMAILS=voce@gmail.com     # acesso total (backup + convidar/remover outras contas)
   ALLOWED_EMAILS=                # só usado para popular convidados na 1ª execução; depois, use a tela do app
   PUBLIC_URL=https://SEU_DOMINIO
   ```
5. `docker compose --profile https up -d` e o botão **Fazer login com o Google** aparece na
   tela de entrada. Depois de entrar com a conta de `ADMIN_EMAILS`, vá em **Ajustes → Acesso ao
   app** para convidar as demais contas.

Se um admin remover um e-mail convidado pela tela do app, as sessões abertas por essa conta
caem na próxima requisição. Para derrubar *todas* as sessões, troque o `SECRET_KEY`. Os widgets
não são afetados: eles continuam usando o `API_TOKEN`.

> **Teste rápido sem domínio:** troque a porta do serviço `ponto` para `"8000:8000"`, defina
> `COOKIE_SECURE=false` e rode `docker compose up -d`. Abra a porta 8000 na Security List e no
> iptables e acesse `http://IP:8000`. Tudo funciona, menos instalação do PWA e service worker.

> **Docker Hub com limite de downloads?** Use um espelho da mesma imagem oficial:
> `docker compose build --build-arg PYTHON_IMAGE=mirror.gcr.io/library/python:3.12-slim`.

### 3.5 Operação

```bash
# atualizar
git pull && docker compose --profile https up -d --build

# o app já guarda uma cópia por dia em /data/backups (os 14 últimos dias; BACKUP_KEEP muda, 0 desativa)
# e mais uma, `orbita-<dia>-antes-<versão>.db`, quando sobe numa versão diferente.
# Elas ficam no mesmo disco do banco. Para ter uma cópia fora dele, no cron de outra máquina:
0 23 * * * curl -fsS -H "Authorization: Bearer SEU_API_TOKEN" https://SEU_DOMINIO/api/backup -o ~/backups/ponto-$(date +\%F).db

# restaurar um backup
docker compose stop ponto
docker run --rm -v ponto_ponto_data:/data -v $PWD:/b alpine sh -c "cp /b/ponto-AAAA-MM-DD.db /data/ponto.db && rm -f /data/ponto.db-wal /data/ponto.db-shm && chown 1000:1000 /data/ponto.db"
docker compose start ponto
```

(O nome do volume é `<pasta>_ponto_data`. Confira com `docker volume ls`.)

---

## 4. Android

### 4.1 Instalar o PWA

Abra o site no Chrome → menu ⋮ → **Instalar app**. Com toque longo no ícone aparecem os
atalhos **Play / Pausa / Stop**. O Stop sempre abre o modal de confirmação.

### 4.1b Funcionamento sem internet

Os botões ▶ ❚❚ ■ do app (e os atalhos do ícone) funcionam sem conexão:

- cada toque vai para uma fila no próprio aparelho (IndexedDB), com o horário exato e um código único;
- o cronômetro, a previsão de saída e a linha do tempo são calculados no aparelho, e as marcações
  pendentes aparecem como **esperando internet**;
- quando a internet volta, a fila é enviada sozinha (`POST /api/sync`). Com o app aberto, o envio é imediato.
  Com ele fechado, o Chrome do Android usa *Background Sync*;
- o servidor grava cada marcação no horário em que foi feita, ignora repetidas (pelo código único) e
  encaixa tudo em ordem com o que veio de outros lugares (widgets, outro aparelho). O que não couber
  (ex.: duas retomadas seguidas) não é descartado: vira um aviso **"Marcação feita sem internet não aplicada"** na
  tela Hoje, para corrigir no dia.

Relatórios e Ajustes mostram a última cópia carregada; alterações neles exigem internet. O Planner também
abre sem internet, com a última cópia de cada ano já aberto no aparelho e um aviso de quando ela é; para alterar,
precisa de conexão. O app precisa ter sido aberto com internet pelo menos uma vez no aparelho. Os atalhos do HTTP Shortcuts falam direto
com o servidor e continuam precisando de conexão.

### 4.2 Botões na tela inicial com **HTTP Shortcuts** (gratuito, recomendado)

Instale o [HTTP Shortcuts](https://http-shortcuts.rmy.ch/) (Play Store / F-Droid) e crie três atalhos
do tipo *Regular Shortcut*:

| Atalho | Método | URL |
|---|---|---|
| ▶ Play | POST | `https://SEU_DOMINIO/api/action/play?plain=1` |
| ❚❚ Pausa | POST | `https://SEU_DOMINIO/api/action/pause?plain=1` |
| ■ Stop | POST | `https://SEU_DOMINIO/api/action/stop?mode=end&plain=1` |

Em cada atalho:

1. **Authentication** → *Bearer Authentication* → cole o `API_TOKEN`.
2. **Response Handling** → *On success*: **Show as toast** (mostra algo como `▶ Trabalhando · 04:44 · sai 17:50`).
   Em caso de erro (ex.: pausar algo que já está pausado) o toast mostra `⚠ Ação indisponível…`.
3. **Só no Stop:** *Trigger & Execution Settings* → ative **Require Confirmation**. Assim o
   Android pede confirmação nativa antes de encerrar o dia.

**Stop com as mesmas opções do app (recomendado):** crie uma variável global do tipo
**Select** chamada `modo`, com as opções `Encerrar Dia` → valor `end` e `Apenas Pausa` → valor
`pause`. Use a URL `https://SEU_DOMINIO/api/action/stop?mode={modo}&plain=1`. Ao tocar, aparece
o mesmo diálogo do app, e *Cancelar* não envia nada.

Para colocar na tela inicial: toque longo no atalho → **Place on Home Screen**, ou adicione o widget
*HTTP Shortcuts* e escolha o atalho. Dá para agrupar os três numa categoria e usar o widget de
categoria.

Um quarto atalho `GET /api/status?plain=1` serve como "consultar" rápido.

### 4.3 Widget de status com **KWGT** (opcional)

O KWGT não envia cabeçalhos, então use o token somente-leitura na URL:

- Texto do widget: `$wg("https://SEU_DOMINIO/api/status?token=SEU_STATUS_TOKEN", json, .text)$`
- Outros campos: `.worked`, `.expected_exit`, `.balance`, `.state_label`
- Cor por estado: `$if(wg("…", json, .state) = working, #34D399, wg("…", json, .state) = paused, #FBBF5C, #94A3B8)$`
- Botões: *Touch* → **Launch Shortcut** → escolha os atalhos do HTTP Shortcuts criados acima.

Ajuste a atualização do KWGT para 1–5 min. O `STATUS_TOKEN` não consegue registrar ações.

### 4.4 Notificações push (pausa longa, jornada esquecida, meta atingida)

O servidor verifica a cada minuto e envia um webhook uma única vez por ocorrência. `WEBHOOK_URL` vale
para os administradores e a conta de `WIDGET_OWNER`; cada convidado informa o seu nos Ajustes. Com o app
[ntfy](https://ntfy.sh) (gratuito):

1. No app ntfy, assine um tópico difícil de adivinhar, ex.: `ponto-7f3a9c2e1b`.
2. Em **Ajustes → Notificações** do Ponto, cole `https://ntfy.sh/ponto-7f3a9c2e1b`, formato
   *ntfy*, e toque em **Enviar um teste**.

O formato *JSON genérico* (`{"title","message","kind"}`) serve para Home Assistant, n8n, Gotify
via bridge e afins. Com o app aberto, também existem alertas visuais e notificações do navegador
(ative em Ajustes).

---

## Desenvolvimento local

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest -q                        # servidor: Ponto e Planner
sh tests/planner/run.sh          # tudo; as telas usam Node 22 e Playwright, e são puladas se ele faltar
DB_PATH=./data/ponto.db API_TOKEN=dev SECRET_KEY=dev ADMIN_EMAILS=dev@example.com \
  GOOGLE_CLIENT_ID=dev GOOGLE_CLIENT_SECRET=dev uvicorn app.main:app --reload
# http://localhost:8000  (localhost conta como contexto seguro: o service worker funciona)
# Para entrar sem o Google, crie o cookie ponto_session no navegador com o valor que isto mostra:
SECRET_KEY=dev python -c "import app.main as m; print(m.make_session_cookie('google:dev@example.com'))"
```

## Segurança

- O login com Google abre um cookie `HttpOnly`, `SameSite=Strict`, assinado com HMAC e com
  validade configurável. A permissão é conferida de novo a cada requisição.
- O login com Google valida `state`, `nonce`, PKCE (S256), emissor, audiência, expiração,
  e-mail verificado e se o e-mail está em `ADMIN_EMAILS` ou na lista de convidados (tabela
  `invited_emails`, gerenciada em Ajustes → Acesso ao app). O `id_token` vem direto do endpoint
  de token do Google por TLS.
- `/api/backup` (banco inteiro, todos os usuários) e `/api/users` (gerenciar convidados) exigem
  `ADMIN_EMAILS` ou o `API_TOKEN` — um convidado comum não tem acesso a nenhum dos dois.
- As chaves dos agentes de IA abrem só `/mcp` e só os dados de quem as criou, dentro do que a
  pessoa marcou. Elas não alteram nada: no máximo, deixam
  até 50 sugestões esperando, que só o login da pessoa no app aprova. O banco guarda apenas o SHA-256 delas. Remover o agente, ou remover a pessoa, corta o acesso na
  hora. Após 20 chaves erradas em 15 min, o endereço recebe `429` para novas chaves erradas.
- Sem `SECRET_KEY`, o app sorteia uma chave e a guarda em `/data/secret.key`. Os valores de exemplo do `.env.example` não valem.
- Webhooks e agendas só saem para a internet: o endereço é conferido na hora de conectar, e cada pedido tem prazo total.
- O link da agenda de reuniões dá acesso ao calendário: fica só no banco, por pessoa, e a API nunca o devolve. O servidor só
  busca endereços `https` fora da rede interna, conferindo também cada redirecionamento.
- Tokens são comparados em tempo constante. Respostas da API saem com `Cache-Control: no-store`
  e o service worker nunca guarda `/api/*` em cache.
- O container roda como usuário sem privilégios (uid 1000) e o app só fica exposto em
  `127.0.0.1`. O acesso externo passa pelo Caddy com HTTPS.
- Prefira `POST` com cabeçalho `Authorization`. `GET` com `?token=` existe para
  automações que não enviam cabeçalhos, mas deixa o token em logs e históricos.
