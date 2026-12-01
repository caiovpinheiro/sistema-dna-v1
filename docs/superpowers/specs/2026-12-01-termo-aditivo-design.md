# Termo aditivo de estágio — desenho

> Status: aguardando aprovação · Tamanho: projeto · Pedido: Ketolyn (equipe DNA), aprovado por Caio em 2026-12-01

## Intenção e por quê

A equipe precisa formalizar mudanças no estágio de quem já está contratado sem mexer no TCE original. Hoje isso é feito fora do sistema. O sistema antigo tinha esses documentos ("Aditivo mudança de horário", "Aditivo mudança de salário" etc., ainda visíveis em Documentos pendentes), e o TCE do sistema novo já traz o modelo do aditivo no Anexo III do `templates/tce.pdf`, mas ninguém consegue gerar um aditivo avulso.

**Pedido:** gerar, guardar e mandar para assinatura um **Termo Aditivo** de estágio. Ketolyn citou **mudança de horário**, **mudança de salário (bolsa)** e **prorrogação do estágio**; o Caio mostrou a tela do sistema antigo (`ADM/gerar-aditivo-candidato.php`), que tem seis tipos: Prorrogar Estágio, Alterar Bolsa Auxílio, Alterar Supervisor, Alterar Carga Horária, Alterar Data Início e Outro Aditivo. Os seis batem com as linhas da tabela do Anexo III, então a v1 traz os seis (a confirmar com o usuário). Só estágio. Mesmo layout e design visual dos documentos e telas atuais.

**Tela do sistema antigo (referência):** cabeçalho com Empresa (razão e fantasia), Vaga (cargo e código), Candidato, Data início, Data término prevista, Bolsa auxílio atual e Supervisor de estágio atual; depois "Tipo de aditivo" num seletor. O formulário novo segue a mesma ordem.

## Decisões do usuário

- O aditivo é **um documento à parte**, com geração e assinatura próprias.
- **O TCE não pode ser alterado.** Nada do aditivo escreve no TCE (`public.tces`, `dna_work.termo_estagio`) nem refaz o PDF dele.
- Abordagem escolhida: **seção própria de aditivos dentro de Termos** (tabela própria, telas próprias, assinatura própria).

## Objetivos

1. Gerar o aditivo a partir de uma **contratação de estágio ativa**, escolhendo o tipo.
2. Mostrar o **valor anterior** já preenchido (editável) e pedir o **novo valor** e a **data de vigência**.
3. PDF no visual do Anexo III do TCE: tabela "Condição / Valor anterior / Novo valor", preenchendo só a linha do tipo.
4. Enviar para assinatura na **ZapSign** e acompanhar a situação (gerado, enviado, assinado, recusado), como o TCE.
5. Listar os aditivos e abrir cada um (ficha com prévia do PDF, quem assina e ações).
6. Histórico: vários aditivos por contratação, numerados (1º, 2º…).

## Fora do escopo (não-objetivos)

- **Atualizar dados do sistema** com o aditivo (data de término da contratação, bolsa da vaga, jornada). Consequência conhecida e aceita: depois de um aditivo de salário, Holerite e Faturamento continuam com a bolsa da vaga até alguém ajustar à mão.
- CLT e vários tipos no mesmo aditivo (um aditivo = um tipo, como no sistema antigo).
- E-mail próprio pela Mailjet (os modelos "Assinatura Digital …" falam de TCE). Na v1 os links ficam na ficha com "Copiar link", como na rescisão.
- Assinatura em papel com upload do assinado.

## Anti-objetivos (falha mesmo funcionando)

- Qualquer caminho em que gerar, editar, enviar ou receber webhook de aditivo mude um TCE, o status dele ou o PDF dele.
- Um webhook da ZapSign de aditivo derrubar o webhook de TCE/rescisão (os três dividem `/api/v1/zapsign/webhook`).
- Visual destoando: telas fora do padrão de Termos (`CabecalhoPagina`, `Card`, `data-table`, `FiltroChips`, selos) ou PDF que não pareça o Anexo III.

## Abordagens consideradas

