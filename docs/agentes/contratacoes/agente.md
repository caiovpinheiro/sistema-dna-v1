# Agente — Contratações

> Última revisão: 2026-12-09 ("Editar datas" no card Datas: início, previsão de fim e, na encerrada, encerramento; `PATCH /contratacoes/:id/datas` substitui `/data-inicio`; refaz a rescisão não assinada); 2026-12-09 (rescisão: parte "Responsável legal" e escola tiradas do TCE quando faltam no cadastro; "Quem assina" deixa incluir quem falta); 2026-12-08 (rescisão: e-mail com o link de assinatura para cada parte ao enviar, pelos modelos "Assinatura Digital …" do TCE, e botão "Reenviar e-mails de assinatura"); 2026-12-08 (rescisão sem a DNA Work: o "Agente" saiu de quem assina, da ZapSign e da caixa de assinatura do PDF, como no TCE); 2026-12-07 (contratações também nascem do gerador de TCE, pelo mesmo `create`, quando o estagiário não tem contratação ativa na empresa; ver agente de Termos); 2026-12-07 ("Editar data de início" no card Datas da ficha: `PATCH /contratacoes/:id/data-inicio`); 2026-12-02 (situação "Desfeita", status 3: contratação desfeita pelo TCE sem rescisão; filtro de Situação ganhou "Desfeita"); 2026-12-01 (Editar rescisão: bloco "Quem assina" para trocar nome e e-mail das partes só nesta rescisão)

## Para que serve

Registra o vínculo (contratação) de um candidato numa vaga aberta com posição livre, consulta os vínculos e encerra (demite) quem está ativo. Na aba Rescisão o usuário preenche motivo, data, avaliação e resumo, gera o documento de rescisão (PDF) e pode mandá-lo para assinatura digital na ZapSign. Contratações de estágio têm atalho para o gerador de TCE (seção Termos). O gerador de TCE também lança contratação: gerado pelo candidato sem contratação ativa na empresa, ele chama o mesmo `ContratacaoService.create` na vaga escolhida (início e fim do estágio).

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
| --- | --- | --- | --- |
| `/contratacoes` (menu "Consultar") | `ContratacoesPage` | `frontend/src/pages/ContratacoesPage.tsx` | Título "Contratações" com o botão "Nova contratação". Filtros com rótulo (Buscar, Regime, Situação, Início a partir de, Início até) gravados na URL (`q`, `regime`, `status`, `inicio_de`, `inicio_ate`); a busca aplica ao sair do campo ou com Enter. Contador + "Limpar filtros". Tabela `data-table` (lg+): candidato (link, CPF e nº embaixo), empresa (fantasia e razão), vaga (modalidade embaixo só se diferente do regime), regime em selo, início, fim (encerramento ou previsão), situação em selo e "Abrir". Em tela estreita vira lista em blocos. Paginação fixa de 20. |
| `/contratacoes/nova` | `NovaContratacaoPage` | `frontend/src/pages/NovaContratacaoPage.tsx` | Blocos numerados (1 Empresa, 2 Vaga disponível, 3 Candidato com "Criar candidato") e painel lateral "Registrar a contratação" com o resumo do que foi escolhido, a data de início e o botão "Registrar contratação". Tela de sucesso com links para candidato, vaga e empresa e "Abrir contratação". Aceita `?empresa=&vaga=&candidato=&processo=` (vem de `ProcessoDetailPage` e `VagaDetailPage`). |
| `/contratacoes/:id` | `ContratacaoDetailPage` | `frontend/src/pages/ContratacaoDetailPage.tsx` | Cabeçalho com nome, selos de situação e regime e o botão "Gerar TCE" (só regime estágio). Cards "Vínculo" (candidato, empresa e vaga como links) e "Datas" (botão "Editar datas" se ativa ou encerrada: campos Início, Previsão de fim e, só na encerrada, Encerramento, "Salvar"/"Cancelar" e, depois de salvar, o aviso do que fazer com a rescisão e o TCE), tabela "Documentos gerados" card "Trocar vaga" (só se ativa: busca a empresa, lista as vagas abertas com posição livre e do mesmo regime, "Confirmar troca") e card "Encerrar vínculo" (só se ativa) com o botão "Fazer a rescisão", que leva a `/contratacoes/rescisao/:id`: o encerramento passa sempre pela rescisão (data, motivo, avaliação e prévia), que gera o documento. A ficha não encerra mais só com a data. |
| `/contratacoes/rescisao` (menu "Rescisão") | `RescisaoPage` | `frontend/src/pages/RescisaoPage.tsx` | Vínculos ativos **e** quem já teve a rescisão gerada (`status=1&rescisao=1` fixos na query; a sugestão da busca usa o mesmo filtro). Filtros com rótulo (Buscar, Regime), contador, tabela `data-table` (lista em blocos em tela estreita). Coluna Situação: "Ativo" ou "Rescisão gerada · data" com a assinatura embaixo ("Não enviada para assinatura", "Aguardando assinatura", "Assinada", "Recusada"). O botão é "Abrir" (ativo) ou "Ver rescisão" (já gerada), os dois para `/contratacoes/rescisao/:id`, que no vínculo encerrado mostra o painel de assinatura (enviar, copiar link). |
| `/contratacoes/rescisao/:id` | `RescisaoDetailPage` | `frontend/src/pages/RescisaoDetailPage.tsx` | Cabeçalho com nome, selos e "Abrir contratação"; card "Dados do contratado"; formulário "Demitir" (motivo, data, avaliação em chips `FiltroChips`, resumo das atividades, motivo interno), botões "Gerar rescisão e demitir" e "Ver prévia" (só na tela); se faltar contrato da entrada assinado, antes abre o aviso "Contrato faltante" (nome do contrato, "Ver contrato", "Seguir com rescisão", "Cancelar"); depois modal perguntando se envia para assinatura digital ("Sim, enviar" / "Não, agora não"). Vínculo encerrado com rescisão: card "Demissão" com o botão **"Editar rescisão"** (some depois de assinada, com o aviso "já foi assinada e não pode mais ser editada"), que abre o mesmo formulário preenchido com a rescisão salva (`GET …/rescisao`), mais o bloco **"Quem assina"** (nome e e-mail de Candidato, Responsável da empresa, Diretor da instituição e Agente, já preenchidos), botões "Salvar alterações" e "Cancelar" e, se ela já tinha sido enviada (Aguardando), o aviso de que o link antigo deixa de valer. |
Permissão de menu/página: id `contratacoes` (`frontend/src/components/shell.tsx:24-27`, `:79-80`).

