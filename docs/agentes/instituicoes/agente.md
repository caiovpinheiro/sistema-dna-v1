# Agente — Instituições

> Última revisão: 2026-12-10 (convênio obrigatório no Cadastrar; ficha `/instituicoes/:id` para ver e editar; nome na lista abre a ficha); 2026-12-09 (Consultar aceita `?q=` na URL: abre já pesquisando, usado pelo link da escola na ficha do TCE); 2026-11-16 (pesquisa inteligente nas buscas)

## Para que serve

Consulta as instituições de ensino (escolas e faculdades) cadastradas no sistema antigo, com situação do convênio, tipo de ensino e localização. A aba "Cadastrar" grava uma instituição nova em `dna_work.instituicao` e, se conveniada, o convênio em `dna_work.instituicao_convenio`. Cada instituição tem uma ficha (`/instituicoes/:id`) para ver e editar os dados e o convênio.

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
| --- | --- | --- | --- |
| `/instituicoes` (menu "Consultar") | `ConsultarInstituicoesPage` | `frontend/src/pages/NovasAbasPage.tsx:592-717` | Aceita `?q=` na URL (abre com a busca preenchida e aplicada; o nome da escola na ficha do TCE leva para cá com o CNPJ/INEP). Título "Instituições de ensino" (`CabecalhoPagina`). Filtros em `CampoFiltro`: Buscar (razão social, fantasia, CNPJ, telefone, e-mail; ícone de busca), Tipo de ensino, Convênio (Todas/Conveniadas/Sem convênio), Cidade, UF e botão Pesquisar. `ResumoResultados` com total e "Limpar filtros". Tabela `data-table` (blocos em telas estreitas): Instituição (fantasia, razão social embaixo; o nome é link para a ficha `/instituicoes/:id`, componente `NomeInstituicao`), CNPJ/INEP, Tipo de ensino, Convênio (selo Conveniada/Sem convênio + período), Experiência (estrelas), Local (cidade/UF, bairro embaixo). Paginação de 20 no rodapé. |
| `/instituicoes/nova` (menu "Cadastrar") | `CadastrarInstituicaoPage` | `frontend/src/pages/NovasAbasPage.tsx:719-759` + `frontend/src/components/instituicao-formulario.tsx` | "Nova instituição de ensino" no padrão do Gerar TCE: cinco blocos numerados (1 Instituição; 2 **Convênio**, escolha obrigatória "Sim, é conveniada"/"Não, sem convênio", com Início (sugere hoje) e Término (vazio = prazo indeterminado) quando Sim; 3 Direção e representante legal, com subgrupos Diretor e Representante que assina o TCE; 4 Contato; 5 Endereço) numa grade de 12 colunas, e painel lateral fixo com os campos principais preenchidos por bloco e "Salvar instituição" (só com razão social de 3+ letras **e** convênio escolhido; término antes do início bloqueia). Ao salvar, tela "Instituição cadastrada" (diz se ficou conveniada) com aviso dos campos que não tinham coluna no banco, "Abrir instituição", "Ver instituições" e "Cadastrar outra". |
| `/instituicoes/:id` (sem item de menu; aberta pelo nome na lista ou por "Abrir instituição") | `InstituicaoDetailPage` | `frontend/src/pages/InstituicaoDetailPage.tsx` | Ficha da instituição: título com o nome, selo Conveniada/Sem convênio e período. Mesmo formulário do Cadastrar (`FormularioInstituicao`) já preenchido; botão "Salvar alterações" só libera quando algo mudou. Campos sem coluna no banco ficam desabilitados. Depois de salvar, aviso "Alterações salvas" (e campos não gravados, se houver). 404 → "Instituição não encontrada". |

Ids de permissão: `instituicoes` e `instituicoes-nova` (`frontend/src/components/shell.tsx:51-53`, `:84-85`). A ficha `/instituicoes/:id` usa a permissão `instituicoes` na tela; na API, ver e editar aceitam `instituicoes` ou `instituicoes-nova` (prefixo `/api/v1/instituicoes` em `lib/paginas.ts`).

