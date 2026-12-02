# Agente — Financeiro

> Última revisão: 2026-12-02 (Faturamento em dois passos: "Enviar relatório" sem boleto e "Gerar boleto e nota" depois, porque o boleto no Asaas já emite a nota); 2026-11-30 (Holerite: aba "Rescisões" com o recibo de rescisão de estágio, que paga o mês do desligamento inteiro; a folha desse mês zera a bolsa); 2026-11-30 (confirmações em modal da página, sem window.confirm); 2026-11-25 (empresa cobrada pelo CNPJ de outra: campo "Cobrar pelo CNPJ de", cópia das condições de cobrança e CNPJ de quem paga nos documentos)

## Para que serve

É onde o financeiro fecha o mês. Em Faturamento, calcula quanto cada empresa deve no mês, envia primeiro o relatório para a empresa conferir e depois gera o boleto do Asaas (que já emite a nota fiscal) e envia relatório e boleto. Em Contas a receber, acompanha e mexe nas cobranças do Asaas: cria cobrança avulsa, dá baixa, exclui e emite nota fiscal. A Régua de cobrança mostra as etapas de cobrança de cada fatura. O Relatório Procfy lista as faturas do sistema antigo e exporta para Excel. O Holerite lista as empresas com contratados ativos no mês e abre a folha de cada uma, onde o operador lança faltas e valores e gera os holerites de estágio em PDF. Na aba "Rescisões" lista os estagiários desligados no mês, com o acerto final calculado (dias trabalhados e férias proporcionais) e o recibo de rescisão em PDF.

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
| --- | --- | --- | --- |
| `/financeiro/faturamento` | `GerarFaturamentoPage` | `frontend/src/pages/FinanceiroPage.tsx` | Título "Gerar faturamento" com "Gerar boletos do mês" no cabeçalho (pede confirmação). Cartões "Valor a receber no mês" (calculado) e "Em aberto no Asaas". Filtros com rótulo (empresa, mês por nome, ano, situação da fatura) e "Pesquisar"; abaixo, o total de empresas e "Limpar filtros" (volta ao mês atual e a "Aberta e parcial"). Tabela "Matrizes sem candidatos" (só aparece quando há matriz). "Selecionar todas (N)", contador de selecionadas e, só com seleção, "Enviar relatório" (só o e-mail do relatório, sem boleto) e "Gerar boleto e nota" (pede confirmação), barra de progresso e aviso. Tabela de empresas: seleção, empresa (fantasia e razão social), CNPJ, tipo, fechamento ("Dia 10"), itens, a faturar, situação em selo, relatório enviado, boleto (data do envio com boleto ou "Não gerado") e "Relatório"; rodapé com o total a receber e a paginação. |
| `/financeiro/contas-a-receber` | `ContasReceberPage` | `frontend/src/pages/ContasReceberPage.tsx` | Bloco "Nova cobrança" com pesquisa de empresa (a mesma pesquisa filtra a tabela), valor, vencimento, forma de pagamento, descrição e "Gerar cobrança" no fim do bloco. Filtros com rótulo (vencimento de/até e situação), total de cobranças e "Limpar filtros" (volta ao mês atual e limpa a empresa). "Selecionar todas a pagar sem envio" e "Enviar relatório e boleto". Tabela de cobranças do Asaas (empresa com CNPJ, descrição, vencimento, valor, situação em selo, relatório por e-mail) com as ações Relatório, Link, Enviar relatório, Verificar, Baixar, Nota, PDF da nota e Excluir (rosa, por último); rodapé com o total em aberto da lista. Modais "Data do recebimento" ("Confirmar recebimento") e "Emitir nota fiscal". |
| `/financeiro/regua` | `ReguaCobrancaPage` | `frontend/src/pages/ReguaCobrancaPage.tsx` | Cabeçalho com competência (AAAA-MM) e "Simular o dia"; "Como a régua funciona" recolhível; resumo do mês (total devido, grupos, pendências, pagos); filtro por situação (Todos, Em aberto, Comprovante a validar, Encaminhados, Pagos) e busca por empresa/filial/CNPJ, feitos na tela; uma linha por grupo (matriz com as filiais) que abre as faturas. Em cada fatura: valor, vencimento, situação, próximo passo e comprovante, links do Asaas, Registrar/Validar comprovante, "Ver candidatos da fatura" e a tabela de etapas com selo de situação e a próxima etapa destacada, com as ações Registrar envio, Escalar, Encaminhar e Enviar relatório. A simulação aparece numa tabela (etapa, e-mail, empresas, valor). |
| `/financeiro/relatorio-procfy` | `RelatorioProcfyPage` | `frontend/src/pages/FinanceiroPage.tsx` | Título "Relatório Procfy". Filtros com rótulo: "Filtrar pela data de", De/Até (mês), situação (vira "Só as pagas" com data de pagamento) e sistema, mais "Pesquisar" e "Gerar Excel". Total de faturas e "Limpar filtros". Tabela de faturas do sistema antigo (empresa, tipo, vencimento, valor, forma de pagamento, pago em, situação em selo, "Ver detalhes") com rodapé do total a receber; modal com valor, desconto, parcela, vencimento e os candidatos da fatura. |
| `/financeiro/holerite` | `GerarHoleritePage` | `frontend/src/pages/FinanceiroPage.tsx` | Duas abas, "Folhas" e "Rescisões", com os mesmos filtros (empresa, mês, ano). **Folhas:** total e "Limpar filtros", e tabela por empresa: empresa, CNPJ, contratados ativos, estagiários e o botão "Lançar folha" (abre a folha do mês; empresa só com CLT mostra "Só CLT"). **Rescisões:** tabela dos estagiários com desligamento no mês (estagiário com CPF e cargo, empresa, início, desligamento, bolsa, dias trabalhados com valor e dias, férias proporcionais com valor e meses/12, total) e botão "Recibo PDF"; rodapé com o total do mês. Não fica no grupo Financeiro: link solto "Holerite" na barra lateral, permissão `holerite`. |
| `/financeiro/holerite/:id?competencia=AAAA-MM` | `HoleriteFolhaPage` | `frontend/src/pages/HoleriteFolhaPage.tsx` | Folha de holerite de estágio da empresa no mês: um estagiário por linha (dias no mês, bolsa proporcional, faltas, auxílio-transporte, outros acréscimos e descontos com descrição, líquido recalculado ao digitar), linha alterada em amarelo, barra fixa com líquido total e "Salvar folha", PDF por estagiário e "Gerar PDF de todos" (salvam antes o que estiver alterado). Aviso de quantos CLT ficaram de fora. Estagiário desligado no mês mostra "Desligado em dd/mm: a bolsa deste mês sai no recibo de rescisão (aba Rescisões)", com bolsa R$ 0,00 e faltas desligadas nessa linha (desistência, com desligamento igual ao início, segue normal). Mesma permissão `holerite`. |