## Arquivos

Frontend
- `frontend/src/pages/ContratacoesPage.tsx`, `NovaContratacaoPage.tsx`, `ContratacaoDetailPage.tsx`, `RescisaoPage.tsx`, `RescisaoDetailPage.tsx`
- `frontend/src/components/documentos-contratacao.tsx` — tabela "Documentos gerados" (`data-table`, assinatura em selo) + painel de assinatura ZapSign (tabela de partes, "Copiar link", "Enviar para assinatura", "Reenviar e-mails de assinatura" (enviado e não assinado), "Imprimir original", "Ver assinaturas na ZapSign"; usado na ficha e na rescisão)
- `frontend/src/components/pagina.tsx` (`CabecalhoPagina`, `CampoFiltro`, `ResumoResultados`, `FiltroChips`, `Alerta`)
- `frontend/src/components/paginacao.tsx`, `frontend/src/components/ui.tsx`
- `frontend/src/lib/api.ts` (`api`, `ApiError`, `idempotencyKey`), `frontend/src/lib/format.ts` (`regimeLabel`, `situacaoLabel`, `dateBr`, `money`, `textoPlano`)

Backend
- Rotas: `backend/src/routes/index.ts:275-307` (contratações), `:881-886` (webhook ZapSign)
- Schemas: `backend/src/schemas/contratacao.ts`
- Service: `backend/src/services/contratacao.service.ts`; `backend/src/services/presenters.ts` (`presentContratacao`, calcula `regime` e `situacao`); `backend/src/services/processo.service.ts` (`vincularContratacao`)
- Repositories: `backend/src/repositories/contratacao.repository.ts`, `vaga.repository.ts`, `candidato.repository.ts`, `processo.repository.ts`
- Libs: `backend/src/lib/contrato-faltante.ts` (regra do contrato faltante), `backend/src/lib/rescisao-pdf.ts` (PDF com pdf-lib), `backend/src/lib/zapsign.ts`, `backend/src/lib/vaga-status.ts`, `backend/src/lib/normalize.ts` (`classifyRegime`), `backend/src/lib/dates.ts`
- Checagem de schema: `backend/src/db/capabilities.ts`
- Permissão por API: `backend/src/lib/paginas.ts`, hook em `backend/src/app.ts:151-167`

## API usada

