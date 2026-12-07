# Agente — Termos e documentos

> Última revisão: 2026-12-07 (TCE sempre ligado a uma contratação: gerado pelo candidato, usa a contratação ativa dele na empresa ou lança uma na vaga escolhida, como o "Gerar TCE" da contratação; os TCEs antigos sem contratação foram ligados); 2026-12-04 (anexar o termo assinado em papel: o TCE fica assinado e "Baixar termo assinado" abre o arquivo; termo cancelado não aceita); 2026-12-02 (botão "Desfazer contrato": cancela o TCE na ZapSign e desfaz a contratação sem rescisão; chip "Cancelado" na lista); 2026-11-30 (confirmações em modal da página, sem window.confirm); 2026-11-26 (sem o botão "Corrigir PDFs antigos" e a rota `refazer-pdfs`; TCE sem texto pela metade: jornada e outros campos longos quebram em 2 ou 3 linhas no Anexo I, endereços em 2 linhas na página 1 e a célula do aditivo em até 4 linhas)

## Para que serve

Gera o Termo de Compromisso de Estágio (TCE) em PDF a partir de um formulário (pré-preenchido por candidato, contratação, empresa e escola), deixa conferir, editar, excluir e enviar para assinatura na ZapSign, com e-mails pela Mailjet. A aba "Gerar documento" monta, sem gravar nada, o contrato de prestação de serviços (Modelo 1, .docx), o termo de adesão (Modelo 2, .docx) e a rescisão de estágio do ensino médio (PDF).

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
| --- | --- | --- | --- |
| `/termos` (menu "Consultar") | `TermosPage` | `frontend/src/pages/TermosPage.tsx` | `CabecalhoPagina` "Termos de estágio" com "Gerar TCE" (`/termos/gerar`) à direita; filtro por situação em `FiltroChips` (Todos, Gerado, Aguardando, Assinado, Recusado; contagem só no chip ativo) que grava `?status=`; tabela `data-table` (até 200, mais novos primeiro): estagiário (link para `/termos/:id`), empresa (`textoPlano`), situação, "Gerado em" (`criado_em`), assinaturas e ações Editar / Excluir / Abrir. A coluna "Assinaturas" é compacta: "2 de 4 assinaram" (signatário com `status = signed`) num `<details>` que, aberto, lista cada signatário com "Assinou" ou "Copiar link"; termo sem links mostra "Ainda não enviado". Abaixo de `lg` vira lista em blocos. |
| `/termos/gerar` (menu "Gerar TCE") | `GerarTcePage` → `GeradorTce` | `frontend/src/pages/TermosPage.tsx`, `frontend/src/components/gerador-tce.tsx` | Formulário do TCE em cinco blocos numerados na ordem do termo (empresa concedente, estagiário, responsável legal opcional, instituição de ensino, condições do estágio/Anexo I), cada um com a pesquisa de preenchimento automático no topo (empresa, candidato, escola e vaga de estágio). Painel lateral fixo com os campos principais preenchidos por bloco e o botão de gerar. Aceita `?contratacao=<id>` (botão "Gerar TCE" da ficha de contratação). |
| `/termos/documentos` (menu "Gerar documento") | `GerarDocumentoPage` (+ `GerarRescisaoMedio`) | `frontend/src/pages/GerarDocumentoPage.tsx`, `frontend/src/components/gerar-rescisao-medio.tsx` | Documento escolhido em `FiltroChips` no cabeçalho (Contrato de prestação de serviços = Modelo 1, Termo de adesão = Modelo 2, Rescisão de estágio do ensino médio), com uma frase do formato de cada um. Formulário em blocos (`Card` com título e frase, grade de 6 colunas) e rodapé fixo (`sticky`) com o erro de validação e o botão "Gerar contrato" / "Gerar termo de adesão" / "Gerar rescisão". Baixa o arquivo gerado. |
| `/termos/:id/editar` | `EditarTcePage` → `GeradorTce editarId` | `frontend/src/pages/TermosPage.tsx` | Mesmo formulário carregado com os dados salvos; salvar refaz o PDF. |
| `/termos/:id` | `TermoDetailPage` | `frontend/src/pages/TermoDetailPage.tsx` | `CabecalhoPagina` com o nome do estagiário, a empresa (`textoPlano`), selo da situação e as ações "Abrir contratação" (se houver `id_contratacao`) e "Editar dados" (se não assinado). Status "gerado": etapas (TCE gerado → Agora: enviar), prévia do PDF (iframe) à esquerda e painel à direita com os signatários e "Enviar para assinatura", "Enviar PDF por e-mail", "Pedir assinatura da escola" e, embaixo, "Ou assinar em papel" com "Baixar para assinar em papel" (`BotaoPapel`) e "Anexar termo assinado em papel" (`AnexarPapel`). Depois de enviado: card "Assinaturas" com "X de Y assinaram", cada signatário com selo (Assinou, Abriu o link, Recusou, Aguardando) e copiar/abrir link (só enquanto o termo não está assinado), "Baixar PDF assinado", "Reenviar e-mails de assinatura", "Pedir assinatura da escola", "Enviar PDF por e-mail" e, enquanto não está assinado, "Baixar para assinar em papel" e "Anexar termo assinado em papel". Assinado em papel: a frase vira "Assinado em papel; arquivo anexado em DD/MM/AAAA", o botão vira "Baixar termo assinado", aparece "Trocar arquivo assinado" e some "Reenviar e-mails de assinatura". |