Componente compartilhado: `RelatorioEmpresaPainel` (`frontend/src/components/relatorio-empresa.tsx`). É o painel "Relatório" de Faturamento e de Contas a receber. Mostra os candidatos que entram na cobrança, deixa editar ou tirar linhas e envia o relatório com as linhas da tela. Em "Editar relatório" dá para **adicionar linha** (em branco, situação "Retroativo", para cobrança retroativa; só a linha nova tem a lixeira) e **Salvar sem enviar**: as linhas ficam guardadas para a empresa e o mês, e o painel mostra o aviso "Relatório editado e salvo em …, ainda não enviado" com o valor calculado. "Voltar ao calculado" (pede confirmação) apaga o salvo. O editor abre mesmo quando nenhum candidato entra no mês.

## Arquivos

Frontend
- `frontend/src/pages/FinanceiroPage.tsx`: `GerarFaturamentoPage`, `RelatorioProcfyPage` e `GerarHoleritePage`. O mesmo arquivo tem as telas de Comissão (ver `docs/agentes/comissao/agente.md`) e os auxiliares `useLimpeza` (filtros guardados no estado da tela: diz se há filtro e limpa trocando a `key` do formulário), `EmpresaField`, `MonthField`, `YearField`, `MonthRange`, `NomeEmpresa` (fantasia e razão social com `textoPlano`), `Resumo`, `RodapeTabela` (total + `Paginacao`), `SeloStatus`, `PayDialog`, `lerFiltros` e `TAMANHO = 50`. Usa `CabecalhoPagina`, `CampoFiltro`, `ResumoResultados` e `Alerta` de `frontend/src/components/pagina.tsx`.
- `frontend/src/pages/ContasReceberPage.tsx`
- `frontend/src/pages/ReguaCobrancaPage.tsx`
- `frontend/src/components/relatorio-empresa.tsx` (`RelatorioEmpresaPainel`)
- `frontend/src/components/paginacao.tsx`, `frontend/src/components/ui`, `frontend/src/lib/api.ts`, `frontend/src/lib/format.ts`
- Rotas em `frontend/src/App.tsx:97-103`. Menu em `frontend/src/components/shell.tsx:47-50` (`financeLinks`), `:206` (grupo Financeiro) e `:208` (Holerite).

Backend
- `backend/src/routes/index.ts`: rotas `/api/v1/asaas/*` (linhas 475-590), `/api/v1/faturamento*` e `/api/v1/procfy*` (622-701), `/api/v1/holerite` (710) e o webhook do Asaas (732).
- `backend/src/services/legado.service.ts` (`LegadoService`, instanciado em `routes/index.ts:621`): `faturamento`, `faturasAbertas`, `relatorioEmpresa`, `sugerirNotas`, `enviarRelatorios`, `procfy`, `planilhaProcfy`, `procfyFatura` e `holerite`. Apesar do nome, lê o Postgres (`dna_work.*`), não o MySQL.
- `backend/src/services/asaas.service.ts` (`AsaasService`): cobranças, notas, webhook e boletos do mês.
- `backend/src/services/regua.service.ts` (`ReguaService`)
- `backend/src/lib/asaas.ts` (`AsaasClient`, chamadas HTTP `/v3/...`)
- `backend/src/lib/regua.ts` (etapas, datas, feriados, agrupamento e planejamento), `regua-execucao.ts` (disparo), `regua-agenda.ts` (relógio diário às 8h, fuso de São Paulo) e `regua-bloqueio.ts` (empresas bloqueadas na régua)
- `backend/src/lib/nota-fiscal.ts` (serviço e ISS sugeridos e id do serviço municipal no Asaas)
- `backend/src/lib/email-modelo.ts` (`enviarModelo`, `textoHtml`) e `backend/src/lib/mailjet.ts`
- `backend/src/lib/paginas.ts` (permissões por página e por prefixo de API)
- `backend/src/app.ts:151-167` (hook que confere a permissão) e `:194-199` (liga a agenda da régua)
- Migrations: `prisma/migrations/20261023180000_asaas`, `20261023220000_regua_cobranca` e `20261109190000_regua_execucao`

## API usada