| Método | Caminho | O que faz | Onde está no backend |
| --- | --- | --- | --- |
| GET | `/api/v1/contratacoes` | Lista com filtros `q`, `regime`, `status`, `rescisao`, `inicio_de`, `inicio_ate`, `id_empresa`, `id_vaga`, `id_candidato`, paginação. `rescisao=1` (aba Rescisão): traz o `status` pedido **ou** quem tem linha em `rescisao_documento`, e cada item ganha `rescisao: { assinatura, data } \| null` | `routes/index.ts:279` → `ContratacaoService.list` → `ContratacaoRepository.list` |
| GET | `/api/v1/contratacoes/:id` | Detalhe | `routes/index.ts:283` → `ContratacaoService.get` |
| POST | `/api/v1/contratacoes` | Cria vínculo. Exige cabeçalho `Idempotency-Key` (8–120 chars) | `routes/index.ts:275` → `ContratacaoService.create` |
| POST | `/api/v1/contratacoes/:id/trocar-vaga` | Corpo `{ id_vaga }`. Move a contratação ativa para outra vaga (ver "Troca de vaga") | `routes/index.ts` → `ContratacaoService.trocarVaga` |
| PATCH | `/api/v1/contratacoes/:id/datas` | Corpo `{ data_inicio, data_fim?, data_encerramento? }` (ISO; `data_fim` omitida mantém, `null` apaga; `data_encerramento` só na encerrada). Devolve a contratação mais `antes {inicio, fim, encerramento}`, `mudou`, `rescisao {refeita, reenviar}` e `termos[]` (`{id, nome, status}`, só se início ou fim mudaram) | `routes/index.ts` → `ContratacaoService.editarDatas` |
| POST | `/api/v1/contratacoes/:id/encerrar` | Encerra; se vier `motivo`, grava o documento de rescisão | `routes/index.ts:289` → `ContratacaoService.encerrar` |
| GET | `/api/v1/contratacoes/:id/documentos` | Rescisão gerada + contratos do sistema antigo | `routes/index.ts:286` → `ContratacaoService.documentos` |
| GET | `/api/v1/contratacoes/:id/contratos-faltantes` | Contratos da entrada que não voltaram assinados (aviso da rescisão) | `routes/index.ts` → `ContratacaoService.contratosFaltantes` → `lib/contrato-faltante.ts` |
| GET | `/api/v1/contratacoes/:id/rescisao` | Dados da rescisão gravada para editar (`motivo`, `motivo_interno`, `avaliacao`, `resumo`, `data_demissao` ISO, `assinatura`, `editavel`, `assinantes[]` = `{papel, nome, email}` já com a troca aplicada); 404 `RESCISAO_NAO_ENCONTRADA` | `routes/index.ts` → `ContratacaoService.rescisao` |
| PATCH | `/api/v1/contratacoes/:id/rescisao` | Edita a rescisão (`rescisaoEditarSchema`: `data_encerramento` e `motivo` obrigatórios; `avaliacao`, `resumo`, `motivo_interno` e `assinantes[]` opcional: `papel` Candidato/Empresa/Instituição de Ensino Diretor/Agente, `nome` obrigatório, `email` vazio ou válido, 422 se inválido) | `routes/index.ts` → `ContratacaoService.editarRescisao` |
| GET | `/api/v1/contratacoes/:id/rescisao.pdf` | PDF da rescisão (inline) | `routes/index.ts:296` → `pdfRescisao` |
| GET | `/api/v1/contratacoes/:id/assinatura` | Consulta a ZapSign (se já enviado) e devolve status e signatários | `routes/index.ts:302` → `acompanharAssinatura` |
| POST | `/api/v1/contratacoes/:id/assinatura` | Cria o documento na ZapSign (ou só consulta, se já tem token) e manda o e-mail com o link a cada parte; a resposta traz `email_enviado` | `routes/index.ts` → `solicitarAssinatura` |
| POST | `/api/v1/contratacoes/:id/assinatura/emails` | Reenvia o e-mail com o link a cada parte que ainda não assinou (`{ enviados: string[] }`); 409 `RESCISAO_NAO_ENVIADA` sem documento na ZapSign, 422 `EMAIL_AUSENTE` sem parte pendente com e-mail e link | `routes/index.ts` → `enviarEmailsAssinatura` |
| POST | `/api/v1/zapsign/webhook` | Público (sem login). Atualiza termo e rescisão pelo `token` | `routes/index.ts:881` → `TermoService.receberWebhook` + `ContratacaoService.receberAssinatura` |
| GET | `/api/v1/empresas?pageSize=8&q=` | Busca de empresa (Nova contratação) | ver agente de Empresas |
| GET | `/api/v1/empresas/:id/vagas?pageSize=100&situacao=aberta` | Vagas da empresa | ver agente de Empresas/Vagas |
| GET / POST | `/api/v1/candidatos?pageSize=8&nome=` / `/api/v1/candidatos` | Busca / cria candidato rápido (nome, cpf, email) | ver agente de Candidatos |
| GET | `/api/v1/candidatos/:id`, `/api/v1/vagas/:id` | Rescisão: dados do candidato e texto das atribuições da vaga | ver agentes de Candidatos/Vagas |

Respostas seguem o envelope `{ success, data, meta }`.

## Dados

Banco: Postgres, schema `dna_work` (cópia do Lightsail). Nenhuma escrita no MySQL do Lightsail neste fluxo (não encontrado).