Ids de permissão: `termos`, `termos-gerar`, `termos-documento` (`frontend/src/components/shell.tsx:30-34`, `:69-71`).

## Arquivos

Frontend
- `frontend/src/pages/TermosPage.tsx` (`TermosPage`, `GerarTcePage`, `EditarTcePage`)
- `frontend/src/pages/TermoDetailPage.tsx`
- `frontend/src/pages/GerarDocumentoPage.tsx`
- `frontend/src/components/gerador-tce.tsx` (formulário do TCE, validação de datas no cliente)
- `frontend/src/components/gerar-rescisao-medio.tsx`
- `frontend/src/lib/api.ts`, `frontend/src/lib/format.ts`

Backend
- Rotas: `backend/src/routes/index.ts:323-458` (`/termos`, `/tce`), `:881-886` (webhook ZapSign), `:892-904` (`guardarDocumentosDoTceCom`)
- Services: `backend/src/services/tce.service.ts`, `backend/src/services/termo.service.ts`
- Libs: `backend/src/lib/tce-pdf.ts` (preenche `templates/tce.pdf`), `tce-fields.ts` (lista de campos, apólice fixa, campos de data), `tce-candidato.ts` (pré-preenchimento e término do estágio), `escolas.ts`, `empresas-cadastro.ts`, `email-modelo.ts`, `mailjet.ts`, `zapsign.ts`, `documento-contrato.ts` (docx), `rescisao-medio-pdf.ts` (PDF com pdf-lib)
- Schemas: `backend/src/schemas/documento-contrato.ts` (`documentoSchema`, união por `modelo`)
- Repositório: `backend/src/repositories/candidato-documento.repository.ts` (`candidatoDoTce`, `gravarDocumentosDoTce`)
- Modelos de arquivo: `templates/tce.pdf` (raiz do repo; `tce-pdf.ts` procura em `./templates` e `../templates`), `backend/templates/modelo-1-contrato.docx`, `backend/templates/modelo-2-aderente.docx`
- Migrations: `prisma/migrations/20261022120000_termo_estagio`, `20261022140000_tce`, `20261109120000_candidato_documentos`

## API usada