## Arquivos

Frontend
- `frontend/src/pages/NovasAbasPage.tsx` — `ConsultarInstituicoesPage`, `CadastrarInstituicaoPage`, `NomeInstituicao`, `Convenio`, `Experiencia` e auxiliares compartilhados do arquivo (`lerFiltros`, `temFiltro`, `Secao`, `Grade`, `Celula`, `BuscaComIcone`).
- `frontend/src/pages/InstituicaoDetailPage.tsx` — ficha e edição.
- `frontend/src/components/instituicao-formulario.tsx` — `FormularioInstituicao` (blocos numerados, bloco de convênio, painel lateral), `alteracoes` (só os campos mudados; convênio vai inteiro), `ROTULO_CAMPO`, `DADOS_INICIAIS`. Usado só por esta seção.
- `frontend/src/components/paginacao.tsx`, `frontend/src/components/ui.tsx`, `frontend/src/components/pagina.tsx` (`CabecalhoPagina`, `CampoFiltro`, `ResumoResultados`, `Alerta`)
- `frontend/src/lib/api.ts`, `frontend/src/lib/format.ts` (`dateBr`, `formatCnpj`, `textoPlano`)

Backend
- Rotas: `backend/src/routes/index.ts:1059-1118` (campos em `camposInstituicao`, convênio em `convenioInstituicao`)
- Service da lista: `backend/src/services/legado.service.ts:1109-1148` (`LegadoService.instituicoes`)
- Service de cadastro, ficha e edição: `backend/src/services/instituicao.service.ts` (`criar`, `buscar`, `atualizar`, `gravarConvenio`)
- Permissão: `backend/src/lib/paginas.ts:54`
- Outros leitores da mesma tabela (fora desta seção): `backend/src/lib/escolas.ts` (busca de escola no gerador de TCE), `backend/src/services/termo.service.ts` e `contratacao.service.ts` (escola/diretor em rescisões).

## API usada

| Método | Caminho | O que faz | Onde está no backend |
| --- | --- | --- | --- |
| GET | `/api/v1/instituicoes?q=&ensino=&conveniada=&cidade=&uf=&page=&pageSize=20` | Lista paginada com `meta.total`; cada linha traz `id` (`id_instiduicao`) | `LegadoService.instituicoes` |
| POST | `/api/v1/instituicoes/nova` | Cadastra; corpo com os campos do formulário + `conveniada` ("Sim"/"Não", obrigatório), `convenio_inicio`, `convenio_termino` (AAAA-MM-DD). Devolve `{ id, ignorados }` | `InstituicaoService.criar` |
| GET | `/api/v1/instituicoes/:id` | Ficha: `{ id, dados (campos do formulário), sem_coluna, convenio: { disponivel, conveniada, tem_registro, data_inicio, data_termino }, experiencia }` | `InstituicaoService.buscar` |
| PATCH | `/api/v1/instituicoes/:id` | Edita só os campos enviados (vazio limpa → NULL); com `conveniada` grava o convênio. Devolve `{ id, ignorados }` | `InstituicaoService.atualizar` |

## Dados

Postgres schema `dna_work` (banco do Easypanel, variável `DATABASE_URL`):
- `instituicao` (i): `id_instiduicao` (nome legado com erro de digitação), `razao_social`, `nome_fantasia`, `cnpj`, `telefone`, `email`, `tipo_encino` (sic), `parece` (nota, mostrada como estrelas), `bairro`, `cidade`, `uf`.
- `instituicao_convenio` (c): o convênio mais recente por instituição (`ORDER BY id_convenio DESC LIMIT 1`, via `LEFT JOIN LATERAL` em `c.id_intituicao = i.id_instiduicao`): `convenio`, `data_inicio`, `data_termino`.