- `dna_work.conratacaovaga` (nome com erro de digitação, é o real) — lida e gravada. Campos: `id_contratacao` (sequence `conratacaovaga_id_contratacao_seq`), `id_vaga`, `id_candidato`, `id_empresa`, `data_contratacao`, `datainicio`, `datafim`, `data_demicao`, `status` (1 ativa / 2 encerrada / 3 desfeita por padrão), `contador`, `comparador`. Datas no formato legado `AAAA/MM/DD` (convertidas em `lib/dates.ts`).
- `dna_work.colaborador` — insere um registro por contratação (`id_colaborador` UUID, `id_contratacao`, cargo, salário, carga etc.); no encerramento muda `status_colaborador`.
- `dna_work.candidato` — `colaborador` (1/0), `id_empresa`, `ultimaalteracao` atualizados na contratação e no encerramento.
- `dna_work.vaga` — lida e travada (`FOR UPDATE`); `quantidade_posicoes` vira 1 se estiver nula; `status` vira `VAGA_STATUS_OCUPADA` quando a última posição é preenchida.
- `dna_work.processo_seletivo` — etapa vira `contratado` e recebe `id_contratacao` (com movimento registrado).
- `dna_work.api_idempotencia` — `chave`, `request_hash`, `status_code`, `response` da criação.
- `dna_work.rescisao_documento` — uma linha por contratação (`id_contratacao` UNIQUE): `nome`, `motivo`, `motivo_interno`, `avaliacao`, `resumo`, `data_demissao`, `cargo`, `empresa`, `texto`, `assinatura`, `zapsign_token`, `sign_url`, `signatarios` (JSON em texto), `preview_url`, `enviado_em`, `assinantes` (JSON `[{papel, nome, email}]` com a troca de quem assina feita na tela; não é apagado ao editar). Tabela/colunas criadas em tempo de execução por `garantirRescisao` (`contratacao.repository.ts:134-157`) e também pela migration `prisma/migrations/20261028150000_rescisao_documento`.
- Somente leitura: `dna_work.empresa`, `dna_work.modalidade_vaga`, `dna_work.instituicao` (diretor/e-mail da escola), `dna_work.contratos_gerados`, `assinatura_digital`, `texto_contrato`, `usuario` (documentos históricos).

Serviço externo: **ZapSign** (`lib/zapsign.ts`), variáveis `ZAPSIGN_API_URL`, `ZAPSIGN_API_TOKEN`, `ZAPSIGN_USER_TOKEN`, `ZAPSIGN_AGENTE_ID` (vira `folder_path`). Outras variáveis: `CONTRATACAO_STATUS_ATIVO`, `CONTRATACAO_STATUS_ENCERRADO`, `CONTRATACAO_STATUS_DESFEITO`, `COLABORADOR_STATUS_ATIVO`, `COLABORADOR_STATUS_INATIVO`, `VAGA_STATUS_OCUPADA`, `ALLOW_MULTIPLE_ACTIVE_LINKS` (`backend/src/config.ts:23-37`).

## Regras e comportamentos importantes

