# Agente — Empresas

> Última revisão: 2026-11-30 (confirmações em modal da página, sem window.confirm); 2026-11-26 (commit "Login do portal compartilhado não é renomeado e a ficha troca o e-mail de acesso"); (Fase 3 do MCP: nota sobre o consumo pelo MCP)

## Para que serve

Consultar as empresas clientes (cópia do Lightsail em `dna_work.empresa`), ver a ficha de cada uma (endereço, contato, condições de cobrança, vagas e contratações) e editar o cadastro. Na ficha também se cria o login da empresa no portal de empresas e se gera nova senha. O cadastro de empresa nova **não** é feito aqui: o botão "Nova empresa" e a rota `/empresas/nova` levam para `/grupos-empresas?aba=empresa` (ver agente de Grupos).

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/empresas` | `EmpresasPage` | `frontend/src/pages/EmpresasPage.tsx` | Lista paginada (20, 25, 50 ou 100 por página via `?pageSize=`) com filtros busca (CNPJ, razão social, nome fantasia ou id), cidade, UF, status (ativo/inativo) e portal (já acessou / nunca acessou / sem login). Colunas: empresa, CNPJ, cidade, portal, status. Preview ao passar o mouse. |
| `/empresas/nova` | `Navigate` | `frontend/src/App.tsx:74` | Redireciona para `/grupos-empresas?aba=empresa`. |
| `/empresas/:id` | `EmpresaDetailPage` | `frontend/src/pages/EmpresaDetailPage.tsx` | `CabecalhoPagina` (nome fantasia/razão com `textoPlano`, razão · CNPJ, selo Ativa/Inativa; botões "Editar" e "Nova vaga" (`/grupos-empresas?aba=vaga`)); card "Dados da empresa" (`dl`: cidade, endereço, responsável, e-mail, telefone, matriz, IE/site); cobrança (`CobrancaEmpresa`, recolhível com "Ver detalhes"/"Recolher"); "Portal de empresas" (`AcessoPortal`) ao lado das observações; vagas (ordenadas por situação) e contratações em `data-table` com contagem no título e "Abrir". |
| `/empresas/:id/editar` | `EmpresaFormPage` | `frontend/src/pages/EmpresaFormPage.tsx` | Formulário de edição em blocos (Identificação, Contato, Endereço, Observações; grade de 6 colunas) com rodapé fixo ("Cancelar" e "Salvar alterações"). Envia só o que mudou. |

Não há abas.

## Arquivos

Frontend
- `frontend/src/pages/EmpresasPage.tsx` — lista (funções `usoDoPortal`, `rotuloPortal`, `StatusEmpresa`).
- `frontend/src/pages/EmpresaDetailPage.tsx` — ficha + componente interno `AcessoPortal`.
- `frontend/src/pages/EmpresaFormPage.tsx` — edição (o código também sabe criar, mas nenhuma rota chega nele sem `:id`).
- `frontend/src/components/cobranca-empresa.tsx` — `CobrancaEmpresa` (também usado na aba Grupo de `/grupos-empresas`).
- `frontend/src/components/paginacao.tsx` (`Paginacao`, `tamanhoPagina`), `preview.tsx`, `pagina.tsx`, `ui.tsx`; `frontend/src/lib/format.ts`.
- Menu: `frontend/src/components/shell.tsx` (item `empresas` → `/empresas`; a página `empresas` também cobre `/grupos-empresas`).

Backend
- Rotas: `backend/src/routes/index.ts` (~191–227).
- Service: `backend/src/services/empresa.service.ts` (`EmpresaService`: CRUD + portal).
- Repository: `backend/src/repositories/empresa.repository.ts`; cobrança em `backend/src/repositories/valor-empresa.repository.ts` (`valorDaEmpresa`).
- Vagas da empresa: `backend/src/services/vaga.service.ts` (`list`) + `backend/src/repositories/vaga.repository.ts`.
- Contratações da empresa: `backend/src/services/contratacao.service.ts` (`listByEmpresa`).
- Schemas: `backend/src/schemas/empresa.ts`, `backend/src/schemas/common.ts` (`cnpjSchema`, `pageSchema`).
- Apresentação: `backend/src/services/presenters.ts` (`presentEmpresa`, `presentVaga`).
- Permissão: `backend/src/lib/paginas.ts` + hook `onRequest` em `backend/src/app.ts`.

## API usada

| Método | Caminho | O que faz | Onde está no backend |
|---|---|---|---|
| GET | `/api/v1/empresas` | Lista paginada; filtros `q`, `razao_social`, `nome_fantasia`, `cnpj`, `cidade`, `uf`, `status`, `acesso` (`acessou`/`nunca`/`sem`), `sort`, `order` | `routes/index.ts:194` → `EmpresaService.list` |
| GET | `/api/v1/empresas/pagadoras?grupo&excluir&q` | Empresas que podem pagar por outra (ativas, com CNPJ, faturadas por elas mesmas), as do grupo primeiro | `routes/index.ts` → `EmpresaService.pagadoras` |
| GET | `/api/v1/empresas/:id` | Ficha + `acesso_portal`, `cobranca_por` (quem paga, ou null), `portal` (e-mail e nome; **sem senha**) e `uso_portal` | `routes/index.ts:198` → `EmpresaService.get` |
| PATCH | `/api/v1/empresas/:id` | Edita campos permitidos. Com e-mail novo, devolve `login_portal` { acao, email, empresas? }; `juntar_login: true` confirma juntar com um login que já existe | `routes/index.ts:211` → `EmpresaService.update` |
| POST | `/api/v1/empresas` | Cria empresa só em `dna_work.empresa` (não usado pela UI atual) | `routes/index.ts:191` → `EmpresaService.create` |
| GET | `/api/v1/empresas/:id/cobranca` | Condições de cobrança da empresa (ou `null`) | `routes/index.ts:201` → `valorDaEmpresa` |
| POST | `/api/v1/empresas/:id/acesso-portal/email` | "Trocar e-mail de acesso" / "Usar este e-mail no login" no card: muda só o login (`{ email, juntar? }`), mesmas regras da edição; devolve `{ acao, email, empresas?, senha? }` (`senha` só quando a empresa ganha login próprio) | `EmpresaService.trocarEmailPortal` |
| POST | `/api/v1/empresas/:id/acesso-portal` | Cria o login do portal (`{ email }`) ou gera nova senha (`{ redefinir: true }`). Só esta resposta traz a `senha` | `routes/index.ts:204` → `EmpresaService.gerarAcessoPortal` |
| GET | `/api/v1/empresas/:id/vagas` | Vagas da empresa (filtro `situacao` opcional); a ficha busca de 100 em 100 até 10 páginas | `routes/index.ts:214` → `VagaService.list({ id_empresa })` |
| GET | `/api/v1/empresas/:id/contratacoes` | Contratações da empresa (paginado, padrão 20) | `routes/index.ts:221` → `ContratacaoService.listByEmpresa` |

## Dados

Postgres, schema `dna_work` (cópia do Lightsail):
- `dna_work.empresa` — lido e gravado (PATCH/POST). Campos: `id_empresa`, `razao_social`, `nome_fantasia`, `cnpj`, `email` (minúsculas), `telefone`, `celular`, endereço (`cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`), `status` (1 ativo, 0 inativo), `responsavel`, `tipo_empresa`, `matriz`, `ie`, `site`, `obs`, `data_adicao`. Ao criar acesso ao portal também faz `recrutamento = 1` (ignora se a coluna não existir).
- `dna_work.usuario_empresa` — login do portal. Gravado por `gerarAcessoPortal`: `id_u`, `nome_u`, `email_u`, `senha_u` (MD5 legado: gravado vazio), `senha_hash` (Argon2id), `telefone_u`, `empresa_u`, `status`, `tipo`, `data_senha`, `atualiza_senha` (gravado 1: obriga a troca no primeiro acesso). `senha_envio` (senha em texto de versões antigas) não é mais lida nem gravada; é zerada uma vez por processo (`limparSenhaEnvio`). A coluna ficou para não quebrar uma versão antiga ainda rodando; pode ser removida depois.
- `dna_work.vinculo_empresa_usuario` — vínculo usuário ↔ empresa (insert se não existir).
- `dna_work.paginas_usuario_empresa` — menus do portal (insert com valores fixos `MENU_PORTAL`, `SUB1_PORTAL`, `SUB2_PORTAL` em `empresa.service.ts:9–11`, se ainda não houver).
- `dna_work.portal_empresa_acesso` — só leitura aqui (`ultimo_login`, `ultimo_uso`, `logins`, `email`); quem grava não foi encontrado neste repositório (provavelmente o portal de empresas).
- `dna_work.vaga`, `dna_work.modalidade_vaga` — vagas da empresa (leitura).
- `dna_work.conratacaovaga` (sic), `dna_work.candidato` — contratações da empresa (leitura).

Postgres, schema `public`:
- `public.valor_empresas` — condições de cobrança (CLT/estágio, ciclo, fechamento, vencimento, notas, alertas, documentos). Só leitura; quem grava não foi encontrado no backend.

Lightsail MySQL: **não** é tocado pelas rotas desta seção. Editar aqui muda `dna_work.empresa` no Postgres e, quando algum campo de endereço vem no PATCH, também a cópia usada pela Triagem: `public.empresa` (endereço, `local`, `latitude`, `longitude`) e `public.vaga` (`cep`, `latitude`, `longitude`) da empresa, com coordenada nova pelo Google (`sincronizarEnderecoEmpresas` em `backend/src/lib/empresa-endereco.ts`).

Serviços externos: nenhum.

## Regras e comportamentos importantes

- **Cobrada pelo CNPJ de outra empresa** (`backend/src/lib/cobranca-pela-matriz.ts`): é o esquema de filial cobrada pela matriz que o sistema antigo já usava (Confiança, Flex, Enxuto). Escolher a empresa que paga grava na unidade `matriz` = id de quem paga, `usa_asaas` = 2, `tipo_empresa` = 2, `sede` = 10 e o `datafechamento` de quem paga, e copia as condições de cobrança que a unidade ainda não tem: as linhas de `dna_work.faturamento_empresa` (por modalidade; `id` = max + 1 com a tabela travada) e a linha de `public.valor_empresas` (com o CNPJ de quem paga e `tipo` "Filial"). As que a unidade já tem não são trocadas. O faturamento junta a unidade na matriz, o boleto sai no CNPJ dela, o relatório consolidado mostra a coluna Unidade e a régua manda para o e-mail da matriz; as vagas continuam com o endereço da própria unidade. Só pode pagar empresa ativa, com CNPJ e faturada por ela mesma (`usa_asaas` 1, ou 2 sendo a própria matriz): senão 422 `COBRANCA_NAO_FATURADA`, `COBRANCA_SEM_CNPJ` ou `COBRANCA_INVALIDA`. Lista das opções: `GET /api/v1/empresas/pagadoras?grupo&excluir&q` (as do mesmo grupo primeiro). Na edição, o bloco "Cobrança" tem o campo "Cobrar pelo CNPJ de" (`EscolherPagadora`, `frontend/src/components/escolher-pagadora.tsx`) no lugar do antigo "Matriz (ID existente)"; o PATCH manda `cobranca_por` (id, ou vazio/null para voltar a cobrar a própria empresa: `matriz` = ela mesma, `usa_asaas` 1, `tipo_empresa` 1; recusado com 422 `COBRANCA_OBRIGATORIA` se ela não tiver CNPJ). Com `cobranca_por` no PATCH, o campo `matriz` é ignorado. A ficha mostra "Cobrança: Pelo CNPJ de X" (o GET traz `cobranca_por` { id, nome, cnpj } ou null).
- **Tamanho dos campos** (`schemas/empresa.ts`, 2026-11-18): `numero` até 10, `bairro` até 50, `ie` até 20 e `responsavel` até 150, o tamanho das colunas de `dna_work.empresa`. Antes o formulário aceitava mais e a gravação falhava no banco; agora volta 422 com a mensagem do campo.
- **Pesquisa inteligente** (campo Buscar, `q`): procura em razão social e nome fantasia; número acha pedaço do CNPJ; o `id_empresa` exato continua valendo. No servidor, cada palavra digitada precisa aparecer, em qualquer ordem e sem diferenciar acento e maiúscula; uma palavra só de números (ou um documento com pontuação) vale contra os dígitos do documento (`condicaoPorPalavras`/`palavrasDaBusca` em `backend/src/lib/busca-texto.ts`, sem a extensão unaccent). Na tela, o campo é o `BuscaInteligente` (`frontend/src/components/busca-inteligente.tsx`): a partir de 2 letras mostra até 6 sugestões do próprio sistema (`frontend/src/lib/sugestoes.ts`), navegáveis com ↑/↓ e Enter; Enter sem sugestão marcada (ou "Pesquisar … na lista") faz a busca normal. O histórico do navegador fica desligado (`autoComplete="off"` no campo e no formulário). A sugestão abre a ficha (`/empresas/:id`).
- **Pesquisar sempre tem efeito:** com os mesmos filtros, recarrega a lista (`refetch`, ou a chave `rodada` no Financeiro); o botão mostra "Pesquisando…" com ícone girando enquanto carrega. Todo botão do sistema afunda e muda o tom ao ser pressionado (`index.css`, `.app-canvas button:active`).
- **Nomes com entidades HTML** (`&amp;`, `&quot;`… gravados pelo sistema antigo): os schemas de empresa e do cadastro em Grupos limpam razão social, nome fantasia e responsável ao gravar (`semEntidades` em `lib/normalize.ts`). O formulário de edição mostra os nomes já limpos e compara com o valor do banco, então salvar grava a versão limpa. Mensagens de tamanho da razão social/nome fantasia em português (antes vinha o texto padrão do zod, em inglês).
- **CNPJ opcional** (`optionalCnpj`): em branco é aceito (empresa sem CNPJ); preenchido tem que ser válido e **único** (só dígitos): create e update → 409 `CNPJ_DUPLICADO` com `details.id_empresa`. No PATCH, CNPJ em branco é ignorado (não apaga o CNPJ que já existe). O formulário aceita o campo vazio ou com 14 dígitos.
- **E-mail obrigatório no create** do backend (`empresaCreateSchema`); opcional no PATCH.
- **Editar o e-mail leva o login do portal junto** (`EmpresaService.update` → `planoLogin`/`aplicarLogin`): grava em `dna_work.empresa` e em `public.empresa.email` (se a linha existir). No portal, olha os logins ativos desta empresa (`empresa_u` ou vínculo) cujo `email_u` era o e-mail antigo; se nenhum era, e a empresa tem um login só, esse. Login que só abre esta empresa troca de e-mail (a senha não muda). **Login que abre outras empresas nunca é renomeado** (as outras iriam junto): esta empresa sai dele e ganha um login próprio com o e-mail novo, nome/telefone/menu copiados, senha nova e troca obrigatória no primeiro acesso. `login_portal.acao`: `trocado`, `separado` (login próprio criado; pela edição a senha não volta, a ficha manda usar "Gerar nova senha"), `igual` (o login já era o e-mail novo), `mantido` (vários logins e nenhum com o e-mail antigo: nada muda), `sem_acesso`, ou `juntado`.
  - Só roda quando o e-mail da ficha **muda** no PATCH. Se a ficha já tem o e-mail certo e o login não, o card mostra o aviso "o login do portal é outro" com "Usar este e-mail no login".
  - Se o e-mail novo já é login ativo de **outra** empresa: 409 `LOGIN_EM_USO` (com `details.empresas`) **antes** de gravar qualquer coisa. A edição pergunta e reenvia com `juntar_login: true`: esta empresa ganha vínculo no login existente (a pessoa entra com a senha dele e escolhe a empresa no portal), sai do login antigo e o login antigo, se ficar sem empresa, vai a `status = 0`. O card mostra "Este login também abre: …" (`portal.outras`). Atenção: "Gerar nova senha" num login compartilhado troca a senha de todas as empresas dele.
  - A ficha mostra o resultado num aviso (estado da navegação, `avisoLogin` em `EmpresaFormPage`).
- **Matriz** (campo `matriz` da API): tem que ser um `id_empresa` existente (422 `MATRIZ_INVALIDA`); a empresa não pode ser matriz de si mesma. O formulário não mostra mais esse campo: quem paga é escolhido em "Cobrar pelo CNPJ de" (`cobranca_por`), que grava a matriz junto com o resto da cobrança.
- **Campos editáveis**: lista `PATCHABLE` (`empresa.service.ts:27`). Sem campo → 400 `NADA_PARA_ATUALIZAR` (o formulário avisa antes, "Nenhum campo foi alterado.").
- **Ordem da lista**: ativas (`status = 1`) primeiro, depois a ordenação pedida (padrão `razao_social`).
- **Filtro `q`**: razão social ou fantasia (ILIKE), `id_empresa` exato, ou CNPJ pelos dígitos.
- **Portal** (lista): "Sem login" = sem usuário ativo; "Nunca acessou" = tem usuário ativo e nenhum `ultimo_login`; data = última entrada/uso. Filtro `acesso` usa as mesmas regras (`empresa.repository.ts:35–53`, `:133–135`).
- **Gerar acesso ao portal** (`empresa.service.ts:105`):
  - Já tem usuário ativo e não pediu `redefinir` → 409 `ACESSO_EXISTENTE`.
  - `redefinir: true` → nova senha (12 caracteres: 8 letras + 4 números, sem caracteres ambíguos) no mesmo usuário; a anterior deixa de valer. A tela pede confirmação (modal da página).
  - Novo acesso: e-mail do corpo ou o da empresa; inválido → 422 `EMAIL_INVALIDO`; e-mail já usado por login ativo de outra empresa → 409 `EMAIL_EM_USO` (mensagem com as empresas do login); a tela pergunta e reenvia com `juntar: true`, que só cria o vínculo da empresa nesse login (sem senha nova, resposta com `juntado: true` e `empresas`). Nome do usuário: responsável, fantasia ou razão social (o primeiro com 2+ letras). Insert/updates em transação.
  - A senha **só volta na resposta do POST**: a tela mostra a senha a partir dessa resposta, em estado local, com "Copie agora. Por segurança, ela não fica salva." Ao reabrir a ficha, aparecem só o e-mail e "Gerar nova senha".
  - No banco fica só `senha_hash` (Argon2id); `senha_u` (MD5) é gravado vazio, porque o portal confere o Argon2id primeiro. Fica com `atualiza_senha = 1` (no update e no insert): logo depois do login, o portal de empresas mostra "Crie uma senha nova" e volta `atualiza_senha` para 0.
- **Efeito colateral de leitura**: `GET /empresas` e `GET /empresas/:id` executam DDL — `CREATE TABLE IF NOT EXISTS dna_work.portal_empresa_acesso` e, uma vez por processo, `UPDATE dna_work.usuario_empresa SET senha_envio = NULL` (`limparSenhaEnvio`). Se `usuario_empresa` não existir (42P01), a ficha mostra "sem acesso" em vez de falhar.
- **Vagas na ficha**: ordenadas aberta → pausada → contratada → fechada, depois pela data de abertura mais recente (`EmpresaDetailPage.tsx:20–29`). `situacao` vem de `presentVaga`/`statusDaVaga`.
- **Cobrança**: o card só aparece se existir linha em `public.valor_empresas` para o `id_empresa`.
- **Permissão**: `/api/v1/empresas*` exige a página `empresas` ou admin (`lib/paginas.ts:33`).

## Cuidados ao mudar

- Esta tela e a aba Empresa de `/grupos-empresas` gravam em lugares **diferentes**: aqui só `dna_work.empresa`; lá Lightsail + `public.empresa` + `dna_work.empresa`. Editar aqui não atualiza o Lightsail. Em `public.empresa` acompanham a ficha o endereço, a coordenada e o e-mail (nome, CNPJ e telefone não). Se o Google falhar, a edição é salva mesmo assim e a triagem corrige na próxima busca ou no próximo sync.
- `GET /api/v1/empresas?q=` também é usado pelo formulário de candidato (busca de empresa) — não mude o formato de resposta.
- `CobrancaEmpresa` é compartilhado com a aba Grupo (e o visual dele muda nas duas telas). Valor ativo em `text-cyan-700`, selos com `Badge`.
- O formulário de edição mostra razão social/fantasia como estão gravadas: se vierem com `&amp;`, o campo mostra `&amp;` (decodificar mudaria o que é salvo).
- Desde 2026-11-24 o interno não grava mais MD5 em `senha_u` (fica `null` ao gerar ou redefinir o acesso). O portal (`sistema-dna-empresas`, `portal-empresa.service.ts`) confere `senha_hash` primeiro e só usa o MD5 de quem ainda não tem hash.
- Nunca volte a guardar ou devolver a senha em texto (risco de segurança e LGPD). Não mexa em `senha_hash`/`senha_u` de usuários existentes: o login do portal confere primeiro o Argon2id e depois o MD5, e mudar esses campos derruba acessos.
- O PATCH monta o `SET` com as chaves recebidas; é seguro só por causa do filtro `PATCHABLE`.
- A ficha busca até 1.000 vagas (10 × 100); empresas com mais que isso ficam cortadas.
- Não confundir `id_empresa` (`dna_work.empresa`, string) com `id` (`public.empresa`, uuid); as empresas criadas em `/grupos-empresas` usam o mesmo valor nos dois.

## Como testar

- Manual: `/empresas` → testar busca por CNPJ com e sem máscara, filtros de status e portal, troca de "por página" (20/25/50/100); abrir uma ficha; editar e salvar só um campo; "Gerar acesso" (com e-mail) e "Gerar nova senha" — só em base de teste, pois grava login real do portal.
- Testes backend em `backend/test/escopo.test.ts` (Postgres embutido): "cadastra empresa e bloqueia CNPJ duplicado", "pesquisa candidatos e empresas com filtro e paginação", "gera acesso ao portal, mostra a senha só na resposta e não a guarda".
- Frontend: sem teste específico.
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend`.

## Consumo pelo MCP

O MCP lê empresas pelo `EmpresaRepository` (só `SELECT`), porque `EmpresaService.list/get` criam tabela do portal e limpam senha de envio ao ler. **Nunca saem**: CNPJ, IE, e-mail, telefones, responsável, observações, matriz, endereço completo, cobrança e portal. A projeção é estrita e validada: campo novo na resposta do service **não** chega ao MCP sem ser incluído de propósito em `backend/src/mcp/ferramentas/empresas.ts`. Rode `backend/test/mcp-ferramentas-*.test.ts` ao mudar o que este service devolve. Visão geral: [docs/mcp/ferramentas.md](../../mcp/ferramentas.md).