Gravação (Cadastrar e ficha): `INSERT`/`UPDATE` em `dna_work.instituicao` e em `dna_work.instituicao_convenio` (`backend/src/services/instituicao.service.ts`). Nenhum serviço externo; o MySQL do sistema antigo não é tocado.

## Regras e comportamentos importantes

- **Pesquisa inteligente** (campo Buscar, `q`): cada palavra em razão social, nome fantasia ou e-mail; número acha pedaço do CNPJ ou do telefone. No servidor, cada palavra digitada precisa aparecer, em qualquer ordem e sem diferenciar acento e maiúscula; uma palavra só de números (ou um documento com pontuação) vale contra os dígitos do documento (`condicaoPorPalavras`/`palavrasDaBusca` em `backend/src/lib/busca-texto.ts`, sem a extensão unaccent). Na tela, o campo é o `BuscaInteligente` (`frontend/src/components/busca-inteligente.tsx`): a partir de 2 letras mostra até 6 sugestões do próprio sistema (`frontend/src/lib/sugestoes.ts`), navegáveis com ↑/↓ e Enter; Enter sem sugestão marcada (ou "Pesquisar … na lista") faz a busca normal. O histórico do navegador fica desligado (`autoComplete="off"` no campo e no formulário). Escolher a sugestão pesquisa pelo nome dela (a ficha abre pelo nome na tabela).
- **Pesquisar sempre tem efeito:** com os mesmos filtros, recarrega a lista (`refetch`, ou a chave `rodada` no Financeiro); o botão mostra "Pesquisando…" com ícone girando enquanto carrega. Todo botão do sistema afunda e muda o tom ao ser pressionado (`index.css`, `.app-canvas button:active`).
- Filtros (`legado.service.ts:882-889`): `q` com `%texto%` em razão social, fantasia, CNPJ, telefone e e-mail; Tipo Ensino por **igualdade exata** com `tipo_encino` ("Todos" ignora); Conveniada "Sim" → `convenio = '1'`, "Não"/"Nao" → `'0'` ou sem convênio ("Todas" ignora); Cidade e UF com `%texto%`.
- Ordem: `nome_fantasia` (nulos no fim), depois `razao_social`.
- Na tabela (`Convenio` e `Experiencia`, `NovasAbasPage.tsx:546-562`): o selo "Conveniada" aparece só quando `convenio = "1"` (senão "Sem convênio"); término vazio com convênio ativo aparece como "prazo indeterminado"; Experiência repete "★" pelo número em `parece` ("—" quando 0 ou vazio).
- Filtros só valem ao clicar Pesquisar; voltam para a página 1; não ficam na URL. Os selects mandam "Todos"/"Todas" como antes (o backend ignora). "Limpar filtros" zera a busca e remonta o formulário (`key={versao}`).
- Cadastrar (`POST /api/v1/instituicoes/nova`, só com a página `instituicoes-nova`; listar aceita `instituicoes` ou `instituicoes-nova`, regra em `lib/paginas.ts`):
  - Lê as colunas da tabela em `information_schema` e grava cada campo na primeira coluna que existir da lista `COLUNAS_DO_CAMPO` (ex.: tipo de ensino → `tipo_encino`; diretor → `diretor` ou `responsavel`). Campo preenchido sem coluna volta em `ignorados` e a tela avisa — nada some em silêncio.
  - Id: usa o padrão da coluna `id_instiduicao`; sem padrão, `max + 1` se for número ou UUID se for texto, com a tabela travada (`LOCK … SHARE ROW EXCLUSIVE`) na transação.
  - CNPJ/INEP repetido (comparado só pelos dígitos) → 409 `INSTITUICAO_DUPLICADA`. Coluna obrigatória sem valor → 422 `CAMPO_OBRIGATORIO`; formato/tamanho → 422.
  - Nomes perdem entidades HTML (`&amp;` → `&`); CEP, CPFs e telefones gravados só com dígitos; UF em maiúsculas; latitude/longitude aceitam vírgula.
  - A instituição criada aparece na consulta e na busca de escola do TCE (`lib/escolas.ts` lê a mesma tabela).