- **CNPJ nos documentos da contratação**: empresa sem CNPJ sai com o CNPJ da empresa que paga por ela (`cnpjParaDocumento` em `contratacao.service.ts`).
- **Voltar das fichas** (`VoltarLink`, `frontend/src/components/voltar.tsx`, regras em `frontend/src/lib/voltar.ts`): o link "←" do topo leva para a página de onde a pessoa veio (ex.: da ficha da empresa para a vaga, volta para a empresa; da consulta filtrada, volta com os filtros). O Shell guarda o caminho da aba no `sessionStorage` (`dnawork-caminho`) como pilha; formulários (`/novo`, `/nova`, `/editar`, `/gerar`) e a própria ficha não são destino. Aberta direto, sem histórico, o link vai para a lista padrão da seção. Teste: `frontend/test/voltar.test.ts`.
- **Editar rescisão** (como o "Editar" do TCE): `editarRescisao` trava a contratação, exige rescisão gravada (404) e recusa a assinada (409 `RESCISAO_ASSINADA`) e data antes do início do vínculo (422 `DATA_ANTES_DO_INICIO`). Refaz o texto pelo mesmo `gravarRescisao` do demitir, grava a nova data em `conratacaovaga.data_demicao` (o `datafim` só acompanha quando era igual à data antiga, `corrigirDataDemissao`) e zera a assinatura (`zerarAssinaturaRescisao`: `assinatura` 'Não assina digitalmente', `zapsign_token`, `sign_url`, `signatarios`, `preview_url`, `enviado_em` nulos). O PDF é montado na hora a partir da linha, então sai com os dados novos. O documento antigo na ZapSign **não é cancelado lá**; como o token foi apagado, uma assinatura atrasada nele não muda nada aqui. É preciso enviar para assinatura de novo.
- **Partes da rescisão** (`partesLocais`, ordem `PAPEIS`): Candidato, **Responsável legal**, Empresa e Instituição de Ensino Diretor. O responsável legal vem do TCE desta contratação (o mais novo não cancelado: `nome_responsavel`/`email_responsavel` do `public.tces.payload`) ou, sem ele, de `candidato_documentos` tipo `responsavel`; sem nenhum, não entra. A escola vem de `dna_work.instituicao` pelo cadastro do candidato; se não houver (ou estiver sem e-mail), vale a escola do TCE (`nome_escola`, `escola_representante`, `escola_email`) — antes, candidato sem escola no cadastro saía só com Candidato e Empresa. O responsável legal recebe o modelo de e-mail "Assinatura Digital Responsável Candidato" e sai no PDF (partes e linha de assinatura). Teste do PDF: `backend/test/rescisao-pdf-partes.test.ts`.
- **Incluir quem falta**: no "Editar rescisão", "Quem assina" mostra também, vazias, as partes que a rescisão não tem (Responsável legal, Instituição); preencher inclui na rescisão, deixar vazio não inclui. Rescisão já enviada: salvar zera a assinatura; é preciso enviar de novo para a ZapSign com a lista nova (o documento antigo não é cancelado lá).
- **Quem assina, só nesta rescisão** (2026-12-01): no "Editar rescisão" dá para trocar nome e e-mail de cada parte (ex.: gerente que saiu da empresa). Grava em `rescisao_documento.assinantes` (`salvarAssinantesRescisao`) e não mexe em `empresa`, `instituicao` nem `candidato`. `partesLocais` aplica a troca por papel (só os papéis de `PAPEIS`; um "Agente" gravado por rescisão antiga é ignorado) sobre o cadastro (`aplicarAssinantes`), então vale para a lista da ZapSign e para o quadro de assinatura; o PDF (`dadosPdf`) usa o nome trocado em Candidato, "Responsável da empresa", "Diretor da instituição" e nas caixas de assinatura. Salvar segue a regra do editar: zera o envio e é preciso enviar para assinatura de novo. PATCH sem `assinantes` mantém a troca já gravada.
- **Aba Rescisão não perde quem foi demitido:** antes ela listava só ativos, e quem tinha a rescisão gerada sumia (o vínculo vira encerrado), o que fazia a equipe procurar o link em "Documentos pendentes" — que só lê documentos do sistema antigo e nunca mostra link. Agora `rescisao=1` junta `LEFT JOIN dna_work.rescisao_documento rd` e filtra `(cv.status = <ativo> OR rd.id_contratacao IS NOT NULL)`; a listagem chama `garantirRescisao` antes. Encerrado sem rescisão (pela ficha, sem motivo) continua fora.
- **Pesquisa inteligente** (Contratações e Rescisão, campo Buscar, `q`): cada palavra em candidato, empresa (razão ou fantasia) ou cargo; número acha pedaço do CPF. No servidor, cada palavra digitada precisa aparecer, em qualquer ordem e sem diferenciar acento e maiúscula; uma palavra só de números (ou um documento com pontuação) vale contra os dígitos do documento (`condicaoPorPalavras`/`palavrasDaBusca` em `backend/src/lib/busca-texto.ts`, sem a extensão unaccent). Na tela, o campo é o `BuscaInteligente` (`frontend/src/components/busca-inteligente.tsx`): a partir de 2 letras mostra até 6 sugestões do próprio sistema (`frontend/src/lib/sugestoes.ts`), navegáveis com ↑/↓ e Enter; Enter sem sugestão marcada (ou "Pesquisar … na lista") faz a busca normal. O histórico do navegador fica desligado (`autoComplete="off"` no campo e no formulário). A sugestão abre a ficha (`/contratacoes/:id`; na Rescisão, `/contratacoes/rescisao/:id`, só vínculos ativos). A busca continua acontecendo também ao sair do campo (`aoSair`).
- **Cadastro rápido de candidato na Nova contratação:** e-mail opcional e a caixa "Candidato da própria empresa (…), não da DNA Work", que grava o candidato com a empresa do passo 1 (`id_empresa`). Erro de validação mostra a mensagem do campo.
Criação (`contratacao.service.ts:93-207`, tudo numa transação):
- Idempotência: mesma chave + mesmo corpo devolve a resposta gravada; mesma chave com corpo diferente → 409 `IDEMPOTENCIA_DIVERGENTE`. O frontend gera uma chave nova a cada clique (`crypto.randomUUID()`).
- Advisory lock por candidato e `FOR UPDATE` na vaga (evita estourar posições em concorrência).
- Vaga precisa existir e ter empresa (404), `id_empresa` informado tem de ser o dono (409 `EMPRESA_DIVERGENTE`), status precisa ser "aberta" pelo mapa de `lib/vaga-status.ts` (códigos 0, 3, 4, 5, 9) senão 409 `VAGA_ENCERRADA`.
- Regime vem de `modalidade_vaga.descricao` via `classifyRegime`: só "estágio" ou "clt"; outro → 422 `MODALIDADE_NAO_SUPORTADA`.
- 409 `VINCULO_DUPLICADO` se já ativo na mesma vaga; 409 `CANDIDATO_JA_ATIVO` se ativo em outra vaga e `ALLOW_MULTIPLE_ACTIVE_LINKS` for falso.
- Capacidade = `quantidade_posicoes ?? 1`; cheia → 409 `VAGA_SEM_POSICAO`. Ao ocupar a última, vaga vai para `VAGA_STATUS_OCUPADA`.
- Recusa por status (`recusaPorStatus` em `lib/vaga-status.ts`, sempre 409, nunca reabre a vaga): vaga **contratada e lotada** → `VAGA_SEM_POSICAO` ("Todas as posições desta vaga já estão ocupadas."), conferida depois da duplicidade e do vínculo ativo; pausada, fechada (demitida/cancelada/desativada), código desconhecido ou contratada com posição livre → `VAGA_ENCERRADA`. Vale também para "Trocar vaga" (mensagem "da nova vaga"). Antes, a vaga lotada pelo próprio sistema respondia `VAGA_ENCERRADA`; o frontend e as integrações não dependem desses códigos (mostram a mensagem). Testes: `backend/test/vaga-recusa.test.ts` e `escopo.test.ts`.
- `id_contratacao`: antes do `nextval`, faz `setval` com o maior id existente (sync do legado grava ids explícitos) — `contratacao.repository.ts:103-117`.
- Com `id_processo`, o processo precisa ser do mesmo candidato/vaga e não estar encerrado (409 `PROCESSO_DIVERGENTE`/`PROCESSO_ENCERRADO`); sem `id_processo`, vincula o processo aberto mais recente do par candidato+vaga, se houver.
- Se faltar migration (`vaga.quantidade_posicoes`, sequence, `colaborador.id_contratacao`, `api_idempotencia`), `create/encerrar/documentos/assinatura` respondem erro de migration pendente (`ensureReady`).