| Método | Caminho | O que faz | Onde está no backend |
| --- | --- | --- | --- |
| GET | `/api/v1/termos?status=` | Lista TCEs (limite 200) | `routes/index.ts:323` → `TermoService.list` |
| GET | `/api/v1/termos/:id` | Detalhe (id UUID) | `:351` → `TermoService.get` |
| DELETE | `/api/v1/termos/:id` | Apaga TCE, payload e arquivo PDF | `:354` → `TceService.excluir` |
| GET | `/api/v1/tce/empresas` | Todas as empresas de `dna_work.empresa` (as mesmas da tela de Empresas; ativas primeiro), com endereço, bairro, cidade, UF, e-mail e responsável. Filtro no cliente por nome ou CNPJ com ou sem pontuação, 15 itens | `listEmpresasCadastro` (`lib/empresas-cadastro.ts`; sem a tabela, cai em `public.empresa`) |
| GET | `/api/v1/tce/escolas?q=` | Busca instituições (≥2 caracteres, máx. 15) | `:361` → `searchEscolas` |
| GET | `/api/v1/tce/vagas?q=` | Vagas de estágio abertas (`public.vaga`, `tipo_vaga = 1`) por cargo ou empresa (máx. 30), com os campos do Anexo I que cada uma preenche | `routes/index.ts` → `TceService.buscarVagasEstagio` → `vagaParaTce` (`lib/tce-candidato.ts`) |
| GET | `/api/v1/tce/candidatos?q=` | Busca candidato por nome, CPF ou empresa (máx. 20) | `:364` → `TceService.buscarCandidatos` |
| GET | `/api/v1/tce/candidatos/:id` | Pré-preenchimento a partir do candidato (e da contratação mais recente/ativa dele). `idContratacao` só vem quando a contratação é ativa; uma encerrada só preenche os dados | `:367` → `candidatoParaTce` |
| GET | `/api/v1/tce/contratacoes/:id` | Pré-preenchimento a partir de uma contratação | `:370` → `contratacaoParaTce` |
| POST | `/api/v1/tce/gerar` | Corpo com `empresa_id`, `id_contratacao?`, `id_candidato?`, `id_vaga?`, `escola_id?`, `concedente`, `campos`. Liga o termo a uma contratação (ver "TCE sempre com contratação"), gera PDF, grava `public.tces` e `dna_work.termo_estagio`, grava documentos do candidato | `:373` → `TceService.gerar` |
| GET | `/api/v1/tce/:id/dados` | Dados salvos para edição | `:406` → `TceService.dados` |
| PATCH | `/api/v1/tce/:id` | Salva edição, refaz PDF, volta status para `gerado` | `:409` → `TceService.atualizar` |
| GET | `/api/v1/tce/:id/pdf` | PDF do TCE (inline) | `:441` → `TceService.lerPdf` |
| POST | `/api/v1/tce/:id/assinado-papel` | Anexa o termo assinado a caneta: `{ arquivo: { nome, base64 } }`, PDF/JPG/PNG até 10 MB (limite do corpo 15 MB, 20 req/min). Devolve o termo | `routes/index.ts` → `TceService.anexarAssinadoPapel` |
| GET | `/api/v1/tce/:id/assinado-papel` | Abre o arquivo anexado (inline, `no-store`) | `routes/index.ts` → `TceService.lerAssinadoPapel` |
| GET | `/api/v1/tce/:id/pdf-papel` | PDF para imprimir e assinar a caneta (download `TCE-<nome>-assinatura-em-papel.pdf`). Não grava nada | `routes/index.ts` → `TceService.pdfParaPapel` → `paraAssinaturaEmPapel` + `partesDoTce` (`lib/tce-pdf.ts`) |
| POST | `/api/v1/tce/:id/enviar` | Cria documento na ZapSign e envia e-mails de assinatura | `:447` → `TceService.enviar` |
| POST | `/api/v1/tce/:id/email` | Manda o PDF anexo para estagiário, empresa e escola | `:450` → `enviarDocumento` |
| POST | `/api/v1/tce/:id/email-assinatura` | Reenvia e-mails com link de assinatura | `:453` → `enviarAssinaturas` |
| POST | `/api/v1/tce/:id/email-escola` | Pede assinatura (manual) à escola, cópia para documentos@ | `:456` → `enviarAssinaturaEscola` |
| GET | `/api/v1/tce/:id/desfazer` | Prévia do "Desfazer contrato": `{ contratacao: { id_contratacao, cargo, empresa, data_inicio } \| null, zapsign }`. Não grava nada | `routes/index.ts` → `TceService.previaDesfazer` |
| POST | `/api/v1/tce/:id/desfazer` | Corpo `{ id_contratacao: number \| null, motivo? }` (o `id_contratacao` da prévia). Exclui o documento na ZapSign, marca o termo `cancelado` e desfaz a contratação, sem rescisão | `routes/index.ts` → `TceService.desfazer` → `ContratacaoService.desfazerNo` |
| POST | `/api/v1/termos/documentos` | Gera e devolve o arquivo (docx ou PDF) para download | `:332` → `gerarDocumento` / `buildRescisaoMedioPdf` |
| GET | `/api/v1/termos/rescisao-medio?q=` | Busca estagiários de ensino médio (máx. 20) | `:326` → `TermoService.estagiariosMedio` |
| GET | `/api/v1/termos/rescisao-medio/:id` | Dados de uma contratação para preencher a rescisão | `:329` → `TermoService.estagiarioMedio` |
| GET | `/api/v1/empresas?pageSize=8&q=` | Busca de empresa em "Gerar documento" | ver agente de Empresas |
| POST | `/api/v1/zapsign/webhook` | Público. Atualiza `termo_estagio` pelo `token` | `:881` → `TermoService.receberWebhook` |

## Dados

Postgres:
- `dna_work.termo_estagio` (lida/gravada): `id` (UUID, igual ao `public.tces.id`), `id_contratacao` (opcional), `nome` ("TCE - <nome>"), `status` (`gerado`, `enviado`, `assinado`, `recusado`, `cancelado`), `zapsign_token`, `arquivo_assinado` (link da ZapSign ou, se assinado em papel, `/api/v1/tce/:id/assinado-papel`), `assinado_papel_arquivo`, `assinado_papel_tipo`, `assinado_papel_em`, `assinado_papel_por` (migration `20261204120000_tce_assinado_papel`), `signatarios` (jsonb: nome, email, status, url), `tce_id`, `candidato_nome`, `empresa_nome`, `criado_em`, `atualizado_em`. As colunas `id_candidato`/`id_empresa` existem mas não são preenchidas pelo gerador.
- `public.tces` (lida/gravada): `id`, `empresa_id`, `empresa_nome`, `candidato_nome`, `payload` (jsonb `{ campos, empresa }` — é a fonte da edição e do envio), `pdf_path` (nome do arquivo), `status` (sempre `generated`, não é usado na tela).
- `public.candidato_documentos` (gravada): upsert por `(id_candidato, tipo)` com tipos `cpf`, `rg`, `nascimento`, `endereco`, `matricula`, `responsavel`, `origem = 'tce'`, `tce_id`.
- `dna_work.empresa` (lida): empresas do gerador (`lib/empresas-cadastro.ts`). Antes vinha de `public.empresa` (cópia da Triagem), que não tem todas: empresa cadastrada não aparecia no TCE.
- `public.vaga` (lida): vagas de estágio abertas para a pesquisa do bloco 5 (`cargo`, `salario`, `beneficios`, `horario`, `jornada`, `atividades`, `empresa_id`).
- Somente leitura em `dna_work`: `candidato`, `conratacaovaga`, `empresa`, `vaga`, `instituicao`, `flex` (nível do curso), `rescisao_documento` (motivo/avaliação/resumo para a rescisão do médio), `emailsvinculo`, `emails`, `servidor_email` (modelos de e-mail).
- Arquivos: PDFs do TCE em disco, pasta `PDF_STORAGE_DIR` (o termo assinado em papel fica na mesma pasta, como `<id>-assinado-papel.<pdf|jpg|png>`); sem ela, `./data/tces` ou, se não for gravável, a pasta temporária do sistema (`tce.service.ts:483-497`).