- **Convênio** (Cadastrar e ficha, `gravarConvenio`): as colunas de `instituicao_convenio` são lidas no `information_schema` (precisa ao menos `id_intituicao` e `convenio`; `data_inicio`, `data_termino` e `id_convenio` entram se existirem). Sem tabela → "Sim" volta em `ignorados` ("Convênio") e a tela avisa.
  - Sem convênio anterior: "Sim" cria uma linha com `convenio = 1`, início e término (término vazio = indeterminado); id por `max + 1`/UUID quando `id_convenio` não tem padrão, com a tabela travada. "Não" não cria linha (sem linha já aparece "Sem convênio").
  - Com convênio anterior: atualiza **a linha mais recente** (`ORDER BY id_convenio DESC`) — `convenio` 1/0 e, se "Sim", o período. Não cria histórico novo.
  - Término antes do início → 422 (validação no zod da rota e na tela).
- **Edição** (`atualizar`): a tela manda só os campos que mudaram (`alteracoes`); o backend grava cada campo enviado na mesma coluna do cadastro (`mapaDeColunas`), campo apagado vira NULL, campo ausente fica como está. CNPJ/INEP repetido em **outra** instituição → 409. Id inexistente → 404 `INSTITUICAO_NAO_ENCONTRADA`. Tipo de ensino fora das quatro opções aparece na lista do select para não perder o valor (só é validado se for trocado).
- A ficha não recarrega sozinha (`refetchOnWindowFocus: false`): o formulário remonta quando os dados chegam de novo e isso apagaria o que está sendo digitado.

## Cuidados ao mudar

- As opções de Tipo Ensino ("Ensino Médio", "Ensino Superior", "Ensino Supletivo", "Ensino Técnico") precisam bater exatamente com os valores de `instituicao.tipo_encino`. Não confirmado contra os dados.
- Os nomes de coluna legados com erro (`id_instiduicao`, `id_intituicao`, `tipo_encino`, `parece`) são os reais; não "corrija" no SQL.
- `dna_work.instituicao` também alimenta a busca de escola do TCE e os signatários/dados de escola das rescisões. Mudanças de estrutura afetam Termos e Contratações.
- `NovasAbasPage.tsx` é compartilhado com Vagas (Consultar Modelos) e Documentos pendentes.
- Os `value` das opções de Tipo de ensino e Convênio ("Ensino Médio", "Sim", "Não"…) são os que o backend compara; só o texto mostrado mudou. Não troque os `value`.
- Os valores gravados em `instituicao_convenio.convenio` são `1`/`0` e as datas em AAAA-MM-DD, iguais ao que a consulta e o currículo do candidato (`candidato.repository.ts`) leem. Se o sistema antigo usar outro formato, ajuste nos dois lados.
- `FormularioInstituicao` guarda o próprio estado a partir de `inicial`; para trocar os dados, remonte com `key`.

## Como testar

- Tela: abrir `/instituicoes`, pesquisar sem filtro e com cada filtro (tipo de ensino, convênio, cidade, UF); conferir paginação, as colunas de convênio e "Limpar filtros". Em `/instituicoes/nova`, conferir que Salvar só libera com razão social e convênio escolhidos; cadastrar uma conveniada e ver o selo "Conveniada" na consulta. Clicar no nome na lista, mudar um campo e o convênio, salvar e conferir na consulta.
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend`, `npm run agentes:conferir`.
- Testes: `backend/test/instituicao.test.ts` (mapeamento campo → coluna, limpeza dos valores, edição com NULL e permissão das rotas) e `backend/test/instituicao-convenio.test.ts` (Postgres embutido: cadastro com e sem convênio, ficha, edição do convênio sem duplicar linha, CNPJ repetido na edição).