Troca de vaga (`ContratacaoService.trocarVaga`; para quando registraram a contratação na vaga errada, ex.: o mesmo cargo em outra unidade):
- Só contratação ativa (409 `CONTRATACAO_NAO_ATIVA`); mesma vaga → 409 `MESMA_VAGA`.
- Trava as duas vagas (`FOR UPDATE`, em ordem de id). A nova precisa existir com empresa (404), estar "aberta" (409 `VAGA_ENCERRADA`), ter o mesmo regime da atual (409 `REGIME_DIVERGENTE`), não ter o candidato já ativo nela (409 `VINCULO_DUPLICADO`) e ter posição livre (409 `VAGA_SEM_POSICAO`).
- Grava em `conratacaovaga` o novo `id_vaga`, `id_empresa` e `comparador`; no `colaborador` da contratação, empresa, cargo, tipo, salário e carga horária da nova vaga; `candidato.id_empresa` se a empresa mudou; processos `contratado` desta contratação passam para a nova vaga/empresa, com movimento "Contratação movida para outra vaga.".
- Nova vaga cheia → `VAGA_STATUS_OCUPADA`. A vaga antiga, se estava "contratada" (código 1) e ficou com posição livre, volta para aberta (código 0).
- Datas, documentos gerados e rescisões não mudam.

Editar datas (`ContratacaoService.editarDatas`, botão "Editar datas" no card "Datas" da ficha; para datas que saíram erradas, sem refazer a contratação):
- Ativa: início e previsão de fim. Encerrada: início, previsão de fim e encerramento (`data_demicao`). Desfeita → 409 `CONTRATACAO_DESFEITA`. Encerramento numa ativa → 422 `ENCERRAMENTO_PELA_RESCISAO` (encerrar continua sendo pela rescisão). Trava a linha (`FOR UPDATE`).
- Validação: início depois da previsão de fim → 422 `INICIO_DEPOIS_DO_FIM`; encerramento antes do início → 422 `DATA_ANTES_DO_INICIO`; data inválida → 400.
- Grava `conratacaovaga.datainicio`, `datafim`, `data_demicao` e `colaborador.data_inicio` (formato legado `AAAA/MM/DD`, `corrigirDatas`). Não mexe em `data_contratacao`, vaga, processo nem status.
- **Rescisão**: as datas de início, previsão e demissão aparecem no PDF (montado na hora). Assinada → 409 `RESCISAO_ASSINADA` (nada muda). Não assinada: se o encerramento mudou, refaz `rescisao_documento` pelo `gravarRescisao` com os mesmos motivo/avaliação/resumo; com qualquer mudança, zera a assinatura (`zerarAssinaturaRescisao`), e a tela avisa para enviar de novo (`rescisao.reenviar` quando já tinha sido enviada). O documento antigo na ZapSign não é cancelado lá.
- **Não altera o TCE.** A resposta traz os termos da contratação e a tela avisa: termo não assinado → link "Editar o TCE" (`/termos/:id/editar`; se já enviado, reenviar); assinado → termo aditivo. Sem termo, o "Gerar TCE" já vem com as datas novas (`tce-candidato.ts` lê `datainicio`/`datafim`).
- Teste: `backend/test/escopo.test.ts` ("corrige as datas da contratação…").

Encerramento (`contratacao.service.ts:311-369`):
- Só status ativo; já encerrada ou com `data_demicao` → 409 `JA_ENCERRADA`.
- Grava `status` encerrado, `data_demicao` e preenche `datafim` se estava vazia. Colaborador fica inativo; `candidato.colaborador = 0` só se não houver outro vínculo ativo.
- **Não reabre a vaga** (não mexe em `vaga.status`).
- Só cria/atualiza `rescisao_documento` se vier `motivo`. A ficha (`ContratacaoDetailPage`) encerra sem motivo → não gera rescisão. A tela Rescisão sempre manda motivo (um de dois textos fixos) e a avaliação (`Excelente`, `Muito bom`, `Bom`, `Regular`, `Insuficiente`).
- Nome do documento: `tipo_vaga === 1` → "Rescisão de estágio", senão "Rescisão CLT" (`:329`).
- O resumo é pré-preenchido no frontend com `atribu_contrato` (ou `atribuicaoes`) da vaga, sem HTML.