Serviços externos:
- **ZapSign** (`ZAPSIGN_API_URL`, `ZAPSIGN_API_TOKEN`). No TCE não usa `user_token`/pasta (diferente da rescisão).
- **Mailjet** (`MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `MAILJET_FROM`, `MAILJET_FROM_NAME`). Modelos usados por descrição em `dna_work.emailsvinculo`: "Assinatura Digital Candidato", "Assinatura Digital Responsável Candidato", "Assinatura Digital Empresa", "Assinatura Digital Instituição de Ensino", "Assinatura manual instituição". Remetente vem de `servidor_email.remetente_jetmail` ou `MAILJET_FROM`.

"Gerar documento" (contrato, adesão, rescisão do médio) **não grava nada** no banco.

## Regras e comportamentos importantes

- **CNPJ da empresa sem CNPJ**: TCE (`getEmpresaCadastro`/`listEmpresasCadastro` e a contratação do TCE) e os termos usam `cnpjParaDocumento` (`backend/src/lib/cobranca-pela-matriz.ts`): o CNPJ da própria empresa ou, se ela não tiver, o da empresa que paga por ela (`matriz`). Razão social e endereço continuam os da unidade.
- **Pesquisa inteligente**: Gerar documento (empresa) usa a busca de Empresas, que aceita palavras em qualquer ordem e sem acento; a rescisão de ensino médio (`/api/v1/termos/rescisao-medio?q=`) e as buscas do gerador de TCE (vaga de estágio e candidato) também passaram a procurar cada palavra em qualquer ordem e sem acento, e número acha pedaço do CPF. No servidor, cada palavra digitada precisa aparecer, em qualquer ordem e sem diferenciar acento e maiúscula; uma palavra só de números (ou um documento com pontuação) vale contra os dígitos do documento (`condicaoPorPalavras`/`palavrasDaBusca` em `backend/src/lib/busca-texto.ts`, sem a extensão unaccent). A lista de empresas do TCE filtra no navegador com `combinaBusca`. Os campos têm o histórico do navegador desligado.
TCE (`tce.service.ts`):
- Cidade e data de emissão (`emissao_cidade_data`): a tela pede só a cidade ("Cidade de emissão"); o backend (`montar` → `emissaoComData` em `lib/tce-fields.ts`) tira qualquer data que venha no fim e põe sempre a data do dia em que o PDF é gerado ou salvo, por extenso e no fuso de São Paulo ("São Paulo, 12 de novembro de 2026"). Termos antigos com a data no texto mostram só a cidade ao editar; salvar de novo troca a data para o dia da edição.
- Carga horária é fixa: 6 horas por dia e 30 por semana (`CARGA_HORARIA_DIARIA`/`CARGA_HORARIA_SEMANAL` em `lib/tce-fields.ts`, repetidas em `FIXOS` no `gerador-tce.tsx`). Os campos são só leitura na tela; o backend sobrescreve ao gerar/salvar e o pré-preenchimento por candidato/contratação também usa esses valores.
- Pesquisa de vaga (bloco 5): ao escolher, preenche `jornada` (texto do horário da vaga, senão `vaga.jornada`), `bolsa` (salário em R$, se maior que zero), `beneficios` e `plano_atividades` (`vaga.atividades`); só os que a vaga tem. Se a empresa concedente ainda não foi escolhida, preenche com a empresa da vaga (mesmo id de `public.empresa`); se já houver outra, mantém a concedente escolhida e aceita a vaga de outra empresa sem aviso.
- Apólice de seguro é fixa (`APOLICE_SEGURO` em `lib/tce-fields.ts`, repetida como `APOLICE` em `gerador-tce.tsx`); o campo é somente leitura e o backend sempre sobrescreve.
- Só os campos de `MANUAL_FIELDS` são aceitos; o resto do corpo é ignorado (`routes/index.ts:395` e `:431`).
- Validações no servidor (`montar`, `:218-259`): nome obrigatório (422 `NOME_OBRIGATORIO`), razão social da concedente obrigatória (422 `EMPRESA_OBRIGATORIA`), término ≥ início, no máximo 730 dias (422 `ESTAGIO_MAIS_DE_2_ANOS`), datas válidas em `AAAA-MM-DD` (gravadas no PDF como `DD/MM/AAAA`).
- No cliente (`gerador-tce.tsx:94-104`) há a mesma trava de 2 anos e mais uma: o término não passa do término dos estudos do candidato (`terminoEstudo`), que **só é checada no frontend**.
- Para gerar, `empresa_id` (id de `dna_work.empresa`, texto — empresas antigas não têm UUID) é obrigatório; o botão fica desabilitado sem empresa escolhida. Na edição, a empresa é opcional.
- O frontend não envia `escola_id`; os dados da escola vão preenchidos nos `campos` (escolha na busca copia `escola.campos`).
- Signatários (`signatariosDe`, `:510-522`): estagiário; responsável (se `email_responsavel` diferente do do estagiário); empresa (representante ou razão social); escola (se tiver e-mail).
- Enviar (`enviar`, `:315-366`): só com status `gerado` (409 `TERMO_JA_ENVIADO`); estagiário e empresa precisam de e-mail (422 `EMAIL_AUSENTE`); status vira `enviado` e guarda token e links. Se a Mailjet não estiver configurada, o envio à ZapSign vale e a resposta traz `email_enviado: false`; outro erro de e-mail vira 502 `EMAIL_ASSINATURA` (o TCE já ficou enviado).
- Editar: bloqueado se `assinado` (GET dados) ou `assinado`/`cancelado` (PATCH) → 409 `TERMO_BLOQUEADO`. Salvar refaz o PDF no mesmo arquivo, zera `zapsign_token` e volta para `gerado` — o documento antigo na ZapSign não é cancelado (não encontrado código para isso).
- **Texto que cabe no PDF** (`fillTceTemplate`, `lib/tce-pdf.ts`): antes cada campo saía com letra fixa (8 pt; 9 no plano) e o que não cabia era cortado (nome/endereço da escola, jornada) ou passava da borda (tabela do aditivo). Agora:
  - campos de uma linha: `blocoQueCabe` escolhe o jeito de escrever sem cortar. Fica numa linha enquanto a letra fica com 7 pt ou mais; se não, quebra em mais linhas (ficando com o menor número de linhas em que a letra fica com 6,5 pt ou mais; senão, com a maior letra possível, mínimo 5,5 pt). Só se nem assim couber, a última linha termina em "...". O espaço de cada campo vem de `espacoDoCampo`:
    - Anexo I (página 7, condições do estágio): até 3 linhas, centradas na altura do rótulo, cada uma com a sua linha embaixo (`ANEXO1`: até 13 pt acima e 9,5 pt abaixo da linha de base, entrelinha 1,3). As linhas do Anexo I ficam a 19 pt uma da outra e o texto ocupa uns 6 pt, então o bloco não encosta nas linhas vizinhas. A jornada da vaga (até 235 letras nos TCEs gravados) cabe inteira.
    - Página 1 (concedente, estagiário, responsável, escola): o rótulo do campo de baixo fica colado na caixa, então só cabem 2 linhas dentro da própria caixa (letra pequena, por volta de 6 pt). Endereços longos da escola e do estagiário saíam cortados.
    - Nunca quebram (`SEMPRE_UMA_LINHA`): `emissao_cidade_data`, `data_termo_aditivo` e `seguro_apolice` (fixa; logo abaixo vem o texto do recesso). Esses continuam com `tamanhoQueCabe`.
    - Campo quebrado fica vazio no formulário e o texto é desenhado por `desenharBloco` depois do `flatten`; o tamanho dele em `tamanhosDoTce` fica o padrão, para o alinhamento do Anexo I continuar igual. Campo numa linha usa o tamanho calculado (`tamanhoDoCampo`) na linha de baixo e no alinhamento.
  - plano de atividades (Anexo II, página 8): `medidasDoPlano` faz o quadro crescer para baixo a partir do topo do modelo (`PLANO`: x 49, topo 636, largura 503) até caber o texto, no máximo até y = 90; só se nem assim couber, a letra desce de 9 pt até 5,5 pt. A moldura desenhada (`cobrirTextoDoModelo`) acompanha a altura.
  - tabela do Termo Aditivo (Anexo III, página 9, coluna "Novo valor", 146 pt): `escrever` diminui a letra até 6,5 pt numa linha; se não couber, usa `blocoQueCabe` e quebra em até 4 linhas centradas dentro da célula (21,2 pt de altura, `CELULA`; letra até 4,5 pt). Antes eram só 2 linhas e a segunda passava da borda da tabela com o fim cortado. A carga semanal só ganha " horas" quando vem só o número (antes saía "30 horas horas").
  - Para medir, quebra de linha num campo de uma linha vira espaço (como o pdf-lib faz ao escrever) e `forPdf` troca por espaço os controles invisíveis U+007F a U+009F, que a Helvetica não tem; se ainda assim a medição falhar, fica o tamanho padrão. Sem isso, a jornada em várias linhas (vinda da vaga) dava "Erro interno" ao gerar ou salvar o TCE.
  - Os tamanhos ficam em variáveis do módulo (`tamanhosDoTce`, `alturaDoPlano`) calculadas e usadas sem `await` no meio; não colocar `await` entre o cálculo e o `doc.save()`.
- **Assinatura em papel** (`pdfParaPapel`): é uma opção a mais, ao lado da ZapSign, e não muda nada do fluxo digital. Pega o PDF guardado do TCE e, na hora, acrescenta na página 6 (assinaturas), embaixo de cada linha, o nome em negrito, o documento (CNPJ da concedente, CPF do estagiário e do responsável, CNPJ/INEP da escola) e "Data: ____/____/________"; nome longo diminui até 6 pt e depois é cortado com "...". Responsável legal só aparece se `nome_responsavel` estiver preenchido. Também cobre de branco o rodapé "ZapSign … Documento assinado eletronicamente" que vem desenhado no próprio `templates/tce.pdf` (página 8): o texto continua no arquivo, só não aparece impresso. Não grava arquivo, não muda o status nem os signatários; o botão aparece com status `gerado` e, depois de enviado, enquanto não está `assinado`. As posições (`PAGINA_ASSINATURAS`, `COLUNAS`, `BASE_LINHA_*`) valem para o modelo atual: trocar o `tce.pdf` exige conferir de novo.
- Não há botão para refazer os PDFs antigos (existiu "Corrigir PDFs antigos" e foi retirado): um TCE gerado antes de uma mudança de layout só muda se for editado e salvo de novo.
- **Desfazer contrato** (`TceService.desfazer`; botão "Desfazer contrato" no painel do TCE gerado e na linha de botões do TCE enviado, só quando o status não é `assinado` nem `cancelado`): para quando o estagiário não chegou a começar e o TCE não foi concluído (ex.: escola não assinou). Não gera rescisão.
  - O modal (`ModalDesfazer` em `TermoDetailPage.tsx`) chama primeiro a prévia e mostra a contratação que será desfeita; motivo opcional (até 400 letras) vai para o movimento do processo seletivo.
  - Contratação do termo (`contratacaoDoTermo`): a de `termo_estagio.id_contratacao`, se ativa; se o termo não tiver (gerado a partir do candidato), o candidato vem de `candidato_documentos.tce_id` ou do CPF do payload e vale a contratação ativa dele na empresa do termo (`public.tces.empresa_id`); se não houver nessa empresa, a única contratação ativa dele; senão nenhuma (só cancela o termo).
  - O POST refaz essa busca e recusa (409 `CONTRATACAO_MUDOU`) se não bater com o `id_contratacao` da prévia. Termo `assinado` → 409 `TERMO_ASSINADO` (use a rescisão); já `cancelado` → 409 `TERMO_CANCELADO`.
  - Ordem: com `zapsign_token`, `excluirDocumentoZapSign` (DELETE `/api/v1/docs/{token}/`; 404 conta como excluído) vem antes; se a ZapSign recusar → 502 `ZAPSIGN_RECUSOU` e nada muda. Depois, numa transação: `ContratacaoService.desfazerNo` (ver agente de Contratações) e `termo_estagio.status = 'cancelado'`, ligando o termo à contratação desfeita (`id_contratacao`) quando estava vazio. Repetir depois de uma falha no banco é seguro.
  - Termo cancelado: some "Editar dados", os links de assinatura e os botões de reenvio; aparece o aviso de termo cancelado. A lista ganhou o chip "Cancelado".
- **Anexar o termo assinado em papel** (`anexarAssinadoPapel`): aceita PDF, JPG ou PNG até 10 MB, conferidos pelos bytes (`detectarTipo` de `lib/curriculo/arquivo.ts`); outro tipo → 422 `TIPO_NAO_ACEITO`, grande → 413 `ARQUIVO_GRANDE`. Grava o arquivo, põe `status = 'assinado'`, `arquivo_assinado = /api/v1/tce/:id/assinado-papel`, todos os signatários com `status = signed` e quem anexou (`assinado_papel_por`, e-mail da sessão). Pode ser feito com o termo gerado, enviado ou recusado (cancelado → 409 `TERMO_CANCELADO`, porque o contrato foi desfeito), e trocar o arquivo depois (o anterior é apagado). Termo já assinado pela ZapSign (sem `assinado_papel_em`) → 409 `TERMO_JA_ASSINADO`. O documento na ZapSign, se existir, não é cancelado; o webhook ignora termos com `assinado_papel_em` (o papel vale). "Pedir assinatura da escola" de um termo assinado em papel manda o PDF anexo, porque o caminho `/api/...` não abre fora do sistema.
- Excluir: apaga `public.tces`, `dna_work.termo_estagio` (transação), o PDF e o termo assinado em papel, se houver. Não cancela nada na ZapSign.
- Webhook (`termo.service.ts:32-40, 77-92`): `refus` → `recusado`; `cancel`/`delet` → `cancelado`; `signed` ou todos assinados → `assinado`; senão `enviado`. Guarda `signed_file` em `arquivo_assinado`.
- **TCE sempre com contratação** (`TceService.contratacaoParaGerar`, chamado em `gerar` depois de validar os campos e montar o PDF, antes de gravar): gerar pelo candidato dá no mesmo que pelo botão "Gerar TCE" da contratação.
  - Veio `id_contratacao` (botão da contratação ou candidato com contratação ativa) → usa essa.
  - Senão, o estagiário é o candidato escolhido ou o do CPF digitado (`candidatoDoTce`); sem ele → 422 `CANDIDATO_OBRIGATORIO`.
  - Contratação ativa dele (status ativo, sem demissão) na empresa concedente → liga a ela.
  - Senão lança uma contratação nova pelo mesmo `ContratacaoService.create` da "Nova contratação", na vaga escolhida no bloco 5 (`id_vaga`), com início = início do estágio e fim = término. Sem vaga → 422 `VAGA_OBRIGATORIA`; sem início → 422 `INICIO_OBRIGATORIO`; vaga de outra empresa → 409 `EMPRESA_DIVERGENTE`; as recusas do `create` (vaga fechada, sem posição, candidato já ativo em outra empresa) chegam iguais. Nada é gravado quando recusa.
  - Se o termo não grava depois de lançar a contratação, ela é desfeita (`desfazerNo`, sem rescisão).
  - A tela guarda o id da vaga escolhida (`vagaId`) e manda `id_vaga` só quando não há `idContratacao`; no bloco 5 aparece o aviso de que a contratação é lançada na vaga, em vermelho se a vaga for de outra empresa.
  - Editar (`PATCH /tce/:id`) não mexe na contratação. Excluir o termo também não (a contratação continua ativa; gerar de novo liga a ela).
  - Até 2026-12-07 o TCE pelo candidato gravava o termo sem contratação: a pessoa aparecia "sem contratação" na ficha e ficava fora do faturamento. Em 2026-12-07, os 23 termos nessa situação foram ligados: 21 contratações novas (vaga da empresa escolhida pelo plano de atividades igual, depois vaga "contratada" sem ninguém, depois aberta, com a bolsa igual), 2 ligados a contratações que já existiam; ficou de fora só um termo de teste sem candidato.
- Documentos do candidato (`routes/index.ts:892-904`): candidato escolhido na tela → o da contratação → o do mesmo CPF. Falha só vai para o log; o TCE é salvo mesmo assim.
- Termos antigos sem linha em `public.tces` não têm PDF nem dados para editar (mensagens 404 específicas).
- Pré-preenchimento (`lib/tce-candidato.ts`): término = fim da contratação limitado ao término dos estudos e a 2 anos do início; sem contratação, usa o término dos estudos. Escola vem de `candidato.escola` → `instituicao`; se só houver o nome, usa a busca e aceita apenas se achar uma única.

Gerar documento:
- Validações só no cliente (`GerarDocumentoPage.tsx:191-217`): razão social, CNPJ com 14 dígitos, endereço, e-mail; no contrato, taxas conforme modalidade (direta/estágio/ambas), ao menos um regime; na adesão, contratante signatária, responsável, cargo, faturamento. O backend valida o formato com `documentoSchema`.
- Contrato/adesão: preenche o XML do .docx modelo; se o modelo não tiver os trechos esperados → 500 `MODELO_DIVERGENTE`.
- Rescisão ensino médio: busca contratações com `vaga.tipo_vaga = 1` e nível médio (`flex.valor` com "médio" ou `vaga.escolaridade = '31'`); ativos primeiro. Exige nome, razão social, datas, atividades, motivo e avaliação (cliente).
- Os dados de cada parte (contrato x adesão) ficam guardados ao trocar o seletor (`useRef`), mas somem ao sair da página.

## Cuidados ao mudar

- `public.tces.payload` é a única fonte para editar, enviar e mandar e-mail. Mudar o formato quebra termos já gerados.
- `MANUAL_FIELDS` (backend), `CAMPOS` (frontend) e os campos do `templates/tce.pdf` precisam andar juntos.
- A versão para papel depende das posições da página de assinaturas do `templates/tce.pdf` (página 6) e do rodapé da página 8. Se o modelo mudar, rode `backend/test/tce-papel.test.ts` e confira o PDF impresso.
- PDFs ficam em disco local. Se `PDF_STORAGE_DIR` não apontar para volume persistente, o PDF some ao reiniciar o container e "Enviar"/"PDF" dão 404.
- O webhook ZapSign é o mesmo das rescisões de contratação (`ContratacaoService.receberAssinatura`).
- `GerarTcePage` é aberta pela ficha de contratação (`/termos/gerar?contratacao=`); não mude o nome do parâmetro sem ajustar `ContratacaoDetailPage.tsx`.
- `/api/v1/tce/*` exige `termos` ou `termos-gerar`; `/api/v1/termos/*` aceita também `termos-documento`. "Gerar documento" chama `/api/v1/empresas`, que exige a página `empresas` (`backend/src/lib/paginas.ts`).
- Os nomes dos modelos de e-mail são buscados por texto exato em `emailsvinculo.descricao`; renomear na tela de E-mails quebra o envio (404 `MODELO_NAO_ENCONTRADO`).
- Os textos dos avisos citam remetentes fixos ("documentos@dnawork.ai", "contratos@dnawork.ai") no frontend; o remetente real vem do banco/variável.
- A coluna "Gerado em" mostra `criado_em` (não a data de envio).
- A contagem "X de Y assinaram" da lista e da ficha depende de `signatarios[].status = "signed"` gravado pelo webhook; antes do envio o status é `pendente` e a lista mostra "Ainda não enviado".
- `GerarDocumentoPage` não tem mais o `<select aria-label="Documento">`: a troca de documento é pelos chips (mesma função `trocarModelo`).

## Como testar

- Tela: `/termos/gerar` → escolher empresa, buscar um candidato sem contratação ativa, escolher a vaga no bloco 5 e gerar: a ficha do candidato passa a mostrar a contratação e o termo abre com "Abrir contratação". Sem escolher a vaga, gerar recusa com o aviso. Também: escolher empresa, buscar candidato e escola, escolher a vaga no bloco 5 (confere jornada, bolsa, benefícios, plano e, sem empresa escolhida, a concedente), conferir carga horária 6/30 só leitura, gerar; conferir o PDF em `/termos/:id`; editar em `/termos/:id/editar`; excluir em `/termos`. Abrir uma contratação de estágio e clicar "Gerar TCE" para testar o pré-preenchimento. Em `/termos/:id`, clicar "Baixar para assinar em papel" e conferir a página 6 (nome, documento e data de cada parte) e que a página 8 não tem o rodapé da ZapSign. Depois, "Anexar termo assinado em papel" com um PDF ou foto: o termo vira Assinado e "Baixar termo assinado" abre o arquivo. Em `/termos/documentos`, gerar contrato, adesão e rescisão do médio e abrir os arquivos. Envio real só com ZapSign/Mailjet configurados.
- Desfazer contrato: em `/termos/:id` de um TCE enviado e não assinado por todos, clicar "Desfazer contrato", conferir a contratação no modal e confirmar; o termo fica "Cancelado", a contratação aparece como "Desfeita" em `/contratacoes?status=3` e a vaga volta a aberta. Teste: `backend/test/tce-desfazer.test.ts` (Postgres embutido; não roda como root).
- Testes: `backend/test/tce-candidato.test.ts` (pré-preenchimento, término do estágio, carga horária fixa e vaga → campos do Anexo I), `backend/test/documento-contrato.test.ts` (contrato e adesão .docx), `backend/test/rescisao-medio.test.ts` (cláusulas e PDF da rescisão do médio), `backend/test/tce-pdf-caber.test.ts` (letra que diminui para caber, quadro do plano que cresce, aditivo sem "horas horas", jornada longa em 2 ou 3 linhas sem perder nenhuma palavra e corte com "..." só no extremo; a parte que lê o PDF usa `pdftotext` do poppler e é pulada sem ele. O `pdftotext` 4.00 do xpdf, que vem com o Git para Windows, sai com código 99 em `-v` e conta como ausente), `backend/test/tce-assinado-papel.test.ts` (anexar, trocar, tipos recusados, termo cancelado, termo já assinado na ZapSign e webhook depois do papel; precisa de `TCE_PG_URL` apontando para um PostgreSQL local, senão é pulado), `backend/test/tce-papel.test.ts` (nomes e documentos das partes, página de assinaturas e rodapé da ZapSign coberto; usa `pdftotext`/`pdftoppm` do poppler e é pulado sem eles). `backend/test/tce-gerar-contratacao.test.ts` (gerar pelo candidato lança a contratação na vaga; pelo botão usa a da contratação; liga à ativa da empresa; acha pelo CPF; encerrada não serve; recusas sem vaga, sem candidato, vaga de outra empresa e sem início, sem gravar nada; Postgres embutido). Não há teste para enviar TCE nem para o webhook (não encontrado).
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend`, `npm run agentes:conferir`.