| Método | Caminho | O que faz | Onde está no backend |
| --- | --- | --- | --- |
| GET | `/api/v1/faturamento?empresa&mes&ano&status&page&pageSize` | Empresas a faturar no mês, a matriz agrupada e `meta.totalReceber`, `meta.asaas` e `meta.conferencia` | `routes/index.ts:623` → `LegadoService.faturamento`, `faturasAbertas` e `AsaasService.aReceber` |
| POST | `/api/v1/faturamento/boletos` `{mes, ano}` | Cria no Asaas um boleto para cada fatura antiga em aberto do mês que ainda não tem `id_asaas` | `routes/index.ts:634` → `AsaasService.boletosDoMes` |
| GET | `/api/v1/faturamento/relatorio?empresa&mes&ano` | Candidatos e valores da empresa no mês. `itens`/`total` já são os salvos, se houver; `calculado` traz o do sistema e `editado` a data do salvo (ou null) | `routes/index.ts` → `LegadoService.relatorioComEdicao` |
| PUT | `/api/v1/faturamento/relatorio` `{empresa, mes, ano, itens[]}` | Salva o relatório editado sem enviar (substitui o salvo anterior) | `LegadoService.salvarRelatorio` |
| DELETE | `/api/v1/faturamento/relatorio?empresa&mes&ano` | Descarta o salvo (volta ao calculado) | `LegadoService.descartarRelatorio` |
| POST | `/api/v1/faturamento/relatorios` `{empresas[], mes, ano, itens?, modo?}` | Para cada empresa: monta o relatório e envia o e-mail. `modo: "relatorio"` manda só o relatório, sem tocar no Asaas; `modo: "boleto"` (padrão) garante o boleto (o que emite a nota) e envia relatório e boleto | `routes/index.ts:648` → `LegadoService.enviarRelatorios` e `AsaasService.boletoDoFaturamento` |
| GET | `/api/v1/asaas/cobrancas?de&ate&situacao&id_empresa` | Lista as cobranças (até 200) com as notas e a data do e-mail enviado | `routes/index.ts:530` → `AsaasService.listar` |
| POST | `/api/v1/asaas/cobrancas` | Cria uma cobrança avulsa e envia a fatura por e-mail. Aceita `itens` (linhas do relatório); a soma tem de bater com `valor` (422 `RELATORIO_NAO_FECHA`) | `routes/index.ts:512` → `AsaasService.criar` |
| POST | `/api/v1/asaas/cobrancas/:id/sincronizar` | "Verificar": consulta o Asaas, atualiza o status e, se a cobrança foi paga, encerra a régua | `routes/index.ts:549` |
| POST | `/api/v1/asaas/cobrancas/:id/receber` `{data, valor?}` | "Baixar": recebimento em dinheiro no Asaas | `routes/index.ts:556` → `AsaasService.receber` |
| DELETE | `/api/v1/asaas/cobrancas/:id` | "Excluir": apaga a cobrança no Asaas e marca como cancelada | `routes/index.ts:563` → `AsaasService.excluir` |
| GET | `/api/v1/asaas/cobrancas/:id/nota` | Sugere as notas (estágio, CLT ou as duas) | `routes/index.ts:637` → `LegadoService.sugerirNotas` e `notasSugeridas` |
| POST | `/api/v1/asaas/cobrancas/:id/nota` | Agenda e autoriza a nota fiscal no Asaas, uma chamada por nota | `routes/index.ts:566` → `AsaasService.emitirNota` |
| POST | `/api/v1/asaas/notas/:id/pdf` | Busca o PDF da nota (tenta até cerca de 6 s) | `routes/index.ts:585` → `AsaasService.baixarNota` |
| GET | `/api/v1/empresas?q&pageSize=8` | Pesquisa de empresa em Contas a receber | `routes/index.ts:194` (permissão `empresas`) |
| GET | `/api/v1/asaas/regua?competencia=AAAA-MM` | Grupos, unidades, faturas e etapas | `routes/index.ts:475` → `ReguaService.listar` |
| POST | `/api/v1/asaas/regua/simular` `{competencia, data?}` | Lista o que a régua faria no dia, sem enviar nada | `routes/index.ts:478` → `ReguaService.simular` |
| GET | `/api/v1/asaas/regua/:id/relatorio?competencia` | Candidatos ativos ou desligados no mês | `routes/index.ts:481` → `ReguaService.relatorio` |
| POST | `/api/v1/asaas/regua/envios/:id` `{status: enviado\|escalar\|encaminhado}` | Registra uma etapa feita à mão | `routes/index.ts:488` → `ReguaService.registrarEnvio` |
| POST | `/api/v1/asaas/regua/:id/relatorio/email` `{competencia}` | Envia o e-mail "Relatorio cobrança" | `routes/index.ts:495` → `ReguaService.enviarRelatorio` |
| POST | `/api/v1/asaas/regua/:id/comprovante` `{data}` | Registra o comprovante e suspende a régua | `routes/index.ts:502` |
| POST | `/api/v1/asaas/regua/:id/comprovante/validar` | Valida o comprovante e marca como pago | `routes/index.ts:509` |
| GET | `/api/v1/procfy?de&ate&status&tipoData&sistema&page&pageSize` | Faturas antigas e `meta.totalReceber` | `routes/index.ts:698` → `LegadoService.procfy` |
| GET | `/api/v1/procfy/fatura/:id` | Detalhe da fatura com os candidatos | `routes/index.ts:695` → `LegadoService.procfyFatura` |
| GET | `/api/v1/procfy/excel?...` | Baixa `Faturas.xls` (tabela HTML) | `routes/index.ts:689` → `LegadoService.planilhaProcfy` |
| GET | `/api/v1/holerite?empresa&mes&ano&page&pageSize` | Empresas com contratados ativos no mês (`id_empresa`, `candidatos`, `estagiarios`) | `routes/index.ts` → `LegadoService.holerite` |
| GET | `/api/v1/holerite/empresas/:id?competencia=AAAA-MM` | Folha de estágio da empresa no mês, com lançamentos salvos e cálculo | `HoleriteService.folha` |
| PUT | `/api/v1/holerite/empresas/:id` `{competencia, itens[]}` | Grava os lançamentos (faltas, auxílio-transporte, acréscimos e descontos com descrição); o cálculo é refeito no servidor | `HoleriteService.salvar` |
| GET | `/api/v1/holerite/rescisoes?competencia=AAAA-MM&empresa?` | Estagiários desligados no mês com o acerto calculado (`itens[]`, `total`) | `HoleriteService.rescisoes` |
| GET | `/api/v1/holerite/rescisoes/:contratacao/pdf` | Recibo de rescisão de um estagiário (404 `SEM_RESCISAO` se não for desligamento de estágio válido) | `HoleriteService.rescisaoPdf` → `gerarRecibosRescisaoPdf` |
| GET | `/api/v1/holerite/empresas/:id/pdf?competencia&contratacao?` | PDF com um holerite por página (todos ou um estagiário) | `HoleriteService.pdf` → `gerarHoleritesPdf` (`lib/holerite.ts`) |