1. **Seção própria de aditivos em Termos (escolhida).** Tabela nova, telas novas, serviço novo. Mais trabalho, mas isola o TCE por construção.
2. Reaproveitar `termo_estagio` com um campo "tipo". Menos telas, mas o editar/refazer/enviar do TCE passaria a ver aditivos; risco de mexer em TCE assinado. Rejeitada.
3. Só PDF em "Gerar documento". Rápido, mas sem guardar nem assinar. Rejeitada: precisa assinar.

## Como funciona

### Tipos e o que cada um preenche na tabela do Anexo III

| Tipo (`tipo`) | Linha(s) da tabela | Valor anterior (pré-preenchido, editável) | Novo valor (obrigatório) |
| --- | --- | --- | --- |
| `prorrogacao` — Prorrogar estágio | "Data de término" | término do TCE; sem TCE, `conratacaovaga.datafim` | data posterior ao término anterior |
| `bolsa` — Alterar bolsa auxílio | "Valor da bolsa auxílio" | bolsa do TCE; sem TCE, `vaga.salario` | valor em reais (> 0) |
| `supervisor` — Alterar supervisor | "Supervisor de estágio" | supervisor do TCE | nome do supervisor (texto) |
| `carga_horaria` — Alterar carga horária / horário | "Carga horária semanal" e "Jornada / horário" | carga e jornada do TCE; sem TCE, `vaga.carga_horaria` | carga semanal (horas, opcional se mudar só o horário) e jornada (texto); ao menos um dos dois |
| `data_inicio` — Alterar data de início | "Data de início" | início do TCE; sem TCE, `conratacaovaga.datainicio` | data |
| `outro` — Outro aditivo | "Outras condições" | texto livre (opcional) | texto livre (obrigatório) |

- Se já existe aditivo **assinado** do mesmo tipo para a contratação, o valor anterior vem do **novo valor do último aditivo assinado** desse tipo (é o valor em vigor), não do TCE.
- As outras linhas da tabela ficam como no modelo (em branco/linhas do modelo).
- **Prorrogação e o limite de 2 anos** (Lei 11.788/2008, art. 11): se o novo término passar de 2 anos do início do estágio na mesma concedente, a tela mostra um aviso e **deixa gerar** (há exceção para pessoa com deficiência). Escolha minha, a conferir.

### O PDF

- Base: a **página 9 do `templates/tce.pdf`** (Anexo III), copiada para um documento novo com `pdf-lib` (`copyPages`). Mesmo cabeçalho DNA WORK, faixa laranja, marca d'água e rodapé.
- Preenchimentos sobre a página:
  - "TERMO ADITIVO [=]" → número ordinal do aditivo na contratação ("Nº 1", "Nº 2"…).
  - "TCE original nº / referência: [=]" → "TCE de <estagiário>, início em dd/mm/aaaa" (e o id curto do TCE, se houver).
  - Coluna "Valor anterior" e "Novo valor" só na(s) linha(s) do tipo; reaproveitar `escrever`/`LARGURA_NOVO_VALOR` de `lib/tce-pdf.ts` para caber na célula (as duas colunas têm a mesma largura).
  - "[data]" em "produzindo efeitos a partir de [data]" → data de vigência.
  - "Local e data do termo aditivo:" → "<cidade da empresa>, <data de geração por extenso>".
  - "Remetente: [=]" → "DNA Work – Agente de integração".
- **Partes e assinaturas** na metade de baixo (vazia no modelo): bloco "Partes" com estagiário (nome, CPF), concedente (razão social, CNPJ), instituição de ensino; e as caixas de assinatura (Estagiário, Concedente, Instituição de ensino, Agente de integração) no estilo do PDF da rescisão. Tudo numa página A4.

### Dados — tabela nova `dna_work.termo_aditivo` (migration em `prisma/migrations/20261201..._termo_aditivo`)

