# Agente — Disparador

> Última revisão: 2026-12-02 (aba Histórico: cada envio e as pessoas ficam no banco, com "Consultar andamento" no CRM; "Escolher planilha" não espera a configuração do CRM, e a configuração não entra na fila de ritmo; conferência com uma chamada por telefone e janela de 350/min; filtros "Vão ganhar deal" / "Já têm deal" e Criar só com os marcados visíveis; sem disparo de template: a automação do CRM em Ativações manda a mensagem; até 1000 telefones, em lotes, com ritmo de chamadas ao CRM; quem já tem deal não perdido não é criado nem movido; deal sempre em Candidaturas › Ativações, utm_source "disparador" e etiqueta escolhida no deal); 2026-11-30 (confirmações em modal da página, sem window.confirm); 2026-11-13 (commit "Disparador pelo CRM: conferir telefones, criar deals e disparar template.")

## Para que serve

Grupo "Disparador" do menu, com duas opções:

- **Pelo CRM** (`/disparador/crm`): tela para colar telefones ou importar uma planilha, conferir no CRM Bwipo quem já existe (contato e negócios abertos), criar os negócios **sempre** no funil "Candidaturas", etapa "Ativações" (contato com utm_source "disparador", etiqueta opcional no deal e os campos personalizados vindos das colunas da planilha). Cada clique em Criar vira um **envio** registrado no banco do sistema (aba **Histórico**): quem enviou, quando, etiqueta, planilha, as pessoas com o resultado e, com "Consultar andamento", a etapa atual do deal, se a pessoa respondeu no WhatsApp (e o quê), o atendente e a última mensagem. Não há disparo de template aqui: o CRM tem uma automação de "negócio criado" na etapa Ativações que já manda a mensagem.
- **Infojobs**: link externo para o disparador Infojobs (abre em nova aba). Não é página deste sistema.

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/disparador/crm` | `DisparadorCrmPage` | `frontend/src/pages/DisparadorCrmPage.tsx` | Cabeçalho padrão com o botão "Abrir disparador Infojobs". Bloco 1 "Telefones" com as abas Colar / Importar planilha; bloco 2 "Quem vai ganhar deal" (filtros Vão ganhar deal / Já têm deal / Inválidos / Todos, tabela com seleção, situação, deals e a coluna Ação com o resultado); lateral "Criar e ativar" (destino fixo Candidaturas › Ativações só para leitura, etiqueta do deal com sugestões das etiquetas do CRM). |
| `/disparador/crm?aba=historico` | `DisparadorHistorico` | `frontend/src/components/disparador-historico.tsx` | Lista de envios (data, quem, etiqueta/planilha, criados, já tinham, erros, responderam/consultados, último andamento). Com `&lote=<id>`: resumo do envio, "Consultar andamento" (em partes de 40, com progresso), "Baixar CSV", filtros Todos / Responderam / Sem resposta / Não consultados / Já tinham deal / Erros e a tabela das pessoas (resultado, etapa atual com link do Bwipo, resposta, atendente, última mensagem). |
| (menu) Infojobs | link `<a target="_blank">` | `frontend/src/components/shell.tsx` | `DISPARADOR_URL` |

Importar planilha: aceita `.xlsx` e `.csv` (o `.xls` antigo é recusado com orientação). Depois do envio aparece uma tabela com cada coluna, um exemplo e um seletor: Ignorar, Telefone, Nome do contato ou um campo personalizado de negócio do CRM. A tela sugere o uso pelo nome da coluna (telefone/celular/whats, nome, nome ou rótulo do campo).

## Arquivos

Frontend
- `frontend/src/pages/DisparadorCrmPage.tsx` — a tela e a aba Novo envio (exporta também `DISPARADOR_INFOJOBS_URL`). Abas pela URL: `?aba=historico&lote=<id>`.
- `frontend/src/components/disparador-historico.tsx` — aba Histórico (só esta página usa).
- `frontend/src/components/shell.tsx` — `disparadorLinks` (grupo "Disparador": "Pelo CRM" e "Infojobs", este com `externo: true`), `CAMINHOS` (`/disparador/crm` → `disparador-crm`) e título da rota.
- `frontend/src/App.tsx` — rota `/disparador/crm`.

Backend
- `backend/src/routes/index.ts` — rotas `/api/v1/disparo-crm/*`.
- `backend/src/services/disparador.service.ts` — `DisparadorService` (`configuracao`, `verificar`, `criar`), `comRitmo` e `separarTelefones`.
- `backend/src/services/disparador-registro.service.ts` — `DisparadorRegistroService` (`criarLote`, `salvar`, `listarLotes`, `lote`, `jaEnviados`, `andamento`) e `linkDeal`.
- `prisma/migrations/20261202120000_disparador_registro/migration.sql` — tabelas `disparador_lote` e `disparador_pessoa`.
- `backend/src/lib/planilha.ts` — leitura de `.xlsx` (via jszip, sem biblioteca nova) e `.csv` (`;` ou `,`).
- `backend/src/origem/crm-dna.ts` — `crmRequest` (cliente HTTP do CRM) e `backend/src/origem/phone.ts` — `normalizePhone`.
- `backend/src/lib/paginas.ts` — página `disparador-crm` e regra `/api/v1/disparo-crm`.
- `backend/test/disparador.test.ts`, `backend/test/disparador-registro.test.ts` (banco embutido), `backend/test/paginas.test.ts`.

## API usada

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/v1/disparo-crm/config` | Funis com fases (CRM `GET /api/pipelines`), `destino` (ids de Candidaturas › Ativações, achados pelo nome, ou `null`), `tags` (`GET /api/tags`), campos personalizados de negócio (`GET /api/custom-fields?entity=deal`). |
| POST | `/api/v1/disparo-crm/verificar` | `{ telefones: string }` (texto colado). Devolve também `jaEnviado` (último envio do disparador em que o telefone ganhou deal). Lê os funis uma vez (fases de perda) e, para cada telefone, só `GET /api/deals?contactPhone=&perPage=20` (o contato vem no deal). Devolve normalizado, válido, contato, deals e `temDealAtivo` (algum deal aberto ou ganho, a mesma regra do criar). Contato sem nenhum deal aparece como sem deal. Até 300 por chamada; a tela manda lotes de 200. |
| POST | `/api/v1/disparo-crm/planilha` | `{ arquivo: { nome, base64 } }` → `{ colunas, linhas }`. Limite 8 MB e 5000 linhas. Não grava nada. |
| POST | `/api/v1/disparo-crm/criar` | `{ loteId, tag?, itens: [{ telefone, nome?, campos? }] }` (até 300 por chamada; a tela manda lotes de 100 e mostra o resultado de cada lote). Não recebe fase: o destino é sempre Candidaturas › Ativações. Para cada telefone lê os deals do contato em todos os funis (`GET /api/deals?contactPhone=&perPage=50`). Se houver algum deal que não esteja perdido (status `LOST` ou fase de perda), aberto ou ganho, em qualquer funil: nada é criado, movido ou etiquetado ("ja_estava"). Sem deal, ou só com perdidos: `POST /api/leads` (contato + negócio de uma vez, com `contact.adUtmSource: "disparador"`, "criado"); se o CRM não devolver o utm gravado, `PUT /api/contacts/:id { adUtmSource }`. Com `tag`: acha a etiqueta pelo nome (sem acento/maiúsculas) ou cria (`POST /api/tags`) e aplica só no deal criado (`POST /api/deals/:id/tags { tagId }`). Falha de utm ou etiqueta vira aviso na coluna Ação, não erro. Erro de um item não para os outros. Depois grava o resultado de cada pessoa no envio `loteId` (`disparador_pessoa`). |
| POST | `/api/v1/disparo-crm/lotes` | `{ etiqueta?, arquivo? }` → `{ id }`. A tela cria um envio a cada clique em Criar, antes da primeira parte. |
| GET | `/api/v1/disparo-crm/lotes` | Até 100 envios, do mais novo, com as contagens (criados, já tinham, erros, responderam, consultados). |
| GET | `/api/v1/disparo-crm/lotes/:id` | Envio + pessoas (com o andamento gravado e o link do deal no Bwipo, `CRM_DNA_APP_URL`). |
| POST | `/api/v1/disparo-crm/lotes/:id/andamento` | `{ ids }` (até 50). Só para pessoas com resultado "criado": `GET /api/deals/:id` (etapa, funil, status; 404 vira `APAGADO`), `GET /api/conversations?search=<telefone>` (atendente, última mensagem, `lastInboundAt`) e, se houve mensagem recebida depois da criação, `GET /api/conversations/:id/messages?perPage=50` para pegar a primeira resposta (ex.: botão "Tenho interesse"). Grava e devolve as pessoas atualizadas. Falha numa pessoa fica em `andamento_erro` sem apagar o andamento anterior. |

## Dados

Os deals vão para o CRM Bwipo. No banco do sistema ficam só os registros dos envios:
- `dna_work.disparador_lote`: id, criado_em, id_usuario (nulo para o admin do ambiente, que entra com `sub` "bootstrap-admin"), criado_por (e-mail), etiqueta, arquivo, funil, fase, andamento_em.
- `dna_work.disparador_pessoa`: id_lote, telefone (normalizado, 55 + DDD + número), nome, status (`criado` / `ja_estava` / `erro`), motivo, contato_id, deal_id, criado_em e o andamento (deal_numero, funil_numero, funil_atual, etapa_atual, status_deal, respondeu, resposta, respondeu_em, ultima_mensagem_em, atendente, andamento_em, andamento_erro). Único por (id_lote, telefone).

Variáveis de ambiente (só os nomes):
- `CRM_DNA_API_URL`/`CRM_DNA_API_TOKEN` ou `CRM_BASE_URL`/`CRM_API_KEY` — acesso ao CRM (as mesmas já usadas pelo sistema).
- `CRM_DNA_APP_URL` — base do link do deal no Histórico (padrão https://dnawork.bwipo.com).

## Regras e comportamentos importantes

- Permissão: página `disparador-crm` ("Disparador pelo CRM", grupo Geral). Não é dada automaticamente; o administrador marca em Configurações. O item "Infojobs" continua na página `disparador`.
- Até **1000 telefones** por vez na tela (`LIMITE_TOTAL`). A tela divide em lotes (200 para conferir, 100 para criar) e mostra o progresso no botão. Números repetidos (mesmos dígitos, com ou sem 55) viram uma linha só antes de conferir.
- Passo 2: filtros "Vão ganhar deal" (padrão: sem deal ou só perdidos), "Já têm deal" (aberto ou ganho em qualquer funil; não podem ser marcados), "Inválidos" e "Todos". Depois de conferir, já vêm marcados só os que vão ganhar deal. O botão Criar conta e envia só os marcados que aparecem no filtro atual.
- Telefones são normalizados para 55 + DDD + número; duplicados (mesmo número normalizado) viram um só; inválidos aparecem no filtro "Inválidos" e não podem ser selecionados.
- O contato novo entra com `lifecycleStage: LEAD`, origem `DNA Work - disparador (<e-mail do usuário>)` e título do negócio "Negócio <nome>". O `POST /api/leads` é idempotente por telefone no CRM.
- O deal é criado **somente** em Candidaturas › Ativações (`DESTINO` em `disparador.service.ts`, achado pelo nome sem acento/maiúsculas). Se o funil ou a etapa forem renomeados no CRM, a tela avisa e o botão de criar fica desligado.
- O utm_source fica no contato (`adUtmSource`, valor `UTM_SOURCE = "disparador"`): o deal do Bwipo não tem campo de utm. Só é gravado no contato do deal criado.
- Quem já tem deal não perdido (aberto ou ganho, em qualquer funil) nunca é mexido: a tela não tem mais a opção de mover.

## Cuidados ao mudar

- A configuração (funis, campos, etiquetas) usa `leitura` (direto, sem a janela de ritmo). Se passar pela fila, logo depois de uma conferência grande ela espera até 60s e a tela fica travada. O botão "Escolher planilha" não depende dela: as sugestões de coluna são preenchidas quando os campos chegam.
- "Respondeu" = a conversa do telefone tem `lastInboundAt` depois da criação da pessoa no envio (com 1 min de folga). Mensagem recebida antes do envio não conta. A primeira resposta exclui notas privadas. O andamento não é automático: só atualiza ao clicar em "Consultar andamento" (2 a 3 chamadas ao CRM por pessoa, dentro da janela de 350/min).
- O andamento é só das pessoas com resultado "criado" (o deal é nosso). Quem "já tinha deal" fica registrado, mas não é consultado.
- Deploy: `.github/workflows/deploy.yml` roda um por vez e pula commit que já não é o topo da `main`. Em 2026-12-02 o Actions atrasou, um build antigo foi publicado depois do novo e a tela voltou a mostrar o disparo de template.
- Não recrie disparo de template nesta tela: a mensagem sai pela automação de "negócio criado" do CRM na etapa Ativações. Disparar daqui mandaria em dobro.
- O prefixo da API é `/api/v1/disparo-crm` (não `/api/v1/disparador`): o teste de páginas garante que `/api/v1/disparador` não pertence a nenhuma página.
- O usuário dono do token precisa ter permissão no CRM para criar etiquetas.
- O Bwipo não informa o limite de chamadas (sem cabeçalho de rate limit). O cliente padrão do serviço é `comRitmo(crmRequest)`: janela deslizante de 350 chamadas por 60s, somando todas as requisições do processo (dentro do limite não espera), e nova tentativa no 429 (5s, 10s, 20s, 40s). Conferir usa ~1 chamada por telefone (~350 sem fila); criar usa 2 a 4 por telefone. A origem de entradas (`crm-entradas.ts`) tem o próprio controle de 240/min no mesmo token.
- `GET /api/tags` do Bwipo devolve todas as etiquetas numa lista só (sem paginação).

## Como testar

- `cd backend && npm test` (arquivo `test/disparador.test.ts`: telefones colados, CSV e xlsx, verificar, criar em Candidaturas › Ativações com utm e etiqueta existente/nova, sem mexer em quem tem deal aberto/ganho e criando para quem só tem perdidos, recusa sem o destino, verificar com uma chamada por telefone e `temDealAtivo`, janela de ritmo e nova tentativa no 429).
- `backend/test/disparador-registro.test.ts` usa Postgres embutido, que não roda como root. Com `DISPARADOR_TEST_DATABASE_URL` apontando para um banco descartável (o teste apaga e recria o schema `dna_work`), usa esse Postgres: `DISPARADOR_TEST_DATABASE_URL=postgres://... npx tsx --test test/disparador-registro.test.ts`.
- Histórico: depois de um Criar, clicar em "Ver este envio no Histórico", depois em "Consultar andamento", e conferir etapa e resposta com o Bwipo.
- Na tela, conferir que o passo 3 mostra "Candidaturas › Ativações"; criar um deal com um número seu e uma etiqueta; no Bwipo, ver o deal em Ativações com a etiqueta e o contato com utm_source "disparador".
- Na tela, com um usuário com a página liberada: colar dois telefones (um existente, um novo), "Conferir no CRM", conferir os selos; importar um `.xlsx` com colunas Telefone/Nome/um campo, conferir as sugestões do mapeamento.
- Criar grava no CRM de produção e a automação de Ativações manda a mensagem de verdade: teste com um número seu.