Rotas do backend que esta tela não chama: `POST /api/v1/asaas/cobrancas/:id/email` (reenvia a fatura), `POST /api/v1/asaas/notas/:id/cancelar` e `POST /api/v1/asaas/webhook`. O webhook é público, protegido pelo cabeçalho `asaas-access-token` comparado com `ASAAS_WEBHOOK_TOKEN`, atualiza o status e encerra a régua quando o pagamento chega.

## Dados

Tudo fica no Postgres. O MySQL do Lightsail não é lido nem gravado por estas telas.

Lidos (schema `dna_work`, cópia do sistema antigo):
- `empresa`: `razao_social`, `nome_fantasia`, `cnpj`, `datafechamento`, `tipo_empresa`, `matriz`, `sede`, `usa_asaas`, `email`, `email_financeiro`, `nome_financeiro`, os campos de endereço e `id_asaas`
- `conratacaovaga` (com esse nome mesmo): `data_contratacao`, `datainicio`, `data_demicao` (texto `AAAA/MM/DD`), `id_candidato`, `id_vaga`
- `vaga` (`tipo_vaga`, `status`, `salario`, `comparador`, `cargo`), `vaga_valores`, `faturamento_empresa`, `candidato`, `modalidade_vaga`
- `fatura` (`mes`, `ano`, `status_fatura` 0/null = aberta, 1 = paga/faturada, 2 = parcial no Faturamento e cancelada no Procfy, `valor_final` em texto, `vencimento_fatura`, `data_pg`, `forma_pg`, `parcela`, `tipo_fatura`, `tipo_cobranca`, `id_asaas`) e `fatura_contratacao` (opcional: o código confere com `to_regclass`)
- `emailsvinculo`, `emails` e `servidor_email`: modelos de e-mail "Geração de cobrança Asaas" e "Relatorio cobrança"

Lidos (schema `public`): `valor_empresas` (`est_status`, `est_mensal`, `est_rs`, `clt_status`, `clt_valor`, `clt_modelo`). É o preço do contrato, editado nas telas de Empresa e Grupos (`frontend/src/components/cobranca-empresa.tsx`).

Gravados:
- `dna_work.cobranca_asaas`: INSERT ao criar uma cobrança e UPDATE de `status`, `situacao`, `data_pagamento`, `valor_liquido` e `url_pagamento` (`asaas.service.ts:177`, `:347`)
- `dna_work.nota_asaas`: INSERT ao emitir a nota e UPDATE de `status` e `pdf_url`
- `dna_work.empresa.id_asaas`: gravado quando o cliente é criado no Asaas (`asaas.service.ts:417`)
- `dna_work.fatura.id_asaas`: gravado em "Gerar boletos do mês" (`asaas.service.ts:154`)
- `dna_work.faturamento_relatorio_editado` (criada em tempo de execução por `garantirEditados`, `CREATE TABLE IF NOT EXISTS`; só no Postgres do sistema, nada no Lightsail): `id_empresa`, `mes`, `ano` (chave), `itens` (jsonb com nome, cargo, modalidade, inicio, situacao, valor) e `atualizado_em`. O salvo vale na frente do calculado na lista do Faturamento (valor e itens, com a marca "relatório editado"), no envio individual e em lote e na sugestão de nota. Não é apagado depois do envio.
- `dna_work.cobranca_email`: INSERT com `id = max(id)+1` depois de cada e-mail do faturamento. O envio só do relatório grava o texto `Relatório (sem boleto) M/AAAA` (`TEXTO_SO_RELATORIO`); o com boleto, `Relatório e boleto M/AAAA`. Qualquer texto que não seja o do relatório sozinho (inclusive os nulos e HTML do sistema antigo) conta como boleto enviado
- `dna_work.fatura_regua`, `dna_work.fatura_envio` e `dna_work.fatura_regua_log`: régua
- `dna_work.holerite_estagio` (gravada): folha de holerite de estágio por contratação e mês