Desfazer (`ContratacaoService.desfazerNo`, chamado só pelo "Desfazer contrato" da tela do TCE, dentro da transação dele):
- Para contratação que não chegou a começar. Só ativa e sem `data_demicao` (409 `CONTRATACAO_NAO_ATIVA`).
- Grava `status = CONTRATACAO_STATUS_DESFEITO` (3; o código não existia em `conratacaovaga`), **sem** `data_demicao`, `datafim` nem `rescisao_documento`. Colaborador inativo; `candidato.colaborador = 0` se não houver outro vínculo ativo.
- Processos `contratado` dessa contratação vão para `desistente`, com movimento "Contratação desfeita pelo TCE (sem rescisão): <motivo>".
- A vaga volta para aberta (código 0) se estava "contratada" e ficou com posição livre (mesma regra da troca de vaga).
- `presentContratacao` devolve `situacao: "desfeita"`; o filtro de Situação de Consultar tem "Desfeita" (`status=3`). O painel não conta desfeitas em "contratações" do período.

Contrato faltante (aviso, não bloqueia):
- Ao clicar "Gerar rescisão e demitir", a tela chama `GET /contratacoes/:id/contratos-faltantes`. Lista vazia (ou erro na conferência) → demite direto, como antes. Com itens → aviso "Contrato faltante"; "Seguir com rescisão" demite normalmente, "Cancelar" fecha sem gravar nada.
- Faltante do sistema antigo: `contratos_gerados` do candidato nesta vaga, com `contratos_diversos.tipo = 'Candidato'`, `devolucao = '1'`, `status <> '3'` e `devolvido` 0 ou vazio (mesma regra de Documentos pendentes). "Ver contrato" abre o texto de `texto_contrato` dentro do aviso.
- Faltante do sistema novo: `termo_estagio` da contratação com status diferente de `assinado` e `cancelado`. "Ver contrato" abre `/termos/:id` em outra aba (o formulário da rescisão não se perde).
- Teste: `backend/test/contrato-faltante.test.ts`.

Assinatura (`:256-309`, `:379-452`, `:511-536`):
- Signatários: Candidato, Empresa (responsável) e "Instituição de Ensino Diretor" (de `dna_work.instituicao` via `candidato.escola`). **A DNA Work (agente de integração) não assina**, como no TCE: a Lei 11.788/2008 põe só estagiário, concedente e escola como partes. Desde 2026-12-08 ela não vai para a ZapSign e o PDF não tem a caixa "Agente de integração" (o cabeçalho "DNA WORK · Agente de integração" continua). Antes entrava como "Agente" pelo `agente_integracao` (`LIMIT 1`), que caía no e-mail de outra pessoa e ficava pendente para sempre. Não marcar a DNA como "Assinado" sem assinatura real: o documento estaria afirmando algo falso. Rescisões já enviadas com o Agente continuam com ele na ZapSign. Só vai para a ZapSign quem tem e-mail com `@`; nenhum → 422 `EMAIL_AUSENTE`.
- `external_id` na ZapSign = `rescisao-<id>`; autenticação `tokenEmail`. Cada signatário vai com o papel no `external_id`, e `persistirZap` usa esse papel ao ler a resposta (antes casava só pelo e-mail, e duas partes com o mesmo e-mail saíam as duas como "Candidato").
- **E-mail com o link** (2026-12-08): a ZapSign não manda e-mail (o documento é criado sem `send_automatic_email`). Como no TCE, o sistema manda: depois de criar o documento, `enviarEmailsAssinatura` usa os modelos de `dna_work.emailsvinculo` "Assinatura Digital Candidato", "Assinatura Digital Empresa" e "Assinatura Digital Instituição de Ensino" (`enviarModelo`, Mailjet), com `@Nome-Assinatura-Digital`, `@Link-Assinatura-Digital` (o link daquela parte), `@Documento-Nome` e `@Variaveis-Candidato/-Empresa/-vaga`. Pula quem já assinou ou não tem e-mail/link. Se o e-mail falhar (ex.: sem `MAILJET_API_KEY`), o envio à ZapSign vale, só registra no log e a resposta traz `email_enviado: false`; o painel avisa e mostra "Reenviar e-mails de assinatura". Antes disso, nenhuma rescisão mandava e-mail: só dava para copiar o link.
- Sem rescisão gerada → 404 `RESCISAO_NAO_ENCONTRADA`. Sem `ZAPSIGN_API_TOKEN` → 503 `ZAPSIGN_NAO_CONFIGURADA`.
- Status gravado: "Assinado" se todos assinaram ou documento `signed`, senão "Aguardando". Webhook marca "Assinado"/"Recusado" pelo `zapsign_token`.
- "Documentos gerados" junta a rescisão (`origem: "rescisao"`, status "Demitido") com `contratos_gerados` do candidato/vaga (`origem: "historico"`, só leitura, clique mostra o texto).

Listagem:
- Busca `q` procura em `candidato.nome`, `empresa.razao_social`, `vaga.cargo` e CPF (se ≥3 dígitos). **Não procura em nome fantasia.**
- Regime filtra por `LIKE` na descrição da modalidade sem acento.
- Ordem padrão `id_contratacao DESC`.