`id uuid PK`, `id_contratacao integer NOT NULL`, `tce_id text NULL` (TCE de origem, só referência), `numero integer NOT NULL` (ordem na contratação, `UNIQUE (id_contratacao, numero)`), `tipo varchar(20) NOT NULL CHECK (tipo IN ('prorrogacao','bolsa','supervisor','carga_horaria','data_inicio','outro'))`, `valor_anterior jsonb NOT NULL`, `novo_valor jsonb NOT NULL` (ex.: `{"jornada":"…","carga_horaria":"30"}`, `{"bolsa":1500}`, `{"termino":"2027-06-30"}`, `{"supervisor":"…"}`, `{"inicio":"…"}`, `{"texto":"…"}`), `vigencia date NOT NULL`, `partes jsonb NOT NULL` (retrato de estagiário, concedente, escola na geração), `signatarios jsonb NOT NULL DEFAULT '[]'` (`[{papel,nome,email,status,url,assinado_em}]`), `pdf_path text NOT NULL` (arquivo em `PDF_STORAGE_DIR`, como o TCE), `status varchar(20) NOT NULL DEFAULT 'gerado'` (`gerado`, `enviado`, `assinado`, `recusado`, `cancelado`), `zapsign_token varchar(120)`, `arquivo_assinado text`, `criado_por text`, `criado_em`, `atualizado_em`. Índices em `id_contratacao` e `zapsign_token`.

### Regras

- Só contratação **de estágio** (`classifyRegime` = estágio) e **ativa**. Outra → 422 `ADITIVO_SO_ESTAGIO_ATIVO`.
- Editar e excluir só com `status = 'gerado'` (antes de enviar); depois → 409 `ADITIVO_BLOQUEADO`. Editar refaz o PDF.
- Enviar: `gerado` → ZapSign (`criarDocumentoZapSign`, `externalId = aditivo-<id>`, `folder_path`/`user_token` como a rescisão) → `enviado`. Precisa de e-mail do estagiário e da empresa; sem → 422 `EMAIL_AUSENTE`.
- **Quem assina** (Estagiário, Empresa/responsável, Instituição de ensino/diretor, Agente): pré-preenchido do TCE da contratação (ou dos cadastros, como `partesLocais` da rescisão) e editável no formulário, como o bloco "Quem assina" da rescisão. Signatário sem e-mail não vai para a ZapSign.
- Webhook: `/api/v1/zapsign/webhook` passa a chamar também `AditivoService.receberWebhook`, que atualiza por `zapsign_token` (assinado, recusado, cancelado, signatários e arquivo assinado) e **nunca lança erro** por token desconhecido. A ordem atual (TCE antes, que lança 400 sem token) continua.
- "Atualizar situação" na ficha consulta a ZapSign (`consultarDocumentoZapSign`) como o TCE/rescisão.
- Numeração: `numero = max(numero) + 1` da contratação, dentro de transação com trava da contratação.

### API (prefixo `/api/v1/aditivos`)

| Método | Rota | O que faz |
| --- | --- | --- |
| GET | `/api/v1/aditivos?status&q` | Lista (até 200, mais novos primeiro): estagiário, empresa, tipo, nº, vigência, situação, assinaturas |
| GET | `/api/v1/aditivos/contratacoes/:id` | Base para o formulário: estagiário, empresa, escola, valores anteriores por tipo, quem assina, se é estágio ativo, aditivos anteriores |
| POST | `/api/v1/aditivos` | Gera (`id_contratacao`, `tipo`, `valor_anterior`, `novo_valor`, `vigencia`, `assinantes`) |
| GET | `/api/v1/aditivos/:id` | Ficha |
| PATCH | `/api/v1/aditivos/:id` | Edita (só gerado) |
| DELETE | `/api/v1/aditivos/:id` | Exclui (só gerado; apaga o PDF) |
| GET | `/api/v1/aditivos/:id/pdf` | PDF inline |
| POST | `/api/v1/aditivos/:id/enviar` | ZapSign |
| POST | `/api/v1/aditivos/:id/sincronizar` | Consulta a ZapSign |

Permissão: página nova `termos-aditivo` ("Termos aditivos", grupo "Termos e documentos") em `lib/paginas.ts`, regra `["/api/v1/aditivos", ["termos-aditivo"]]`. Administrador passa em tudo; outros usuários precisam receber a página em Acessos.

### Telas (seção "Termos e documentos")

