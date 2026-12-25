# Agenda de reuniões

**Para quê:** ver as reuniões do dia, com horário, sem poluir as rodas do ano e a linha do tempo.

**Decidido com a pessoa:** lista "Reuniões" na tela Hoje do Ponto; no Planner, tela Agenda com o relógio do dia ao lado da
semana com horários (versão A), no computador e no celular.

**Caminhos avaliados para trazer as reuniões**

- Link ICS publicado pelo Outlook (escolhido): só leitura, atualiza sozinho e não pede cadastro na Microsoft. Depende de a empresa permitir publicar o calendário.
- Microsoft Graph com login: mais completo, mas pede registro de aplicativo e aprovação da empresa.
- Digitar ou importar arquivo: funciona sempre, mas desatualiza no mesmo dia.

**Regras**

- Reuniões ficam em `planner_meetings`, separadas das datas; não entram na exportação, nas metas do Ponto nem no que os agentes de IA leem.
- O link fica em `planner_calendars` e nunca volta pela API, só o endereço do site. Aceita só `https`, fora da rede interna, em cada redirecionamento.
- Guarda título, lugar, início e fim, de 62 dias atrás a 183 à frente. Convidados e descrição são descartados.
- Lê a cada `CALENDAR_SYNC_MINUTES` (15). Se falhar, as reuniões anteriores continuam e a tela avisa de quando são.
- Remover a pessoa ou desligar a agenda apaga o link e as reuniões.

**Fora daqui:** criar ou responder reunião pelo Orbita, mais de um calendário por pessoa, lembretes.