## Cuidados ao mudar

- O frontend usa `status=1`/`2`/`3` fixos (filtro de Consultar e `RescisaoPage`), mas o backend usa `CONTRATACAO_STATUS_ATIVO/ENCERRADO`. Se as variáveis mudarem, as telas filtram errado.
- `DocumentosContratacao` é compartilhado entre ficha e rescisão; as chaves de cache `contratacao-documentos` e `contratacao-assinatura` são invalidadas nas duas telas.
- `ContratacaoService.list` também atende `/candidatos/:id/contratacoes`, `/empresas/:id/contratacoes` e `/vagas/:id/contratacoes` (fichas de Candidato, Empresa e Vaga) e o repo serve o dashboard (`recent`). Mudar o `SELECT`/`presentContratacao` afeta essas telas.
- O webhook `/api/v1/zapsign/webhook` é compartilhado com os termos (TCE); `TermoService.receberWebhook` roda antes e lança 400 se não houver `token`.
- Nova contratação e Rescisão chamam APIs de `empresas`, `candidatos` e `vagas`. Um usuário com acesso só a `contratacoes` recebe 403 nessas chamadas (`lib/paginas.ts`).
- `garantirRescisao` roda `CREATE TABLE/ALTER TABLE IF NOT EXISTS` a cada leitura/gravação de rescisão; precisa de permissão DDL no banco.
- O teste de concorrência depende do advisory lock e do `FOR UPDATE`; não tire.
- "Ver prévia" (antes "Gerar prévia") é só visual; nada é gravado.
- Visual no padrão das telas de Vagas/Empresas: só classes com remapeamento de tema em `index.css` (sem laranja fixo). As tabelas que rolam na horizontal têm `relative` no contêiner, para o `sr-only` do cabeçalho "Ações" não alargar a página no celular.
- O selo de assinatura (`valorAssinatura` em `documentos-contratacao.tsx`) escolhe a cor pelo texto ("Assinado", "Recusado", "Aguardando"/"Enviado"). Se o backend mudar esses textos, o selo fica cinza.

## Como testar

- Datas: abrir a ficha de uma contratação ativa ou encerrada, "Editar datas", trocar e salvar → o card mostra as datas novas e os avisos (rescisão refeita com link para reenviar; "Editar o TCE" se houver termo não assinado). Início depois da previsão de fim ou encerramento antes do início mostra o erro; rescisão assinada recusa.
- Contrato faltante: abrir a rescisão de uma contratação ativa com contrato da entrada não devolvido, preencher motivo e data e clicar "Gerar rescisão e demitir" → aparece o aviso. No banco de produção, não clique "Seguir com rescisão" com pessoa real.
- Tela: abrir `/contratacoes`, filtrar; `/contratacoes/nova`, escolher empresa (≥2 letras), vaga com posição livre, candidato e registrar; abrir a ficha e clicar "Fazer a rescisão" (abre a rescisão da mesma contratação). Em `/contratacoes/rescisao/:id`, preencher motivo/data, "Gerar rescisão e demitir", responder o modal e abrir "Imprimir original" (PDF). Envio real à ZapSign só com `ZAPSIGN_API_TOKEN` configurado.
- Testes: `backend/test/escopo.test.ts` (Postgres embutido) cobre a listagem da aba Rescisão (`rescisao=1`: ativo, demitido com rescisão e demitido sem rescisão) e a edição da rescisão (dados, data, assinatura zerada, 422 antes do início, 409 assinada, 404 sem rescisão), a troca de quem assina (ZapSign, PDF, cadastro intacto, e-mail inválido 422), contratar até o limite, sexta bloqueada, duplicada, sem vaga, empresa divergente, concorrência na última posição e encerramento preservando histórico, troca de vaga (regime diferente, mesma vaga, posição saindo da antiga e entrando na nova, colaborador com a nova empresa) e a correção das datas (ativa e encerrada, colaborador, rescisão refeita, 422 de datas fora de ordem, 409 com rescisão assinada, 404). `backend/test/rescisao-sem-agente.test.ts` (Postgres embutido, fetch da ZapSign e da Mailjet simulados): quem assina sem a DNA Work, "Agente" antigo nos assinantes ignorado, envio à ZapSign só com Candidato e Empresa, papel certo com o mesmo e-mail nas duas partes e e-mail com o link de cada parte.
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend`, `npm run agentes:conferir`.

## Consumo pelo MCP

`ContratacaoService.list/get/listByCandidato` alimentam `listar_contratacoes`, `consultar_contratacao` e o histórico do candidato. **Nunca saem**: CPF, salário, rescisão, documentos e assinatura. O filtro `rescisao` não é repassado (ele executa DDL ao ler) e a busca livre `q` recusa números de documento. A projeção é estrita e validada: campo novo na resposta do service **não** chega ao MCP sem ser incluído de propósito em `backend/src/mcp/ferramentas/processos.ts`. Rode `backend/test/mcp-ferramentas-*.test.ts` ao mudar o que este service devolve. Visão geral: [docs/mcp/ferramentas.md](../../mcp/ferramentas.md).