- Menu: novo item **"Termos aditivos"** (`/termos/aditivos`).
- **Lista** `/termos/aditivos`: `CabecalhoPagina` "Termos aditivos" com "Gerar aditivo"; `FiltroChips` por situação; busca por estagiário/empresa; `data-table` (estagiário, empresa, tipo, nº, vigência, situação em selo, assinaturas "2 de 4", Abrir).
- **Gerar** `/termos/aditivos/novo?contratacao=<id>`: escolher a contratação (pesquisa de estagiário/contratação de estágio ativa, como o TCE) → cartão como o do sistema antigo (empresa razão e fantasia, vaga, candidato, início, término previsto, bolsa atual, supervisor atual) mais TCE de origem e aditivos anteriores → tipo em seletor (Prorrogar estágio, Alterar bolsa auxílio, Alterar supervisor, Alterar carga horária / horário, Alterar data de início, Outro aditivo), na ordem do sistema antigo → blocos "Valor anterior" e "Novo valor" do tipo, "Vigência" (padrão hoje), "Quem assina" → "Gerar aditivo" → vai para a ficha.
- **Ficha** `/termos/aditivos/:id`: cabeçalho com estagiário, tipo, nº e selo; prévia do PDF (iframe) e painel com quem assina, "Enviar para assinatura", "Copiar link" por parte, "Atualizar situação", "Editar" e "Excluir" (só gerado, confirmação em modal da página), "Abrir contratação".
- **Atalho**: na ficha da contratação de estágio ativa (`ContratacaoDetailPage`), botão "Gerar aditivo" ao lado de "Gerar TCE".

### Documentação

- `docs/agentes/termos/agente.md`: nova parte dos aditivos (rotas, API, dados, regras, cuidados, como testar) e as páginas novas na tabela de `docs/agentes/README.md`.

### Testes

- Unidade: valores anteriores por tipo (TCE, vaga, último aditivo assinado), validações (novo término > anterior, bolsa > 0), aviso de 2 anos, numeração, PDF (1 página, contém o novo valor, cabe na célula).
- Integração (Postgres embutido, `test/escopo.test.ts` ou arquivo novo): gerar, editar só gerado, excluir, 422 para não-estágio/encerrada, webhook por token muda só o aditivo e **não muda TCE** com o mesmo token inexistente, permissão `termos-aditivo`.

## Decisões após a revisão de construção (escolhas minhas, marcadas para conferência)

- **Responsável legal assina** quando o TCE de origem o tinha como signatário (mesma regra de `signatariosDe` do TCE: e-mail diferente do estagiário). Fica uma quinta caixa de assinatura no PDF; o bloco "Quem assina" mostra a parte "Responsável legal".
- **Agente:** vem de `dna_work.agente_integracao` como na rescisão; sem e-mail, aparece no PDF ("DNA Work") e não vai para a ZapSign.
- **TCE de origem:** o mais recente da contratação que não está `recusado` nem `cancelado`, preferindo o `assinado`. Não é preciso TCE assinado para gerar o aditivo. Sem TCE no sistema novo (contratação do sistema antigo): referência "Contratação iniciada em dd/mm/aaaa" e valores anteriores dos cadastros; supervisor anterior em branco, editável.
- **Numeração:** conta os aditivos do sistema antigo da mesma contratação (`contratos_gerados`/`contratos_diversos` com nome começando por "Aditivo"/"Termo aditivo", quando as tabelas existem) mais os da tabela nova; `numero` = esse total + 1. O valor anterior não lê textos antigos.
- **Carga horária:** semanal de 1 a 30 horas (limite da Lei 11.788 para ensino médio/superior); a carga diária não entra na tabela do modelo e fica só na jornada (texto).
- **Prorrogação além de 2 anos:** **bloqueia** (422 `ESTAGIO_MAIS_DE_2_ANOS`), igual ao TCE no servidor e na tela. A exceção de pessoa com deficiência continua fora, como no TCE.
- **PDF:** a largura das colunas vira parâmetro (Valor anterior ≈ 158 pt, Novo valor 146 pt); o widget `data_termo_aditivo` não é copiado (ou é removido) e o "São" sobrando é coberto, como `cobrirTextoDoModelo`. As células que o modelo traz com "___/___/______" ou "R$ ____" são cobertas de branco só na linha do tipo, antes de escrever.
- **ZapSign:** segue a rescisão (`folder_path`, `user_token`), não o TCE.
- **Pendências:** aditivo não assinado não entra no aviso de "contrato faltante" da rescisão na v1.

## Deixado para quem implementa

Textos exatos da tela, posições finas no PDF dentro do layout do Anexo III, nomes internos de funções, divisão em arquivos seguindo o padrão do projeto.
