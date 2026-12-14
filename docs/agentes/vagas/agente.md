# Agente — Vagas

> Última revisão: 2026-12-11 (public.vaga gravada na hora por quem abre, reabre, fecha ou contrata vaga, `VagasAbertasSyncService.espelhar`; sem cópia antes da busca da Triagem; portal abre vaga de empresa que não estava no interno ou estava inativa); 2026-12-11 (código da vaga gerado por `lib/codigo-vaga.ts` também no `POST /api/v1/vagas`, que antes criava vaga sem código; sorteio dentro da transação); 2026-12-09 (botão Copiar ao lado do código no topo da ficha; código novo da vaga conferido também contra dna_work.vaga.codigo); 2026-12-08 (sync de vagas: vaga com endereço próprio fica no endereço dela em public.vaga); 2026-12-07 (sugeridos: contagem tipa lat/lng, que quebrava vaga sem km); 2026-11-30 (confirmações em modal da página, sem window.confirm); 2026-11-26 (Fase 3 do MCP: CadastroService.modelosSomenteLeitura para o MCP)

## Para que serve

Aqui o usuário consulta todas as vagas (`dna_work.vaga`) com filtros por cargo, grupo, empresa, modalidade, situação e prioridade, e muda a situação direto na lista. Também pode abrir a ficha de uma vaga, com funil, mensagem para o candidato, candidatos sugeridos e contratados, e editar a vaga. Em "Consultar Modelos" (tela "Modelos de vaga"), mantém os **modelos globais de vaga** (um por cargo e modalidade, em `public.vaga_repetida`), que preenchem o formulário de abertura de vaga. As vagas abertas usadas pela Triagem (`public.vaga`) vêm de syncs automáticos a partir do Lightsail, do Notion e de `public.cargo`.

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/vagas` | `VagasPage` | `frontend/src/pages/VagasPage.tsx` | Menu "Consultar". Filtros (Cargo, Grupo, Empresa, Modalidade, Situação, Prioridade) na URL, tabela em telas largas e cartões em telas estreitas, prioridade editável (`PrioridadeEditavel`: Alta, Média, Baixa; o `<select>` do selo usa `text-inherit!` para herdar a cor do selo nos dois temas), ocupação das posições, tempo em aberto, selo de situação clicável (`StatusEditavel`) e paginação de 20, 25, 50 ou 100. |
| `/vagas/modelos` | `ConsultarModelosPage` | `frontend/src/pages/NovasAbasPage.tsx` (linha 338) | Menu "Consultar Modelos", título "Modelos de vaga". No padrão de Vagas/Empresas: `CabecalhoPagina` com "Novo modelo" à direita; filtros Cargo (com sugestões e ícone de busca) e Modalidade em `CampoFiltro`, botão Pesquisar; `ResumoResultados` (total + "Limpar filtros"). Tabela `data-table` em telas largas e blocos em telas estreitas: Cargo (link para editar), Modalidade (selo), Salário em `money` (o servidor manda "2600,00"; `salarioDoModelo` converte), Carga ("44 h por semana"), Horário (uma linha por grupo de dias, `linhasDoHorario`) e as ações compactas `AcoesModelo` à direita (Abrir vaga, Editar, Apagar). |
| `/vagas/modelos/novo` e `/vagas/modelos/:id/editar` | `ModeloFormPage` → `AbaVaga modo="modelo"` | `frontend/src/pages/GruposEmpresasPage.tsx` (linhas 517-838) | "Novo/Editar modelo de vaga", com "Voltar aos modelos" no cabeçalho. O mesmo formulário da abertura de vaga, em blocos numerados (Cargo e remuneração, Horário, Perfil do candidato, Atividades e benefícios), sem empresa e sem quantidade. |
| `/vagas/:id` | `VagaDetailPage` | `frontend/src/pages/VagaDetailPage.tsx` | Ficha da vaga: link de volta para Vagas; cabeçalho com cargo, selos de situação e modalidade, empresa, salário e código (com o botão **Copiar**, que copia só o código para o consultor colar no negócio do CRM; o código não entra na mensagem do candidato), e as ações Editar vaga, Novo processo, Fechar/Reabrir e Contratar; as 4 etapas do funil em números; os cartões Abertura, Inscritos, Entrevistas e Contrato (pares rótulo/valor); mensagem para o candidato (com a foto do cargo, quando houver; "Copiar foto e mensagem" copia as duas num único item, como na Triagem); informações gerais; candidatos sugeridos; quem já trabalhou; contratados; processos relacionados (`ProcessosRelacionados` de `ProcessosPage.tsx`). |
| `/vagas/:id/editar` | `VagaFormPage` | `frontend/src/pages/VagaFormPage.tsx` | Edição da vaga em 3 blocos numerados: Dados da vaga (empresa travada, cargo, situação, modalidade, salário, quantidade, carga, km, sexo), Horário (entrada/saída padrão, um dia por linha com Tipo Fixo/Escala/Folga, texto do horário e "Gerar texto pelos dias") e Descrição da vaga (atividades, benefícios, atividades no contrato, requisitos, destaques e observações). "Salvar alterações" no cabeçalho e no fim; "Voltar para a vaga"/"Cancelar" levam a `/vagas/:id`. |
| `/vagas/nova` | — | `frontend/src/App.tsx:81` | Redireciona para `/grupos-empresas?aba=vaga`. A abertura de vaga mora na tela de Grupos e Empresas (`AbaVaga modo="vaga"`). |

Menu: `vagaLinks` em `frontend/src/components/shell.tsx` (linhas 36-39). Para liberar as telas, `paginaDoCaminho` (shell.tsx:58-88) faz este mapa: `/vagas/modelos/novo` → `vagas-modelo`; `/vagas/modelos` e subrotas (inclusive `/:id/editar`) → `vagas-modelos`; o resto de `/vagas` → `vagas`.

`CadastrarModeloPage` (NovasAbasPage.tsx:456) é um formulário estático, sem chamadas à API, e não está em nenhuma rota do `App.tsx`.

## Arquivos

**Frontend**
- `frontend/src/pages/VagasPage.tsx`: `VagasPage`, `PrioridadeEditavel` (lista `PRIORIDADES` com nome e cores), `Modalidade`, `Ocupacao`, `Disponiveis`, `TempoAberto`, `StatusEditavel` (menu em portal, pede confirmação antes de gravar).
- `frontend/src/pages/VagaDetailPage.tsx`: `VagaDetailPage`, `Secao` e `Dados` (cartões com pares rótulo/valor), `MensagemVaga` (usa `fotoDoCargo` e `copiarComFoto` de `frontend/src/lib/foto-cargo.ts`; fotos em `frontend/public/cargos/`, ver o agente da Triagem).
- `frontend/src/pages/VagaFormPage.tsx`: edição (react-hook-form + zod), com `Bloco` e `Celula` (grade de 6 colunas) locais.
- `frontend/src/pages/NovasAbasPage.tsx`: `ConsultarModelosPage`, `Pesquisa` (campo com sugestões), `AcoesModelo`, `salarioDoModelo`, `linhasDoHorario`, `Horario`, `Carga` e `ModalidadeModelo`.
- `frontend/src/pages/GruposEmpresasPage.tsx`: `ModeloFormPage` e `AbaVaga` (formulário compartilhado entre vaga e modelo; também `cargaDoHorario`, `modosDoModelo`, `textoPrevisto`).
- `frontend/src/pages/ProcessosPage.tsx`: `ProcessosRelacionados`, usado na ficha.
- `frontend/src/components/busca-opcao.tsx` (`BuscaOpcao`), `paginacao.tsx`, `pagina.tsx` (`CabecalhoPagina`, `CampoFiltro`, `ResumoResultados`, `Alerta`).
- `frontend/src/lib/format.ts` (`STATUS_VAGA`, `situacaoLabel`, `regimeLabel`, `diasEmAberto`, `money`, `textoPlano`) e `frontend/src/lib/horario-escala.ts` (cópia da versão do backend).

**Backend**
- `backend/src/routes/index.ts`: vagas (linhas 229-273), modelos globais (232-253), modelos legados `/api/v1/modelos` (718-726), cargos (757), abertura de vaga `/grupos-empresas/vagas` (762-770), sync manual (592-597).
- `backend/src/services/vaga.service.ts`: list, get (ficha + mensagem), update (status e espelhos; depois alinha `public.vaga`), create e sugeridos.
- `backend/src/repositories/vaga.repository.ts`: SQL de `dna_work.vaga` (lista e ficha com a `prioridade`, `salvarPrioridade`, funil, inscritos, sugeridos, quem já trabalhou, opções de filtro).
- `backend/src/services/presenters.ts`: `presentVaga`, `posicoesLivres`.
- `backend/src/services/cadastro.service.ts`: `consultarModelos`, `opcoesModelos`, `obterModelo`, `criarModelo`, `editarModelo`, `apagarModelo`, `listarModelos`, `criarVaga`. Também tem `MIRROR_SQL`, que cria `public.vaga`, `public.vaga_repetida` e `public.cargo` se não existirem.
- `backend/src/services/legado.service.ts`: `modelos` e `modelo` (`dna_work.vaga_modelo`, modelos antigos).
- `backend/src/services/cargo.service.ts` e `backend/src/lib/cargo.ts`: lista de cargos, `chaveCargo`, `nomePadronizado`.
- `backend/src/schemas/vaga.ts` (`vagaCreateSchema`, `vagaPatchSchema`, `vagaListSchema`, `vagaPrioridadeSchema`, `PRIORIDADES_VAGA`) e `backend/src/schemas/cadastro.ts` (`modeloVagaSchema`, `vagaCadastroSchema`, `regrasDaVaga`).
- `backend/src/lib/vaga-status.ts`: conversão dos códigos do Lightsail para os 4 status.
- `backend/src/lib/vaga-id.ts`: `assinaturaDaVaga` e `reagruparVagaIds`.
- `backend/src/lib/mensagem-vaga.ts`: `mensagemDaVaga` (mensagem no formato do Notion).
- `backend/src/lib/horario-escala.ts`: `DIAS_ESCALA`, `textoDoHorario`, `diasPorEscala`, `diasDoTexto`.
- Syncs: `backend/src/services/sync-ciclo.service.ts`, `vagas-abertas-sync.service.ts`, `cargos-sync.service.ts`, `notion-sync.service.ts`, `backend/src/lib/triagem-notion.ts` (leitura do Notion) e `backend/src/lib/agenda-sync.ts` (slots de 6 h).
- `backend/src/services/triagem.service.ts:68`: `horarioDoEspelho`, que lê o horário de `public.vaga` (ver "Dados").

## API usada

| Método | Caminho | O que faz | Onde está no backend |
|---|---|---|---|
| GET | `/api/v1/vagas?page&pageSize&cargo_chave&grupo_id&id_empresa&tipo_vaga&situacao&prioridade&q&cargo` | Lista paginada (`meta.total`). `prioridade` = `alta`, `media` ou `baixa`. | routes:255 → `VagaService.list` → `VagaRepository.list` |
| GET | `/api/v1/vagas/filtros` | Empresas que têm vaga (com grupo), grupos e cargos (grafias juntadas por chave). | routes:254 → `VagaRepository.opcoesFiltro` |
| GET | `/api/v1/modalidades` | `dna_work.modalidade_vaga`. | routes:148 |
| GET | `/api/v1/vagas/:id` | Ficha: dados, funil, benefícios e `mensagem`. | routes:259 → `VagaService.get` |
| PATCH | `/api/v1/vagas/:id` | Edita a vaga ou só a `situacao`. | routes:262 → `VagaService.update` |
| PUT | `/api/v1/vagas/:id/prioridade` | Grava a prioridade (`{ prioridade: "alta" \| "media" \| "baixa" }`) em `dna_work.vaga.prioridade`. 404 `VAGA_NAO_ENCONTRADA` se a vaga não existe em `dna_work.vaga`. | routes → `VagaService.definirPrioridade` → `VagaRepository.salvarPrioridade` |
| POST | `/api/v1/vagas` | Cria a vaga só em `dna_work.vaga`. Nenhuma tela usa: `/vagas/nova` redireciona. | routes:229 → `VagaService.create` |
| GET | `/api/v1/vagas/:id/sugeridos` | Candidatos sugeridos e quem já trabalhou. | routes:265 → `VagaRepository.sugeridos` |
| GET | `/api/v1/vagas/:id/contratacoes` | Contratações da vaga. | routes:268 → `ContratacaoService.listByVaga` |
| GET | `/api/v1/vagas/modelos?cargo&tipo` | Consulta os modelos globais (`tipo`: estagio, clt ou pj). | routes:232 → `CadastroService.consultarModelos` |
| GET | `/api/v1/vagas/modelos/opcoes` | Cargos que já têm modelo, para as sugestões. | routes:241 → `CadastroService.opcoesModelos` |
| GET | `/api/v1/vagas/modelos/:vagaId` | Um modelo, no formato do formulário. | routes:242 → `CadastroService.obterModelo` |
| POST | `/api/v1/vagas/modelos` | Cria o modelo. | routes:245 → `CadastroService.criarModelo` |
| PUT | `/api/v1/vagas/modelos/:vagaId` | Edita o modelo. | routes:248 → `CadastroService.editarModelo` |
| DELETE | `/api/v1/vagas/modelos/:vagaId` | Apaga o modelo. As vagas já abertas não mudam. | routes:251 → `CadastroService.apagarModelo` |
| GET | `/api/v1/cargos` | Lista de `public.cargo` para o campo Cargo. | routes:757 → `CargoService.listar` |
| GET | `/api/v1/grupos-empresas/vagas` | Modelos para o campo "Modelo" da abertura de vaga. | routes:762 → `CadastroService.listarModelos` |
| POST | `/api/v1/grupos-empresas/vagas` | Abre a vaga (só Postgres: `dna_work.*` e `public.vaga`). Fica na tela de Grupos e Empresas. | routes:768 → `CadastroService.criarVaga` |
| GET | `/api/v1/modelos/:id` | Modelo legado (`dna_work.vaga_modelo`). `VagaFormPage` chama com `?modelo=`, mas só quando não há `:id`, o que nunca acontece na rota atual. | routes:722 → `LegadoService.modelo` |
| GET | `/api/v1/empresas?pageSize=100` e `/api/v1/empresas/:id` | Opções de empresa no `VagaFormPage`. | routes:194/198 |
| POST | `/api/v1/configuracoes/sync?dry=` | Roda o ciclo de sync na hora (só administrador). | routes:592 → `SyncCicloService.executar` |

## Dados

**Postgres `dna_work.*` (cadastro; antes era cópia do Lightsail): base de `/vagas` e da ficha**
- `dna_work.vaga`:
  - campos principais: `id_vaga`, `id_empresa`, `cargo`, `tipo_vaga`, `salario` (texto no formato legado), `status` (código 0-9), `comparador`, `dataabertura`, `quantidade_posicoes`, `codigo`;
  - horário: `texto_carga`, `horabase`, `hora_saida_base`, `segunda_entrada` … `domindo_saida` (assim mesmo, "domindo"), `semanas_inicio`, `semanas_fim`, `periodo`, `tempo_refeicao`;
  - `prioridade` (migration `prisma/migrations/20261112200000_vaga_prioridade`): `varchar(5)`, `NOT NULL DEFAULT 'media'`, CHECK `vaga_prioridade_valida` (`alta`, `media`, `baixa`). O padrão faz toda vaga, existente ou nova, começar como média. Só existe no Postgres; o Lightsail não tem a coluna;
  - outros: `beneficios_texto`, `sexo`, `idade`, `idadeate`, `km`, `atribuicaoes`, `atribu_contrato`, `requisitos_desejaveis`, `destaque`, `obs`.
- `dna_work.empresa`, `dna_work.modalidade_vaga`, `dna_work.conratacaovaga` (ocupadas = contratações com status `CONTRATACAO_STATUS_ATIVO`; uma contratação registrada na vaga errada é corrigida em "Trocar vaga", na ficha da contratação), `dna_work.vaga_endereco` e `dna_work.beneficio_vaga` / `dna_work.beneficio`.
- Funil e inscritos: `dna_work.chamado_emtrevista`, `emcaminhamento`, `selecionado_vaga`, `candidatura`, `candidatos_incluidos_vaga`. Cada uma só é usada se existir.
- Sugeridos: `dna_work.candidato`, `cargos_candidato`, `exp_proficional`, `flex`.
- `dna_work.vaga_modelo` (modelos legados).

**Postgres `public.*`**
- `public.vaga`: **só as vagas abertas** das empresas cadastradas no sistema novo. `id` é o `id_vaga` do Lightsail.
  - Campos: `vaga_id` (grupo de vagas repetidas), `grupo_id`, `empresa_id`, `tipo_vaga` (1 estágio, 2 CLT), `cargo`, `cargo_id`, `descricao`, `requisitos`, `salario` (numeric), `carga_horaria`, `sexo`, `idade`, `idade_ate`, `km`, `atividades`, `horario`, `beneficios`, `tipo_trabalho`, `cep`, `latitude`, `longitude`, entre outros (DDL em `cadastro.service.ts`, `MIRROR_SQL`).
  - Quem lê: Triagem e Dossiê.
- `public.vaga_repetida`: modelos globais. Aqui `vaga_id = id`, e `tipo_vaga` é **texto** ("1" estágio, "2" CLT, "4" PJ).
- `public.cargo` (`nome`, `chave` única, `descricao`, `requisitos`), `public.empresa` (`grupo_id`, `nome_fantasia`, `local`, `cep`, `latitude`, `longitude`) e `public.grupo`.

**Formato de `public.vaga.horario` (o "espelho")**
- Gerado por `horarioDe` (vagas-abertas-sync.service.ts:108), usado também no `criarVaga` e no `VagaService.update`:
  `periodo;início-fim;tempo_refeicao;1=HH:MM-HH:MM;2=…;…;7=…;texto=<texto_carga>`
- A numeração é a do Lightsail: 1 = domingo, 2 = segunda … 7 = sábado. `início-fim` vem de `faixaDaSemana` (ex.: `2-6`, segunda a sexta; `2-1`, segunda a domingo). Dia sem horário fica `N=`. Dentro da faixa, um dia sem hora usa `horabase`/`hora_saida_base`.
- Leitura: `horarioDoEspelho` (triagem.service.ts:68) usa o `texto=` quando existe; senão monta o texto pela grade com `textoDoHorario` ("Segunda a sexta, 08:00 às 17:00; sábado por escala, 08:00 às 14:00").
- Os modelos (`vaga_repetida.horario`) guardam o texto de `textoDoModelo`. A consulta de modelos sempre remonta o texto pelos dias, porque o valor guardado pode estar no formato do sync.

**Lightsail (MySQL antigo): desligado desde 18/11/2026.** O sistema não lê nem grava mais nada lá; `db/mysql.ts` foi removido. O pacote `mysql2` e as variáveis `DNA_WORK_DB_*` também foram removidos. A fonte de tudo é o Postgres (`dna_work.*` e `public.*`).

**Gravação de `public.vaga` na hora** (`VagasAbertasSyncService.espelhar(ids)`, só Postgres)
- Medida provisória até existir uma tabela só de vaga: `public.vaga` (triagem e n8n) é gravada **na hora**, só para as vagas que mudaram. Não há mais cópia periódica nem cópia antes da busca da Triagem.
- Quem chama: `CadastroService.criarVaga` (grava `public.vaga` direto na transação), `VagaService.create` (`POST /api/v1/vagas`), `VagaService.update` quando a situação muda, `ContratacaoService` (última posição preenchida, troca de vaga) e o desfazer do TCE (`espelharVagaDa`), e o portal das empresas pela rota `POST /api/v1/servico/vagas/espelhar` (`x-service-token`, corpo `{ ids }`) depois de cancelar vaga ou do cadastro público. Falha aqui não desfaz a ação; fica no log "vagas: falha ao gravar public.vaga na hora".
- `executar` sem `ids` ainda confere todas as vagas (rota manual `POST /api/v1/configuracoes/sync`). As regras abaixo valem para os dois casos.
- Lê `dna_work.vaga` + `dna_work.empresa` com `sede = 10`, `status = 0` e `tipo_vaga IN (1,2,4)`; benefícios de `dna_work.beneficio_vaga`/`dna_work.beneficio`.
- Insere em `public.vaga` as abertas que faltam (se a empresa já está em `public.empresa`; as outras viram "pendentes").
- Alinha grade, turno, idade, salário e benefícios das que já existem. **O texto do horário em `public.vaga` é mantido** (vem do Notion ou da edição); só a grade é corrigida.
- Vaga com endereço próprio (`dna_work.vaga_endereco` com CEP de 8 dígitos diferente do CEP da empresa, como a do cadastro público num local que não é o do CNPJ): a cópia entra com a coordenada da empresa e, no mesmo ciclo, `sincronizarEnderecoDasVagas` (`lib/empresa-endereco.ts`) grava em `public.vaga` o CEP e a coordenada do endereço da vaga. O alinhamento de endereço da empresa não volta a mexer nela. Detalhes em `docs/agentes/triagem/agente.md`.
- **Apaga** de `public.vaga` as que estão com status diferente de 0 em `dna_work.vaga`. No fim, `reagruparVagaIds`.

**Ciclo manual/agendado** (`SyncCicloService`: endereço das empresas, cargos e Notion; a cópia das vagas abertas saiu do ciclo)
2. **cargos** (`CargosSyncService.executar`, linha 89): para `public.vaga` e `public.vaga_repetida`, cria em `public.cargo` (vazios) os cargos que faltam, liga `cargo_id` e completa `descricao`/`requisitos` vazios com os do cargo.
3. **notion** (`NotionSyncService`):
   - lê blocos/tabelas do Notion (`NOTION_TOKEN`, API `2022-06-28`) e, para vagas abertas em `dna_work.vaga` cujo `codigo` segue o padrão `ABC-123`, grava os turnos do Notion em `dna_work.vaga` e em `public.vaga.horario`;
   - grava bairro/cidade/UF da empresa em `dna_work.empresa` e em `public.empresa.local`;
   - não mexe nos modelos.
- **Agenda: desligada** (18/11/2026). `agendarPorSlot` só roda o ciclo (slots 00/06/12/18 h de São Paulo) com `NOTION_SYNC_AGENDA=1` no ambiente (server.ts). Para voltar só com o Notion, ligue essa variável. O modo dry vem de `NOTION_SYNC_DRY`. O disparo manual é `POST /api/v1/configuracoes/sync`.

## Regras e comportamentos importantes

- **Voltar das fichas** (`VoltarLink`, `frontend/src/components/voltar.tsx`, regras em `frontend/src/lib/voltar.ts`): o link "←" do topo leva para a página de onde a pessoa veio (ex.: da ficha da empresa para a vaga, volta para a empresa; da consulta filtrada, volta com os filtros). O Shell guarda o caminho da aba no `sessionStorage` (`dnawork-caminho`) como pilha; formulários (`/novo`, `/nova`, `/editar`, `/gerar`) e a própria ficha não são destino. Aberta direto, sem histórico, o link vai para a lista padrão da seção. Teste: `frontend/test/voltar.test.ts`.
- **Pesquisar sempre tem efeito:** com os mesmos filtros, recarrega a lista (`refetch`, ou a chave `rodada` no Financeiro); o botão mostra "Pesquisando…" com ícone girando enquanto carrega. Todo botão do sistema afunda e muda o tom ao ser pressionado (`index.css`, `.app-canvas button:active`).
- **Situação** (`lib/vaga-status.ts`):
  - os códigos do Lightsail viram 4 status: aberta = 0, 3, 4, 5, 9; pausada = 8; contratada = 1; fechada = 2, 6, 7 (código desconhecido ou nulo conta como fechada);
  - ao mudar de status, grava o código padrão (aberta 0, pausada 8, contratada 1, fechada 6). Se o status não mudou, mantém o código atual (`codigoParaStatus`).
- **Código da vaga (`dna_work.vaga.codigo`)**: é o mesmo código do Notion, no formato `ABC-1234` (há também antigos `ABCD-1234`). `novoCodigoVaga` (`backend/src/lib/codigo-vaga.ts`) sorteia e só aceita um código que não exista nem em `dna_work.codigo_vaga` nem em `dna_work.vaga.codigo` (havia códigos antigos só numa das duas). O sorteio roda dentro da transação que grava a vaga, com advisory lock no código, e o código entra em `dna_work.codigo_vaga` na mesma transação. Usam o gerador: `CadastroService` (vaga aberta pela tela de cadastro) e `VagaService.create` (`POST /api/v1/vagas`, que antes gravava a vaga sem código). Todas as posições de uma mesma vaga (mesmo `comparador`) têm o mesmo código, de propósito; vagas diferentes nunca repetem código (conferido em 2026-12-11: os 328 códigos repetidos no banco são todos de posições da mesma vaga). O portal da empresa (sistema-dna-empresas, `lib/codigo-vaga.ts`) gera no mesmo formato e com a mesma conferência quando abre vaga sem passar pelo interno. Os fluxos do n8n vão passar a identificar a vaga por esse código; um código fora do padrão quebra essa busca.
- **Mudança de status**: grava só em `dna_work.vaga` e em seguida alinha `public.vaga` (a vaga entra ou sai da Triagem na hora). A lista pede confirmação ("Mudar X de A para B?"); a ficha pede confirmação em modal da página para Fechar/Reabrir.
- **Outras edições** (cargo, salário, horário, benefícios…): vão para `dna_work.vaga` e `public.vaga`.
  - Mudar algum campo de horário recalcula `semanas_inicio`/`semanas_fim` e a grade do espelho (`horarioAlinhado` mantém o texto antigo quando só muda emoji para "?").
  - Benefícios vão para `dna_work.vaga.beneficios_texto` e `public.vaga.beneficios`.
  - No fim, `reagruparVagaIds` roda; se falhar, o sync recalcula depois.
- **Quantidade**: não pode ficar abaixo das posições ocupadas (409 `QUANTIDADE_INSUFICIENTE`). Vaga sem quantidade conta como 1 posição livre (`posicoesLivres`). Patch vazio dá 400 `NADA_PARA_ATUALIZAR`.
- **Modalidade**: precisa existir em `dna_work.modalidade_vaga` (422 `MODALIDADE_INVALIDA`).
- **Migration**: listar, ver e editar exigem a coluna `quantidade_posicoes` (`ensureCapacityColumn`). Sem ela, erro de migration, e a lista mostra o aviso da linha 94.
- **Lista**: ordenada por `dataabertura desc`. Vagas "teste…" com status bloqueado vão para o fim. O filtro de cargo por `cargo_chave` pega todas as grafias do mesmo cargo. Nomes diferentes que são o mesmo cargo ficam em `MESMO_CARGO` (`vaga.repository.ts`): hoje "Operadora de Caixa", "Operador de Caixa/loja" e "Operador de Caixa (com Delivery)" entram na opção "Operador de Caixa". Antes eram opções à parte e, com um grupo escolhido, não achavam vaga. Cargo novo com esse problema: acrescente a chave (`chaveCargo`) ali. Trocar de grupo limpa a empresa que é de outro grupo.
- **Prioridade**: Alta, Média ou Baixa, mostrada na primeira coluna da lista (e nos cartões). Trocar no seletor grava na hora, sem confirmação, só em `dna_work.vaga.prioridade` (`UPDATE`). A lista e `GET /vagas/:id` devolvem `prioridade`. O filtro "Prioridade" (`?prioridade=`) mostra só as vagas daquela prioridade e não muda a ordem da lista. Na Triagem, alta vai para o topo e baixa para o fim (ver agente da Triagem).
- **Tempo em aberto**: só para vagas abertas; âmbar a partir de 30 dias, vermelho a partir de 60.
- **`vaga_id`** (`lib/vaga-id.ts`): vagas em `public.vaga` com **mesma empresa e todos os campos de `CAMPOS_ASSINATURA` iguais** dividem o mesmo `vaga_id`. Cada grupo fica com o `vaga_id` que a maioria já tinha, para mudar o mínimo possível os ids já enviados a candidatos. A Triagem mostra só uma vaga por `vaga_id`.
- **Modelos**:
  - um por cargo (comparado por `chaveCargo`) e modalidade; repetido dá 409 `MODELO_JA_EXISTE`;
  - o cargo vem da lista (`cargo_id`) **ou** é novo (`novo_cargo` com nome, descrição e requisitos). Ter os dois ou nenhum é erro;
  - estágio usa carga 20 ou 30, CLT usa 40 ou 44; `idade_ate` não pode ser menor que `idade`; idades entre 14 e 80; `km` é sempre 30;
  - a carga é sugerida pelo horário: CLT ≥ 42 h → 44, senão 40; estágio ≥ 25 h → 30, senão 20 (GruposEmpresasPage.tsx:495-496);
  - apagar remove só o modelo.
- **Sugeridos** (`VagaRepository.sugeridos`):
  - exclui colaboradores e quem tem contratação ativa;
  - filtra pela distância (`km` da vaga) quando há coordenadas, senão pela cidade;
  - lat/lng da vaga vão sempre como `$1`/`$2`; a contagem tipa os dois (`$1::float8`) porque, filtrando só pela cidade, eles não aparecem no WHERE e o Postgres falhava com "could not determine data type of parameter $1";
  - estágio: modalidade do curso e término do estudo no futuro;
  - CLT: cargo no objetivo, nos cargos ou nas experiências, mais sexo e idade.
- **Permissão** (lib/paginas.ts): `/api/v1/vagas*` e `/api/v1/modalidades` aceitam `vagas`, `vagas-modelos` ou `vagas-modelo`; `/api/v1/cargos` aceita também `empresas`; `/api/v1/modelos` aceita `vagas-modelos` ou `vagas-modelo`. Já `/api/v1/grupos-empresas/*` exige `empresas`, então o link "Abrir vaga" dos modelos e o botão "Nova vaga" levam a uma tela que pede a página `empresas`.

## Cuidados ao mudar

- `dna_work.vaga.prioridade` só existe no Postgres. Se a cópia do Lightsail para `dna_work.vaga` for refeita do zero (apagar e recriar a tabela), a coluna e as prioridades se perdem; o mesmo vale para `beneficios_texto`.
- **Dois lugares para a mesma vaga**: `dna_work.vaga` (cadastro, base da lista e da ficha) e `public.vaga` (só abertas, base da Triagem e dos fluxos do n8n). Mudar uma coluna num lugar sem o `update` correspondente deixa as telas divergentes.
- O alinhamento **apaga** de `public.vaga` toda vaga que não está com status 0 em `dna_work.vaga`. A Triagem também filtra por `dna_work.vaga.status = 0` na consulta.
- `horarioDe`, `faixaDaSemana` e `horarioAlinhado` (vagas-abertas-sync) são usados por `VagaService` e `CadastroService`. `horarioDoEspelho` (triagem.service) é usado por Triagem, matching JEV e Dossiê. Não mude o formato `N=HH:MM-HH:MM;texto=` sem mudar os dois lados.
- `textoDoHorario` existe no backend e no frontend (`lib/horario-escala.ts`): as duas cópias precisam gerar o mesmo texto (comentário no topo do arquivo). O texto é cortado em 255 caracteres (`texto_carga` tem limite de 255 no schema).
- As colunas do Lightsail se chamam `domindo_entrada`/`domindo_saida`. O formulário de modelo e o de abertura usam `domingo_*`, e o de edição usa `domindo_*`.
- `public.vaga_repetida.tipo_vaga` é texto e `public.vaga.tipo_vaga` é inteiro.
- `AbaVaga` é compartilhado entre a abertura de vaga (tela de Grupos e Empresas) e o formulário de modelo: mexer nele afeta as duas telas.
- `reagruparVagaIds` lê `public.vaga` inteira e atualiza linha a linha. Incluir um campo em `CAMPOS_ASSINATURA` muda o agrupamento de todas as vagas.
- `ProcessosRelacionados` vem de `ProcessosPage.tsx`: mudar a assinatura dele quebra a ficha da vaga.
- A consulta de modelos recebe `salario` como texto no formato legado ("2600,00" ou "—"); a tela converte com `salarioDoModelo` só para mostrar. Se o backend passar a mandar número, ajuste essa função.

## Como testar

- `/vagas`: aplique cada filtro e confira a URL e o total. Mude a situação pelo selo numa vaga de teste (grava em `dna_work.vaga` e tira/põe a vaga na Triagem).
- `/vagas/:id`: confira a mensagem, a foto do cargo e o "Copiar foto e mensagem" (cargo sem foto mostra "Copiar mensagem"), os sugeridos e os contratados. Use Fechar/Reabrir só numa vaga de teste.
- `/vagas/:id/editar`: mude o horário (Fixo/Escala/Folga), use "Gerar texto pelos dias", salve e confira o `public.vaga.horario` da vaga, se ela estiver aberta.
- `/vagas/modelos`: crie um modelo ("Novo modelo"), tente criar outro com o mesmo cargo e modalidade (deve dar 409), edite, use "Abrir vaga" e apague. Pesquise por cargo e modalidade e use "Limpar filtros" (a modalidade volta para "Todas"). Confira o salário formatado ("R$ 2.600,00") e o horário em linhas.
- Sync: `POST /api/v1/configuracoes/sync?dry=1` (administrador) mostra o que seria feito sem gravar.
- `/vagas`: troque a prioridade de uma vaga, recarregue a página e confira que ficou salva. Use o filtro "Prioridade" e confira o total. Volte a vaga para Média depois.
- Testes do backend: `backend/test/vaga-prioridade.test.ts` (Postgres embutido: começa média, grava alta/baixa, CHECK do banco, filtro por prioridade), `backend/test/vaga-consulta.test.ts` (status, posições, unidades, cargos), `vaga-id.test.ts`, `mensagem-vaga.test.ts`, `horario-escala.test.ts`, `cargo.test.ts` e `triagem.test.ts` (horário e Notion).
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend`.

## Consumo pelo MCP

- `CadastroService.modelosSomenteLeitura` é uma leitura **pura** dos modelos (`public.vaga_repetida`): não executa o DDL de `ensureMirror` e devolve lista vazia se a tabela ainda não existe. Usada por `consultar_modelo_vaga`. Os demais métodos de modelos (`listarModelos`, `obterModelo`, `consultarModelos`, `opcoesModelos`) continuam iguais e **executam DDL** na primeira chamada: não use em leitura pelo MCP.
- Ferramentas `buscar_vagas`, `consultar_vaga`, `listar_vagas_abertas`, `listar_vagas_por_empresa` e `consultar_filtros_vagas` usam `VagaService.list/get/opcoesFiltro` (só `SELECT`) e projetam campos: **não saem** `obs`, `comparador`, `publicar`, `salario_legado`, `sexo`, `idade`, `idade_ate`, razão social nem logradouro. O local sai como bairro e cidade/UF. Filtros de cidade, bairro, remuneração, benefício e horário são aplicados em até 300 vagas.
- Cuidado: mudar campos de `presentVaga`/`VagaService.get` pode quebrar a projeção do MCP (a saída é validada de forma estrita); rode `backend/test/mcp-ferramentas-*.test.ts`.