Serviços externos:
- Asaas (`ASAAS_API_URL`, `ASAAS_API_KEY`): `/v3/customers`, `/v3/payments`, `/receiveInCash`, `/v3/invoices`, `/authorize`, `/cancel` e `/v3/finance/payment/statistics`
- Mailjet (`MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `MAILJET_FROM`, `MAILJET_FROM_NAME`). O e-mail de relatório e boleto do Faturamento usa um remetente fixo no código (`legado.service.ts`, em `enviarRelatorios`).
- Variáveis da régua: `REGUA_AGENDA`, `REGUA_ENVIO_REAL` e `REGUA_INICIO`. Webhook: `ASAAS_WEBHOOK_TOKEN`.
- "Procfy" é só o nome da tela. O código não chama nenhuma API do Procfy: a tela lê `dna_work.fatura`.

## Regras e comportamentos importantes

- **Unidade cobrada pelo CNPJ de outra** (2026-11-25): o campo "Cobrar pelo CNPJ de" (Empresas e Grupos) grava a unidade como filial da empresa que paga (`matriz`, `usa_asaas` 2, `tipo_empresa` 2, mesmo fechamento) e copia `faturamento_empresa` e `valor_empresas` que faltarem; assim ela entra no faturamento e no consolidado da matriz como as filiais antigas. Empresa sem CNPJ só se cadastra assim.
- **Empresa inativa fora do faturamento** (2026-11-30): a lista de Faturamento (e o "todas" de "Enviar relatório e boleto") e "Gerar boletos do mês" só pegam empresas com `status` 1. Antes, a Distribuidora Pomini (inativa, R$ 165,00 em 11/2026) entrava. O relatório da empresa continua abrindo.
- **Foto do relatório na cobrança** (2026-11-30): ao gerar a cobrança, o sistema guarda as linhas do relatório do mês (colaborador, cargo, modalidade, início, situação, valor, e unidade no consolidado) na coluna `itens` (jsonb) de `dna_work.cobranca_asaas`, já com as edições salvas. O portal das empresas lê essa coluna e mostra de onde vem o valor do boleto. Vale para "Enviar relatório e boleto" (`enviarRelatorios` → `boletoDoFaturamento`), para "Gerar boletos do mês" (`boletosDoMes`, só quando o total do relatório fecha com o `valor_final` da fatura) e para a rota avulsa, que aceita `itens` e recusa se a soma não bate com o valor. Cobranças anteriores ficam com `itens` nulo e o portal mostra só o resumo. Migração `20261130150000_cobranca_itens`.
- **Relatório consolidado e descrição com texto** (2026-11-19): em Contas a receber, a competência vem de "Faturamento M/AAAA" no começo da descrição, mesmo com texto depois ("Faturamento 10/2026 - Brito Confiança"). Antes só abria com a descrição exata. Se a descrição tem "consolidado", o relatório da empresa da cobrança (a matriz) junta as filiais cobradas por ela (`matriz` = id da matriz, `usa_asaas` 2, sede 10), com a coluna **Unidade** na tela, no CSV e no e-mail (`relatorioEmpresa(id, mes, ano, consolidado)`, `?consolidado=1` no GET/DELETE e `consolidado: true` no PUT/POST). O consolidado salvo sem enviar fica com a chave `<id>#consolidado` em `faturamento_relatorio_editado`, separado do relatório só da matriz (o da tela de Faturamento). Ex.: Confiança 10/2026, Loja 01 + Lojas 2, 3 e 4 = R$ 2.750,00; a Brito Confiança tem relatório próprio. `boletoDoFaturamento` e a coluna Envio da lista também reconhecem a descrição com texto depois; antes, enviar o relatório dessas cobranças criaria um boleto novo em vez de usar o aberto.
- **Voltar das fichas** (`VoltarLink`, `frontend/src/components/voltar.tsx`, regras em `frontend/src/lib/voltar.ts`): o link "←" do topo leva para a página de onde a pessoa veio (ex.: da ficha da empresa para a vaga, volta para a empresa; da consulta filtrada, volta com os filtros). O Shell guarda o caminho da aba no `sessionStorage` (`dnawork-caminho`) como pilha; formulários (`/novo`, `/nova`, `/editar`, `/gerar`) e a própria ficha não são destino. Aberta direto, sem histórico, o link vai para a lista padrão da seção. Teste: `frontend/test/voltar.test.ts`.
- **Pesquisa inteligente**: o campo Empresa (Faturamento e Holerite, `EmpresaField`) aceita palavras em qualquer ordem, sem acento, e pedaço do CNPJ. No servidor, cada palavra digitada precisa aparecer, em qualquer ordem e sem diferenciar acento e maiúscula; uma palavra só de números (ou um documento com pontuação) vale contra os dígitos do documento (`condicaoPorPalavras`/`palavrasDaBusca` em `backend/src/lib/busca-texto.ts`, sem a extensão unaccent). Na tela, o campo é o `BuscaInteligente` (`frontend/src/components/busca-inteligente.tsx`): a partir de 2 letras mostra até 6 sugestões do próprio sistema (`frontend/src/lib/sugestoes.ts`), navegáveis com ↑/↓ e Enter; Enter sem sugestão marcada (ou "Pesquisar … na lista") faz a busca normal. O histórico do navegador fica desligado (`autoComplete="off"` no campo e no formulário). As sugestões vêm da lista de Empresas (`sugerirEmpresas` sem link): sem a página `empresas`, ficam vazias e vale só a busca normal. Contas a receber e Régua filtram a lista já carregada com `combinaBusca` (cada palavra, qualquer ordem, sem acento; a Régua acha também o CNPJ só com dígitos), sem histórico do navegador.
- **Contas a receber — totais e lote:** cartões Recebido (cobranças pagas), A receber (abertas) e Total do período (sem canceladas, com % recebido), calculados na tela sobre a lista filtrada; o rodapé da tabela repete recebido e em aberto. Toda linha tem caixa de seleção e o cabeçalho marca todas as visíveis ("Selecionar todas (N)"). Com seleção, "Escolher ação" abre uma janela com três ações em lote, cada uma mostrando quantas selecionadas alcança: **Enviar relatório e boleto** (só a pagar sem envio, mesmo fluxo de antes, `POST /api/v1/faturamento/relatorios`), **Emitir nota fiscal** (pede confirmação; para cada cobrança sem nota, `GET …/cobrancas/:id/nota` e emite as notas sugeridas com `POST …/cobrancas/:id/nota`; sugestão "padrao" — sem contrato no mês — é pulada e listada para emitir pela linha) e **Verificar no Asaas** (`POST …/cobrancas/:id/sincronizar` em todas não canceladas). Barra de progresso e resumo no fim.
- **Pesquisar sempre tem efeito:** com os mesmos filtros, recarrega a lista (`refetch`, ou a chave `rodada` no Financeiro); o botão mostra "Pesquisando…" com ícone girando enquanto carrega. Todo botão do sistema afunda e muda o tom ao ser pressionado (`index.css`, `.app-canvas button:active`).
Permissões (`backend/src/lib/paginas.ts:28-56`; o hook fica em `app.ts:163`). O administrador passa em tudo. Os outros usuários precisam do id da página:
- `/api/v1/asaas/regua*` precisa de `regua`. O resto de `/api/v1/asaas*` precisa de `contas` ou `faturamento`.
- `GET /api/v1/faturamento/relatorio` aceita `faturamento` ou `contas`. Já `POST /api/v1/faturamento/relatorios` não casa com esse prefixo (o código compara com o prefixo seguido de `/`), cai em `/api/v1/faturamento` e exige `faturamento`.
- `/api/v1/procfy` precisa de `procfy` e `/api/v1/holerite` de `holerite`.
- A pesquisa de empresa em Contas a receber chama `/api/v1/empresas`, que exige `empresas`.

Faturamento (`legado.service.ts:98`)
- Entram só empresas com `sede = '10'` e `usa_asaas` igual a 1 ou 2. A empresa precisa de valor maior que 0.
- Situação da vaga (`VAGA_FATURAVEL`, `legado.service.ts`): contratação **ativa** (`conratacaovaga.status = 1`) entra sempre, qualquer que seja o `status` da vaga. Contratação **encerrada com rescisão** (`status = 2`, `data_demicao` válida e diferente de `data_contratacao`) também entra com qualquer vaga, mas só até o mês da rescisão (cobra uma vez e para; o filtro de datas cuida disso). **Desistência** (a pessoa não chegou a trabalhar) é gravada como `status = 2` com `data_demicao = data_contratacao` e não fatura nunca. As outras só entram com a vaga fora de 0, 3, 4, 5 e 6 (regra do sistema antigo). Motivo: contratação feita no sistema antigo deixa a vaga "aberta" (0), e vaga cancelada (6) depois da contratação tirava da cobrança quem continuava trabalhando (casos 2499, 2500 e 2514, out/2026; 2501 e 2504 eram desistência e foram encerradas assim em 18/11/2026). Vale para a lista e para o Relatório.
- O período depende de `datafechamento` (dia 10, 20 ou 30) e é montado por `periodo()`. As datas são texto `AAAA/MM/DD` comparado como string.
- Valor por contratação (`VALOR_CONTRATO`, linha 61): se `public.valor_empresas` estiver conferido (`est_status`/`clt_status = 'ok'`), estágio = mensal + taxa de R&S no mês da contratação, e CLT = percentual do salário ou valor fixo, só no mês da contratação. Sem preço conferido, vale o cálculo antigo (`VALOR_LEGADO`, linha 42) com `vaga_valores` e `faturamento_empresa`.
- Filtro de status: "3" = tudo que não está faturado (padrão da tela), "0" = aberta, "1" = faturado e "2" = parcial. O status vem de `max(status_fatura)` em `dna_work.fatura` do mês.
- "Matriz (Sem candidatos)": matrizes de filiais com `usa_asaas = 2` que não aparecem na lista.
- A paginação é feita em memória, depois da consulta inteira. `pageSize` vai até 100.
- "Selecionar todas" busca as páginas 1 e 2 com 100 itens cada. Passando de 200 empresas, o resto fica de fora (o mesmo vale para `todas: true` no backend).
- O envio vai uma empresa por requisição e mostra uma barra de progresso.
- **Dois passos** (2026-12-02): criar o boleto no Asaas já emite a nota fiscal (`criar` → `notaAutomatica`). Por isso o Faturamento separa "Enviar relatório" (`modo: "relatorio"`: e-mail "Relatório de faturamento DNA Work M/AAAA", sem link, dizendo que o boleto vem depois; não chama o Asaas) de "Gerar boleto e nota" (`modo: "boleto"`, com confirmação na tela). No painel "Relatório" do Faturamento (`emDuasEtapas`) os botões são "Enviar só o relatório" e "Gerar boleto e nota", com as linhas da tela. Em Contas a receber o painel e o lote continuam no modo padrão `boleto` (o boleto já existe e é reaproveitado). O corpo do e-mail sai de `emailDoRelatorio`.
- `enviarRelatorios`, para cada empresa: pega o primeiro e-mail de `email_financeiro`/`email` (sem e-mail é falha). Total menor ou igual a 0 é falha. Pula a empresa (`jaEnviado`) no modo `relatorio` se já houve qualquer envio no mês, e no modo `boleto` se já houve envio que não foi só o relatório; o relatório enviado antes não impede o boleto. O boleto vem de `boletoDoFaturamento`, que reaproveita a cobrança aberta com a descrição `Faturamento M/AAAA` ou cria uma (forma BOLETO, sem e-mail do Asaas). O vencimento é o dia 10 do mês seguinte (`vencimentoDia10`). Sem as chaves do Mailjet, o boleto é criado e a resposta volta como falha. Depois do e-mail, grava `cobranca_email`.
- Com `itens` e uma empresa só, as linhas editadas no painel substituem as calculadas (o total é recalculado). Sem `itens` (envio em lote), vale o relatório salvo sem enviar, se houver.

Contas a receber (`ContasReceberPage.tsx`)
- A lista traz no máximo 200 cobranças por vencimento entre De e Até (`asaas.service.ts:86`). O padrão é o mês atual.
- A pesquisa de empresa filtra a tabela no navegador (linhas 92-100). Com a empresa escolhida, mostra só ela. Digitando 2 letras ou mais, filtra pelo nome; com 3 dígitos ou mais, também pelo CNPJ. As entidades HTML (`&amp;`) são limpas.
- "Gerar cobrança" só fica ativo com uma empresa escolhida. O valor aceita "1.500,00" e precisa ser maior que 0. A descrição precisa de 3 a 200 caracteres (zod). O backend cria ou atualiza o cliente no Asaas (`garantirCliente`), cria a cobrança e manda o modelo "Geração de cobrança Asaas". Se o e-mail falhar, a cobrança fica e a tela avisa.
- "Enviar relatório" e o envio em lote só valem para cobranças `aberta`, sem envio e com a descrição exatamente `Faturamento M/AAAA`. A coluna de envio (`envio` em `listar`) ignora o e-mail só do relatório, que ainda não levou o boleto. Esse envio chama `/api/v1/faturamento/relatorios`, que reaproveita o boleto existente.
- "Excluir" não pede confirmação e apaga a cobrança no Asaas.
- "Baixar" usa `receiveInCash` com o valor cheio e não encerra a régua diretamente: só "Verificar" e o webhook chamam `encerrarPorCobrancaId`/`encerrarPorPaymentId`.
- Nota fiscal (`nota-fiscal.ts`): estágio sai com o código 03158 e ISS 5% ("Administração de estagiários"). CLT sai com 06475 e ISS 5% ("Recrutamento e Seleção"). Uma cobrança mista gera duas notas, divididas proporcionalmente em centavos. Um código fora do mapa `ID_SERVICO` dá erro 422. Se a emissão parar no meio, a tela mantém só as notas que faltam.
- `situacao`: `RECEIVED`, `CONFIRMED` e `RECEIVED_IN_CASH` viram "paga". `DELETED` e `REFUNDED` viram "cancelada". O resto fica "aberta".

Régua (`regua.service.ts` e `lib/regua.ts`)
- Etapas (`lib/regua.ts:15`): relatório (1º dia útil), aviso (dia 5), lembrete (9), vencimento (marco, data real), 1ª a 4ª cobrança (11, 15, 20 e 25) e encaminhar (26). Datas que caem em fim de semana ou feriado nacional passam para o dia útil seguinte.
- A régua lê `cobranca_asaas` com vencimento no mês da competência e que não está cancelada. Filiais entram no grupo da matriz (`agruparRegua`).
- Os botões de ação só aparecem quando a fatura está gravada em `fatura_regua` (`persistida`). A gravação (`materializar`, linha 367) só acontece em `executarReal`, chamado pela agenda diária quando `REGUA_AGENDA=1` e `REGUA_ENVIO_REAL=1`. Sem isso a tela mostra só as etapas "Prevista".
- Status pago bloqueia o registro de envio (409). Suspenso (comprovante registrado) também bloqueia até a validação. "Encaminhar" muda a fatura para `encaminhado`.
- "Simular o dia" não grava nem envia nada. Ignora as empresas em `BLOQUEIOS` (`regua-bloqueio.ts`) e as etapas anteriores a `REGUA_INICIO` (padrão 2026-11-10).

Relatório Procfy (`legado.service.ts:428`)
- `sistema=disc` devolve uma lista vazia (linha 431). Não há integração DISC.
- Com "Tipo data = Pagamento", o status é forçado para "1" (paga) no front e no back.
- Subfaturas ficam de fora. Uma fatura "Aberta" com vencimento passado aparece como "Vencido" em vermelho (cálculo só no front).
- O Excel usa os mesmos filtros, sem paginação, com até 5000 linhas.

Holerite:
- Lista (`LegadoService.holerite`): contratados ativos em algum dia do mês — `datainicio` antes do dia 1 do mês seguinte e sem demissão ou demitidos a partir do dia 1 do mês (datas `AAAA/MM/DD`, como no sistema antigo). Conta todos e, à parte, os de estágio (modalidade da vaga com "estágio").
- Folha (`backend/src/services/holerite.service.ts`, cálculo em `backend/src/lib/holerite.ts`): só estágio. Contratações da empresa (`vaga.id_empresa`) com modalidade de estágio e pelo menos um dia no mês. Bolsa = `vaga.salario` ÷ dias corridos do mês × dias contratado no mês (do início ou dia 1 até a demissão ou o último dia; mês cheio = bolsa inteira), como no sistema antigo. Cada falta desconta um dia de bolsa (no máximo os dias trabalhados). Líquido = bolsa + auxílio-transporte + outros acréscimos − faltas − outros descontos. Sem INSS, IRRF ou FGTS. CLT fica fora (aviso na tela): a folha CLT do sistema antigo (INSS, IRRF, FGTS, ponto, hora extra, adiantamentos, férias) não foi migrada.
- Rescisão de estágio (`calcularRescisaoEstagio` em `backend/src/lib/holerite.ts`, lista em `HoleriteService.rescisoes`): **dias trabalhados** = bolsa ÷ 30 × dias do mês do desligamento (do dia 1, ou do início se entrou no mesmo mês, até o desligamento; mês cheio = 30, no máximo 30); **férias proporcionais** = bolsa ÷ 12 × meses; total = soma. Os meses contam a partir da data de início (nem sempre dia 1): meses fechados (de `início + n meses` até o dia anterior; início no dia 31 usa o último dia do mês curto) mais 1 se sobrar qualquer dia. Ex.: bolsa R$ 1.300 e início 01/01 → saída 30/03 ou 31/03 = 30 dias e 3 meses = R$ 1.300,00 + R$ 325,00 = R$ 1.625,00; saída 15/03 = 15 dias (R$ 650,00) + 3/12. Entra só estágio com `data_demicao` no mês e diferente de `datainicio` (desistência fica de fora; o Faturamento compara com `data_contratacao`, então os dois podem discordar numa contratação lançada depois do início); bolsa = `vaga.salario`. Calculado na hora, não grava nada nem precisa de migração.
- Gravação em `dna_work.holerite_estagio` (migration `20261113150000_holerite_estagio`): um registro por `(id_contratacao, competencia)`, com lançamentos, cálculo e `atualizado_por` (e-mail de quem salvou). Sem a tabela, ler mostra a folha sem lançamentos e salvar responde 503 `MIGRACAO_PENDENTE`. Lançar para contratação fora da folha do mês → 422 `FORA_DA_FOLHA`.

## Cuidados ao mudar

- `RelatorioEmpresaPainel` e `POST /api/v1/faturamento/relatorios` são usados em Faturamento e em Contas a receber. Mudar o formato da resposta (`enviados`, `boletos`, `pulados`, `falhas`) quebra as mensagens das duas telas.
- A descrição `Faturamento M/AAAA` serve de chave em vários lugares: `boletoDoFaturamento`, a coluna `envio` de `listar`, a sugestão de nota (`routes/index.ts:641`) e `competencia()` no front. Mudar o texto quebra a ligação entre cobrança, e-mail enviado e relatório.
- Risco de boleto duplicado: "Gerar boletos do mês" (`boletosDoMes`) só olha `dna_work.fatura.id_asaas`, não `cobranca_asaas`. Se a empresa já recebeu o boleto por "Enviar relatório e boleto", pode sair um segundo boleto.
- `VALOR_CONTRATO` e os filtros de período estão repetidos em `faturamento` e `relatorioEmpresa`. Mude os dois juntos, senão a lista e o relatório passam a discordar.
- `public.valor_empresas`, editado em Empresas e Grupos, muda o valor faturado.
- A ordem de `REGRAS_API` em `paginas.ts` importa: vale o primeiro prefixo que casa. Um usuário só com `contas` não consegue pesquisar empresa nem enviar relatório pela tela de Contas a receber (403).
- `cobranca_email` recebe o id por `max(id)+1`, sem sequência. Envios simultâneos podem colidir.
- `ASAAS_API_KEY` vazia faz as rotas do Asaas devolverem 503. O cartão "Asaas" do Faturamento mostra "indisponível" em vez de erro.
- Excluir, Baixar e emitir nota agem de verdade no Asaas e na prefeitura. Não teste em produção.
- `meta.conferencia` (faturas antigas em aberto) é calculada no backend, mas a tela não mostra.
- Folha mensal e rescisão andam juntas: no mês do desligamento (com recibo válido, `bolsa_no_recibo` em `calcularHolerite`) a folha zera a bolsa e as faltas (campo de faltas desligado; PDF mostra "no recibo de rescisão") e mantém auxílio-transporte, acréscimos e descontos. A bolsa do mês sai só no recibo. Desistência continua na folha normal. Mudar a regra de um exige mudar o outro.
- Os filtros de Faturamento, Procfy e Holerite ficam no estado da tela, não na URL. No Faturamento, a situação é lida à parte de `lerFiltros`: "Todas" manda `status=` vazio (o backend aceita todas), sem cair no "3" inicial.
- Visual: as tabelas usam `.data-table` dentro de `Card` (`p-0`), estados com `Skeleton`, `Alerta` e `Empty` (diferencia "nada no mês" de "nada com esses filtros"). Use só classes com remapeamento nos dois temas (`index.css`).

## Como testar

- Faturamento: abra `/financeiro/faturamento`, troque mês, ano e situação e clique em Pesquisar; "Limpar filtros" volta os campos ao mês atual. Abra "Relatório" de uma empresa. Não use "Enviar relatório", "Gerar boleto e nota" nem "Gerar boletos do mês" fora de um ambiente com Asaas sandbox (`ASAAS_API_URL`). Para ver a tela sem risco, rode a dupla `api-local`/`web-local` de `.claude/launch.json` (portas 3336/5175), que sobe a API com `ASAAS_API_KEY`, `MAILJET_API_KEY` e `MAILJET_SECRET_KEY` vazias.
- Contas a receber: digite parte do nome ou do CNPJ e confira se a tabela filtra. Escolha a empresa na lista, confira "A lista abaixo mostra só ela" e use "Limpar e ver todas". Troque De, Até e Status.
- Régua: escolha a competência, use os filtros de situação e a busca, abra um grupo ("Ver faturas"), "Ver candidatos da fatura" e "Simular o dia". Os botões das etapas ficam desligados enquanto uma ação está sendo gravada.
- Procfy: troque o tipo de data (o Status some com "Pagamento"), abra "Detalhes" e use "Gerar excel".
- Holerite: abra `/financeiro/holerite`, clique "Lançar folha" numa empresa com estagiários, lance faltas e auxílio-transporte, salve e gere o PDF de um e de todos. Aba "Rescisões": escolha o mês do desligamento, confira os valores separados e o total e abra "Recibo PDF". Teste: `backend/test/holerite.test.ts` (dias no mês, bolsa proporcional, faltas, lançamentos, rescisão e PDFs).
- Testes automáticos: `backend/test/regua.test.ts` cobre agrupamento, datas, feriados, suspensão, simulação, reserva, consolidação, início e agenda. `backend/test/money.test.ts` cobre `parseMoney`. `backend/test/faturamento-envio.test.ts` cobre os dois passos do envio (relatório sem Asaas, boleto depois, sem repetir) e `emailDoRelatorio`. Não foram encontrados testes de `LegadoService.faturamento`, `AsaasService`, `nota-fiscal.ts` nem das telas.
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend` e `npm run agentes:conferir`.
