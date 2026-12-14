# Agente — Triagem

> Última revisão: 2026-12-14 (commit "Dossiê: deslocamento calculado na hora pelo Google até a vaga escolhida"); 2026-12-14 (cartão mostra o código da vaga); 2026-12-11 (a busca não copia mais as vagas antes de buscar; public.vaga é gravada na hora); 2026-12-08 (vaga com endereço próprio: a busca mede e mostra o endereço da vaga, não o da empresa)

## Para que serve

O operador informa o CEP da pessoa e o sistema lista as vagas abertas (CLT e/ou estágio) dentro de um raio, da mais próxima para a mais distante. Ele marca as vagas que combinam e copia um texto pronto para mandar à pessoa. Na **busca inteligente**, o currículo é lido pela IA (Luna, via OpenAI) e cada vaga recebe um score de compatibilidade do **JEV** (TypeSafe). Na aba **Gerador de dossiês**, o operador busca o candidato no CRM pelo telefone, escolhe a vaga, envia o currículo e a IA escreve o dossiê para a empresa. Se o operador pedir, o dossiê é salvo como nota no negócio do CRM.

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/triagem` | `TriagemPage` | `frontend/src/pages/TriagemPage.tsx` | Menu "Pesquisar vagas + CEP". Formulário (CEP, tipo CLT/Estágio, raio de 5 a 50 km, sexo aceito, idade), aviso de empresas pendentes, lista de vagas em cartões, painel "Texto para a pessoa". Com "Busca inteligente" ligada, aparecem o perfil do candidato (`PerfilCandidato`) e a análise JEV em cada cartão (`AnaliseDaVaga`). |
| `/triagem/dossie` | `DossiePage` | `frontend/src/pages/DossiePage.tsx` | Menu "Gerador de dossiês". Cabeçalho padrão (`CabecalhoPagina`); aviso de IA não configurada e erros com `Alerta`. Quatro passos: candidato no CRM (telefone), vaga escolhida (`SeletorVagaDossie`), currículo, conferir dados. À direita, o dossiê gerado, que pode ser editado, copiado e salvo como nota no CRM. |

O menu fica em `frontend/src/components/shell.tsx` (`triagemLinks`, linhas 16-19). As duas abas usam o mesmo id de página, `triagem`. Quando o usuário não tem a página `painel`, o grupo Triagem aparece no topo do menu (shell.tsx:188).

## Arquivos

**Frontend**
- `frontend/src/pages/TriagemPage.tsx`: página da busca. Os componentes `AvisoEmpresasPendentes`, `AvisoCep`, `CartaoVaga`, `Chip`, `ComoFunciona` e `Secao` ficam no próprio arquivo.
- `frontend/src/components/triagem-inteligente.tsx`: `useStatusIa`, `PerfilCandidato` (upload do currículo, escolaridade, turnos, tempo de experiência, habilidades) e `AnaliseDaVaga` (score, nível, confiança, explicação).
- `frontend/src/lib/triagem-matching.ts`: regras puras da tela. `organizarVagas` (avaliadas / sem avaliação / pendentes), `ordemDeExibicao`, `proximoLote`, `idsParaRepetir`, `selecaoValida`, `problemaDoPerfil`, `perfilPreenchido`, `rotuloTurnos`, `rotuloScore` e `textoParaCandidato`, que monta o texto com emojis (reexportado pela `TriagemPage`).
- `frontend/src/lib/triagem-geo.ts`: `enderecoDoCep` (ViaCEP: rua, bairro, cidade, UF), usada pelo formulário de candidato. `geocodeCep` (coordenada no navegador por AwesomeAPI → BrasilAPI → Photon) **não é mais usada pela Triagem**: o ponto agora vem do servidor (ver "Ponto da pessoa").
- `frontend/src/pages/DossiePage.tsx`: página do dossiê (`Passo`, `Indicador`, `ResumoCandidato`).
- `frontend/src/components/seletor-vaga-dossie.tsx`: seletor de vaga do passo 2 (só esta tela usa). Botão compacto com a vaga escolhida (cargo, empresa, bairro/cidade/UF, etiqueta do tipo e ID); ao clicar abre a janela "Selecionar vaga": busca (`filtrarVagas`: cargo, empresa, razão social, bairro, cidade, rua, CEP, tipo ou código, palavras em qualquer ordem e sem acento via `combinaBusca`), filtros rápidos (Todas/Estágio/CLT com contagem, Cidade e Turno com as opções que existem nas vagas, "Limpar filtros"), contagem real ("N vagas disponíveis" ou "N vagas de M"), lista com rolagem própria (vaga marcada com fundo ciano e ícone de confirmação; duplo clique já seleciona) e painel de detalhes ao lado (no celular, lista e detalhes se alternam com "Voltar à lista"). O painel mostra só os campos que a vaga tem: cargo, ID (código do cadastro e id completo), empresa/unidade (nome fantasia; não existe campo separado de unidade), razão social, localização e endereço, contratação, horário, turno, bolsa-auxílio (estágio) ou salário, benefícios, escolaridade e posições ("N disponíveis de M"). "Selecionar vaga" confirma e devolve só o id (`setVagaId`); Esc ou clique fora fecha sem mudar. Etiqueta nas cores do resto do sistema (`Badge`): Estágio em roxo e CLT em azul. ID curto: `#codigo` do cadastro, ou o começo do id quando não há código. Nada é juntado nem escondido: vagas parecidas continuam separadas.
- `frontend/src/lib/foto-cargo.ts`: `fotoDoCargo` (nome do cargo → `/cargos/<chave>.jpg`, ou null) e `copiarComFoto` (texto + foto num único item da área de transferência). Também usado pela ficha da vaga.
- `frontend/public/cargos/*.jpg`: fotos ilustrativas por cargo (1024 px, JPEG, nome = `chaveCargo` com hífens).
- `frontend/src/lib/api.ts`: `api()` com cookie (`credentials: "include"`) e envelope `{ success, data, meta }`.

**Backend**
- `backend/src/routes/index.ts`, linhas 772-879: todas as rotas `/api/v1/triagem/*`.
- `backend/src/services/triagem.service.ts`: busca geográfica (`buscar`), `empresasPendentes`, `horarioDoEspelho`, `semHomeOffice` e `localDaEmpresa`. As três últimas também são usadas pelo matching e pelo dossiê.
- `backend/src/services/triagem-matching.service.ts`: compatibilidade pelo JEV (`avaliar`, `estadoJev`).
- `backend/src/services/curriculo.service.ts`: análise do currículo pela Luna (OpenAI Responses API).
- `backend/src/services/dossie.service.ts`: vagas, candidato (CRM + `candidatos_dados`), geração do dossiê e nota no CRM.
- `backend/src/lib/jev/jev.ts`: contrato do JEV (`PERGUNTA_COMPATIBILIDADE`, `montarEstadoJev`, `interpretarRespostaJev`, `criarTransporteJev`).
- `backend/src/lib/jev/explicacao.ts`: comparação de termos feita pelo DNA Work, que não entra no score.
- `backend/src/lib/curriculo/arquivo.ts` (`prepararCurriculo`: valida o tipo pelos bytes, limite de 5 MB, DOCX vira texto), `perfil.ts` (schema JSON da Luna, normalização, `perfilSuficiente`, `textoDoCurriculo`) e `cep.ts` (`cepDoCurriculo`: CEP escrito no currículo ou procurado no ViaCEP pelo endereço).
- `backend/src/lib/dossie/deslocamento.ts`: `calcularDeslocamento` (Google Directions em modo transporte público, com reserva na Routes API), `horaDeEntrada`, `proximoDiaUtil`, `escolherRotas`, `textoDoDeslocamento`. Testes em `backend/test/dossie-deslocamento.test.ts`.
- `backend/src/lib/dossie/prompts.ts`: `PROMPT_DOSSIE_CLT` e `PROMPT_DOSSIE_ESTAGIO`, copiados do workflow "gerador-dossies" do n8n.
- `backend/src/lib/empresa-endereco.ts`: `sincronizarEnderecoEmpresas` (leva o endereço da ficha para `public.empresa` e `public.vaga`, com coordenada nova), `enderecoMudou`, `fichaCompleta`, `sincronizarEnderecoDasVagas` (vaga com endereço próprio recebe o CEP e a coordenada desse endereço em `public.vaga`), `vagaSegueEmpresaSql` (condição SQL "a vaga não tem endereço próprio"), `geocodeEndereco` (Google, endereço completo e depois CEP) e `enderecoParaGeocode`. Também usado pelo cadastro de empresa, pela edição da empresa e pelo sync de vagas.
- `backend/src/lib/triagem-geo.ts`: `distanciaKm` (haversine), `geocodeCepServidor` (Google Geocoding primeiro, AwesomeAPI de reserva, cache de 24 h em memória) e `rotuloDoCep` (ViaCEP).
- `backend/src/lib/horario-escala.ts`: `DIAS_ESCALA` e `textoDoHorario`, usados por `horarioDoEspelho`.
- `backend/src/origem/crm-dna.ts`: `crmRequest` (CRM DNA).
- `backend/src/lib/paginas.ts`: regra `/api/v1/triagem` → página `triagem`.

## API usada

| Método | Caminho | O que faz | Onde está no backend |
|---|---|---|---|
| POST | `/api/v1/triagem/vagas` | Busca rápida: vagas no raio, filtradas por tipo, sexo e idade. | routes/index.ts:772 → `TriagemService.buscar` |
| GET | `/api/v1/triagem/empresas-pendentes` | Empresas do agente com vaga aberta no cadastro (`dna_work`) que ainda não estão em `public.empresa`. | routes/index.ts:786 → `TriagemService.empresasPendentes` |
| GET | `/api/v1/triagem/ia/status` | Diz se a Luna está configurada (o modelo só é conferido na OpenAI com `?verificar=1`) e o estado do JEV (pronto, motivo, escala, lote). | routes/index.ts:789 |
| POST | `/api/v1/triagem/curriculo` | Envia o currículo (arquivo base64 **ou** texto) para a Luna e recebe o perfil e o CEP. Limite de 8 MB no corpo, 20 req/min. | routes/index.ts:799 → `prepararCurriculo` + `CurriculoService.analisar` |
| POST | `/api/v1/triagem/compatibilidade` | Score do JEV para até 30 vagas (`vagaIds`), 30 req/min. | routes/index.ts:814 → `TriagemMatchingService.avaliar` |
| GET | `/api/v1/triagem/dossie/vagas` | Lista as vagas abertas para o seletor: `local` (bairro/cidade), `endereco` (rua, número, complemento e CEP da empresa) e `detalhes` (`codigo`, `razaoSocial`, `bairro`, `cidade`, `uf`, `turno`, `horario`, `salario`, `beneficios`, `escolaridade`, `posicoes`, `disponiveis`; null quando o cadastro não tem). Os detalhes vêm de `extrasDasVagas` (public.vaga + public.empresa + `dna_work.vaga.codigo`/`quantidade_posicoes`, contratações ativas em `conratacaovaga` e o nome da escolaridade em `dna_work.flex` tipo 2); banco sem essas colunas cai para turno/salário/benefícios/razão social, sem derrubar a lista. | routes/index.ts:836 → `DossieService.listarVagas` |
| GET | `/api/v1/triagem/dossie/status` | Diz se a IA está configurada e qual é o modelo. | routes/index.ts:837 |
| GET | `/api/v1/triagem/dossie/candidato?telefone=&dealId=` | Negócios do CRM pelo telefone (ou pelo id) mais os dados do candidato. Exige telefone ou dealId. | routes/index.ts:838 → `DossieService.buscarCandidato` |
| POST | `/api/v1/triagem/dossie` | Gera o dossiê (vagaId, dealId, telefone, manual, arquivo **ou** texto). | routes/index.ts:848 → `DossieService.gerar` |
| POST | `/api/v1/triagem/dossie/nota` | Grava o dossiê como nota no negócio do CRM. | routes/index.ts:873 → `DossieService.salvarNota` |

## Dados

**Postgres**
- `public.vaga`: o que a busca lê (`id`, `vaga_id`, `tipo_vaga` (1 = Estágio, 2 = CLT), `cargo`, `salario`, `beneficios`, `sexo`, `idade`, `idade_ate`, `horario`, `tipo_trabalho`, `latitude`, `longitude`, `empresa_id`). O matching e o dossiê leem também `atividades`, `descricao`, `requisitos`, `escolaridade` e `carga_horaria`. Só entram vagas com latitude e longitude preenchidas ou com `cep` igual ao CEP pesquisado (`vagasAbertas`). Segundo dossie.service.ts:327, "public.vaga só guarda as abertas; o sync tira as fechadas".
- `dna_work.vaga.prioridade` (`alta`, `media`, `baixa`; padrão `media`): lida na busca por `LEFT JOIN dna_work.vaga dv ON dv.id_vaga = v.id::text`. É definida em Consultar Vagas (`/vagas`); a Triagem só lê.
- `public.empresa`: `nome_fantasia`, `local`, `id` e `cnpj`. O endereço (`cep`, `logradouro`, `numero`, `complemento`, `local`) e a coordenada são uma cópia do cadastro, conferida contra `dna_work.empresa` (a ficha) a cada busca. Para achar as empresas pendentes, a empresa do Lightsail conta como cadastrada se o `id_empresa` estiver em `public.empresa.id` ou se o CNPJ (quando tem) bater. Empresa sem CNPJ só é reconhecida pelo id.
- `public.cargo`: `descricao` e `requisitos` servem de reserva quando a vaga não tem descrição nem requisitos (matching e dossiê).
- `dna_work.flex`: `id_flex` → `valor`, que traduz o código de escolaridade da vaga antes de mandar ao JEV.
- `public.candidatos_dados`: lida pelo dossiê, nunca gravada aqui. Campos: `dealId`, `telefone`, `resumo_cv`, `nome`, `idade`, `escolaridade`, `turno`, `sexo`, `"teste comportamental"`, `info_conducoes`, `resumo_entrevista`, `id_vaga_escolhida`, `id_empresa`, entre outros. A consulta fica em `SQL_CANDIDATO` (dossie.service.ts:74).

**Lightsail: não é mais usado** (desligado em 18/11/2026). `empresasPendentes` lê `dna_work.empresa` + `dna_work.vaga` (`sede = 10`, `status = 0`).
- A busca não copia mais as vagas antes de buscar: `public.vaga` é gravada na hora por quem abre, reabre, fecha ou contrata vaga (`VagasAbertasSyncService.espelhar`, ver `docs/agentes/vagas/agente.md`). A consulta só traz vaga com `dna_work.vaga.status = 0` (contratada, pausada ou fechada não aparece).

**Serviços externos**
- **OpenAI (Responses API)**: análise do currículo (Luna) e geração do dossiê. Variáveis `OPENAI_API_KEY`, `OPENAI_API_URL`, `LUNA_MODEL` e `LUNA_TIMEOUT_MS`. As chamadas usam `store: false`.
- **JEV (TypeSafe)**: `POST {JEV_API_URL}/v1/systemone`. Variáveis `JEV_API_URL`, `JEV_API_KEY`, `JEV_MODEL`, `JEV_TIMEOUT_MS`, `JEV_CONCORRENCIA` (paralelismo) e `JEV_LOTE` (vagas por lote na tela, padrão 10).
- **CRM DNA**: `GET /api/deals?search=<telefone>&perPage=10`, `GET /api/deals/:id` (inclui `dealPanelFields`) e `POST /api/deals/:id/notes`. Variáveis `CRM_DNA_API_URL`/`CRM_BASE_URL` e `CRM_DNA_API_TOKEN`/`CRM_API_KEY` (lidas em `origem/crm-dna.ts`).
- **Google Directions / Routes API** (dossiê): rota de transporte público com a mesma `GOOGLE_MAPS_API_KEY`. Tenta `maps/api/directions/json?mode=transit`; se a chave não tiver a Directions API liberada (`REQUEST_DENIED`), usa `routes.googleapis.com/directions/v2:computeRoutes` com `travelMode: TRANSIT`. Uma das duas APIs precisa estar ativa no projeto do Google.
- **Geocodificação**: só no servidor. Google Geocoding primeiro (`GOOGLE_MAPS_API_KEY`, o resultado tem que ser do próprio CEP) e AwesomeAPI de reserva. A BrasilAPI não é usada. O rótulo da origem vem do ViaCEP. Para o CEP do currículo, ViaCEP por endereço.
- **n8n**: não é chamado. A lógica copia os workflows "gerador-dossies", "enviar vagas automaticas" (nó Jev) e "resumo cv + match".

**Gravações**: o currículo e a compatibilidade não gravam nada. A busca só grava quando o endereço da ficha (`dna_work.empresa`) diverge da cópia da triagem: aí atualiza `public.empresa` (endereço, `local`, `latitude`, `longitude`) e `public.vaga` (`cep`, `latitude`, `longitude`) daquela empresa. A outra escrita da seção é a nota no CRM (`/dossie/nota`).

## Regras e comportamentos importantes

- **Endereço da empresa na busca**: cada cartão mostra, embaixo do bairro/cidade (`location`), a rua, o número, o complemento e o CEP da empresa (`address`, montado por `enderecoDaEmpresa` em `triagem.service.ts` a partir de `public.empresa`; sem CEP na empresa, usa o da vaga). Vaga com **endereço próprio** mostra o dela: ver o item abaixo. Sem endereço, o cartão diz "Endereço da empresa não cadastrado". O texto copiado para a pessoa (`textoParaCandidato`) traz o endereço completo numa linha: `📍 Rua, número - bairro, cidade · CEP` (`enderecoParaTexto` em `frontend/src/lib/triagem-matching.ts`; sem `address`, fica só o bairro/cidade). No Gerador de dossiês, `listarVagas` devolve `endereco` do mesmo jeito: o filtro procura também nele e, com a vaga escolhida, aparece "Local da empresa" abaixo da lista.
- **Onde a pessoa mora no dossiê** (`cepDaPessoa`, `bairroCidadeDoCep` em `dossie.service.ts`): o CEP de `public.candidatos_dados` é numérico, então CEP que começa com 0 (01310-100) chegava como 1310100 e não servia. Agora o `SQL_CANDIDATO` devolve o CEP como texto com 8 dígitos (`lpad`), `cepDaPessoa` repõe o zero também no que vem do CRM (campo `cep` do painel do negócio, que completa o banco quando falta). Com o CEP, o ViaCEP dá "Bairro, Cidade/UF": a busca devolve `pessoa: { cep, bairroCidade }` (a tela mostra "Mora em: …", ou um aviso quando não há CEP ou o ViaCEP não acha, e usa o bairro como sugestão no campo "Bairro e cidade") e o `gerar` manda `bairro_cidade` à IA quando o operador não digitou. O CEP em si continua fora do prompt (`FORA_DO_PROMPT`). Sem negócio (como no MCP), nada disso é consultado.
- **Filtro de vagas do Dossiê** (agora dentro do `SeletorVagaDossie`): usa `combinaBusca` (cada palavra em cargo, empresa, razão social, local, endereço, código ou tipo, em qualquer ordem e sem acento), com o histórico do navegador desligado.
- **Filtros da busca** (triagem.service.ts:136-165):
  - distância em linha reta menor ou igual a `raioKm` (1 a 100, padrão 10; a tela oferece 5/10/15/20/30/50);
  - sexo: só exclui quando a vaga tem sexo definido diferente de `I` e diferente do pedido;
  - idade: compara com `idade` e `idade_ate` da vaga, quando são inteiros maiores que zero.
- **Vagas repetidas**: vagas com o mesmo `vaga_id` aparecem uma vez só, a unidade mais próxima (`ordenarResultado`). A que aparece fica com a maior prioridade entre as unidades do grupo (uma alta basta para o grupo ser alta; baixa + média conta como média).
- **Prioridade** (`ordenarResultado` e `FAIXA_PRIORIDADE` no backend; `faixaDePrioridade`, `prioridadeAlta`, `prioridadeBaixa` e `organizarVagas` no front):
  - a vaga segue todas as regras acima para entrar no resultado; a prioridade não fura raio, tipo, sexo nem idade;
  - se entrar, fica na sua faixa: **alta no topo, média no meio, baixa no fim**. Dentro de cada faixa vale a ordem normal: distância na busca rápida; na busca inteligente, score (e distância no empate) dentro de "Avaliadas", e a ordem do backend em "Sem avaliação" e "Ainda não analisadas". Uma baixa com score alto continua abaixo das médias;
  - como a lista do backend já começa pelas altas, o primeiro lote mandado ao JEV (`proximoLote`) também começa por elas, e as baixas ficam para os últimos lotes;
  - o cartão mostra o selo "Prioridade alta" (vermelho) ou "Prioridade baixa" (cinza, discreto). Média não tem selo.
- O cartão mostra o código da vaga ao lado do cargo ("Código RSE-1730"), vindo de `dna_work.vaga.codigo` (campo `codigo` de `VagaProxima`; vazio se a vaga não tem código).
- **Home office** (`tipo_trabalho = "remoto"`): ganha linha própria e o trecho "home office" sai do horário (`semHomeOffice`).
- **Salário**: zero ou vazio vira "salário a combinar". `beneficios` preenchido acrescenta "+ benefícios" ao texto.
- **Horário do espelho** (`horarioDoEspelho`, triagem.service.ts:68): se `horario` tem `texto=…`, usa esse texto. Senão, monta a grade a partir de `1=HH:MM-HH:MM;2=…` (1 = domingo … 7 = sábado) com `textoDoHorario`.
- **Ponto da pessoa** (`origem` + `geocodeCepServidor`): o servidor localiza o CEP e guarda o resultado por 24 h em memória. A tela não manda mais coordenada; `lat`/`lng` no corpo ainda são aceitos, mas só valem se o servidor não localizar. Sem ponto, a resposta é 422 `CEP_NAO_LOCALIZADO`.
  - Por quê (2026-11-13): AwesomeAPI e BrasilAPI erram o ponto de vários CEPs. Para 04854-410 (Jardim Azano I), as duas deram um ponto perto do centro, a 26–27 km, e a Triagem mostrou vagas da Barra Funda "a 1,2 km". Em 10 CEPs reais, a BrasilAPI errou de 2,5 a 27 km em 9 e a AwesomeAPI errou em 2.
- **Mesmo CEP = 0 km** (`distanciaDaVaga`): vaga com `cep` igual ao CEP pesquisado fica a 0 km, mesmo sem coordenada. O ponto da pessoa é o centro do CEP (AwesomeAPI/BrasilAPI) e o da empresa é o endereço completo (Google); para o mesmo endereço os dois chegam a divergir mais de 1 km.
- **Vaga com endereço próprio** (2026-12-08): a vaga aberta pelo cadastro público num local que não é o do CNPJ grava esse local em `dna_work.vaga_endereco` (ligado pelo `comparador`). Conta como endereço próprio quando o CEP dele tem 8 dígitos e é **diferente** do CEP da empresa. Nesse caso:
  - `public.vaga` recebe o CEP e a coordenada do endereço da vaga (`sincronizarEnderecoDasVagas`, no passo 2b da gravação de `public.vaga`, que roda a cada vaga aberta ou reaberta). A distância passa a sair desse local, e o n8n, que lê `public.vaga`, também vê o local certo;
  - o cartão mostra o bairro/cidade e a rua da vaga (`localDoCartao`), não os da empresa;
  - `sincronizarEnderecoEmpresas` não toca nessa vaga (`vagaSegueEmpresaSql`): antes ela voltava para o endereço da empresa a cada busca.
  - Caso de origem: Operador de Telemarketing da Telebank (código Pmxdnwxcd), empresa na Barra Funda e vaga na Rua da Consolação.
- **Endereço atual da empresa** (`sincronizarEnderecoEmpresas`, chamado no começo de `buscar`, na edição da empresa e no começo do sync de vagas): a coordenada da vaga é copiada da empresa quando a vaga entra em `public.vaga`. Se o endereço mudar depois na ficha, a busca media pela unidade antiga. Agora, quando a ficha (CEP, rua e número, ignorando máscara, acento e caixa) diverge de `public.empresa`, ou alguma vaga da empresa tem outro CEP, o endereço é geocodificado de novo pelo Google e gravado na empresa e em todas as vagas dela.
  - Ficha incompleta (sem CEP de 8 dígitos, rua ou cidade) não sobrescreve nada.
  - Sem `GOOGLE_MAPS_API_KEY`, ou se o Google não achar o endereço, nada muda e a empresa só é tentada de novo depois de 1 hora (memória do processo). Logs: "endereço da empresa: …".
  - Só vale para empresa que está nos dois lados com o mesmo id (`public.empresa.id` = `dna_work.empresa.id_empresa`).
- **Busca inteligente**:
  - exige currículo com pelo menos 30 caracteres ou habilidades com pelo menos 3, e o turno de estudo quando a escolaridade é `cursando_medio` (front: `problemaDoPerfil`; back: refine no zod e `perfilSuficiente`);
  - depois da busca, a tela analisa o primeiro lote (`JEV_LOTE`) e o resto fica em "Ainda não analisadas", com o botão "Analisar mais N";
  - a busca rápida nunca chama IA nem JEV.
- **Status da avaliação**: `avaliada`, `indisponivel` (JEV sem configuração), `dados_insuficientes` (vaga sem atividades, descrição e requisitos, ou perfil fraco), `falhou` (timeout ou erro; pode ser repetida), `resposta_invalida` e `nao_encontrada`.
- **Score do JEV**: vai de 0 a 4 (cinco níveis) e **não é percentual**. As avaliadas são ordenadas pela posição na escala; no empate, pela distância. A explicação textual é do DNA Work e não é o motivo do score (`AVISO_EXPLICACAO`).
- **Seleção**: guardada por id. Reordenar não desmarca, e as vagas que saem do resultado deixam de contar (`selecaoValida`). O texto copiado segue a ordem da tela.
- **Foto do cargo**: com **uma única** vaga marcada e foto para o cargo (`fotoDoCargo(vaga.title)`), a foto aparece acima do texto e o botão vira "Copiar foto e texto". Ele grava **um único item** na área de transferência com `text/plain` e `image/png` (o JPEG é redesenhado em PNG num canvas, porque o navegador só aceita PNG). Com duas ou mais vagas, ou cargo sem foto, copia só o texto. Se o navegador recusar a imagem, também cai para o texto.
  - As mensagens são enviadas pelo chat do CRM próprio. Até 2026-11-12, ao colar, o CRM ficava só com a imagem e descartava o `text/plain`. A correção (usar o texto colado como legenda da imagem) foi pedida a quem cuida do CRM. Não troque por dois botões: o formato de um item com os dois tipos é o que o CRM vai ler.
- **Currículo**:
  - PDF, DOCX, PNG, JPG e WEBP até 5 MB; `.doc` é recusado. O tipo é detectado pelos bytes, não pela extensão;
  - a Luna não extrai idade, sexo, telefone nem e-mail;
  - se o modelo não aceitar structured output (HTTP 400), a chamada é repetida pedindo o JSON no texto;
  - o CEP do currículo preenche o campo só se estiver vazio; se o operador já digitou outro, a tela oferece "Usar este CEP".
- **Dossiê**:
  - dados do candidato: `candidatos_dados` do negócio mais as linhas do mesmo telefone, com e sem o 55, juntadas campo a campo, completadas pelos `dealPanelFields` do CRM. `id_vaga_escolhida` do CRM sempre ganha do banco (dossie.service.ts:137);
  - a vaga do `id_vaga_escolhida` (pelo `id` ou pelo `vaga_id`) já vem selecionada;
  - campos manuais preenchidos ganham dos dados do banco;
  - texto colado ou DOCX vira `resumo_cv`; PDF e imagem vão anexados e substituem o `resumo_cv` do banco;
  - telefone, CEP e ids não entram no prompt (`FORA_DO_PROMPT`);
  - **deslocamento** (`deslocamentoAteAVaga`): o `info_conducoes` do banco vem de uma automação de fora e podia ser de outra vaga ou de negócio antigo (o `juntarLinhas` completa com linhas velhas) — em 2026-12-14 um dossiê saiu com 1h56 e 3 conduções para um trajeto de 42 min no Maps. Agora o sistema calcula na hora, pelo Google (`GOOGLE_MAPS_API_KEY`), do CEP da pessoa até o endereço da vaga escolhida (rua, número, local e CEP), chegando no horário de entrada da vaga (primeiro HH:MM de `public.vaga.horario`, ou 08:00) no próximo dia útil. Principal = rota mais rápida; alternativa = a de menos conduções se gastar até 15 min a mais. O texto calculado substitui `info_conducoes` no JSON da IA. Sem cálculo (sem CEP, sem chave, Google sem rota), só usa o gravado quando o `id_vaga_escolhida` do negócio é a mesma vaga; senão o deslocamento sai do dossiê. A resposta traz `deslocamento: { origem: "google" | "banco" | "nenhum", texto }` e a tela mostra de onde veio, abaixo do texto;
  - vaga de estágio (`tipo_vaga = 1`) usa o prompt de estágio; as demais, o de CLT;
  - sem nome dá 422 `SEM_NOME`; sem currículo dá 422 `SEM_CURRICULO`; resposta `ERRO_DADOS_INCONSISTENTES` da IA dá 422 `DADOS_INCONSISTENTES`;
  - o botão "Salvar como nota no CRM" só aparece quando há `dealId`.
- **Permissão**: todas as rotas `/api/v1/triagem/*` exigem login e a página `triagem` (app.ts onRequest + lib/paginas.ts). O administrador passa direto.
- **Limites por minuto**: currículo 20, compatibilidade 30, busca de candidato no dossiê 60, gerar dossiê 20, nota 20.

## Cuidados ao mudar

- `horarioDoEspelho`, `localDaEmpresa` e `semHomeOffice` são exportados de `triagem.service.ts` e usados por `triagem-matching.service.ts` e `dossie.service.ts`. Mudar o formato de `public.vaga.horario` (gravado pelos syncs e pelo cadastro de vaga) afeta as três telas.
- Endereço próprio da vaga = `vaga_endereco` com CEP diferente do da empresa. Se a empresa mudar de endereço depois, uma vaga antiga cujo `vaga_endereco` copiou o endereço velho da empresa passa a contar como endereço próprio e fica no endereço velho. Para corrigir, acerte o `vaga_endereco` da vaga.
- A busca depende de `public.empresa` e `public.vaga` terem o endereço da ficha. Quem grava endereço de empresa em outro lugar deve chamar `sincronizarEnderecoEmpresas` (ou deixar o próximo ciclo/busca corrigir).
- O contrato de `POST /triagem/vagas` (`{ originLabel, jobs: [{ id, title, company, location, address, contractType, salaryLabel, hasBenefits, homeOffice, schedule, schedules, distanceKm, prioridade }] }`) é coberto por `triagem-rotas.test.ts`. Não renomeie campos.
- `textoParaCandidato` define a mensagem que vai ao candidato (emojis, numeração, fechamento). Ela é testada em `frontend/test/triagem-matching.test.ts`.
- As regras de perfil suficiente existem em dois lugares: `perfilPreenchido` no front e `perfilSuficiente` no back. Mudou um, mude o outro.
- Foto nova de cargo: salve em `frontend/public/cargos/<chave-com-hifens>.jpg` e acrescente a chave em `FOTOS` (`lib/foto-cargo.ts`). Nomes diferentes para a mesma função (ex.: Estagiário Marketing → Assistente de Marketing) ficam em `MESMA_FOTO`.
- Os prompts do dossiê são cópias do n8n. Ao mudar o texto no n8n, atualize `lib/dossie/prompts.ts`.
- O matching e o dossiê têm consulta "básica" para quando faltam colunas (`descricao`, `requisitos`) ou a tabela `cargo` (erros 42703/42P01). Não remova essa reserva sem garantir o schema.
- Nunca registre em log o conteúdo do currículo nem do estado mandado ao JEV. Os comentários e as mensagens de erro foram feitos para não expor esses dados.
- Os nomes de variável do CRM aparecem de dois jeitos: a mensagem de erro do dossiê cita `CRM_BASE_URL`/`CRM_API_KEY`, e o código aceita também `CRM_DNA_API_URL`/`CRM_DNA_API_TOKEN`.

## Como testar

- Abra `/triagem`, digite um CEP e clique em "Buscar vagas". Marque vagas e confira o texto e o botão "Copiar texto". Com uma só vaga marcada (ex.: Operador de Caixa), confira a foto e o "Copiar foto e texto"; no Windows, a área de transferência deve ter imagem e texto (`[System.Windows.Forms.Clipboard]::GetImage()` e `ContainsText()`).
- Vaga com endereço próprio: busque pelo CEP 01415-910 com 10 km. O Operador de Telemarketing da Telebank deve aparecer a cerca de 1 km, com "Consolação, São Paulo SP" e a Rua da Consolação no cartão (não a Barra Funda da empresa). Teste de unidade: `localDoCartao` em `backend/test/triagem.test.ts`.
- Ligue "Busca inteligente", envie um PDF de currículo e confira o CEP preenchido, os campos do perfil e as seções "Avaliadas pelo JEV", "Sem avaliação" e "Ainda não analisadas". Sem `JEV_API_URL`/`JEV_API_KEY`, aparece o aviso "Score JEV indisponível".
- Abra `/triagem/dossie`, busque um telefone, escolha a vaga, envie o currículo e gere o dossiê. Só use "Salvar como nota no CRM" com um negócio de teste.
- Testes do backend: `backend/test/triagem.test.ts` (horário, distância, Notion, ordem por prioridade alta/média/baixa), `triagem-inteligente.test.ts` (arquivo, currículo, JEV), `triagem-rotas.test.ts` (permissão, contrato, 503 sem chave) e `dossie.test.ts` (inclui os detalhes da lista de vagas e o banco sem as colunas do cadastro). Frontend: `frontend/test/seletor-vaga-dossie.test.ts` (ID curto, localização, busca e filtros do seletor).
- Teste do frontend: `frontend/test/triagem-matching.test.ts` (inclui alta no topo e baixa no fim da busca inteligente).
- Prioridade: em `/vagas`, ponha uma vaga aberta como Alta e outra como Baixa; em `/triagem`, busque por um CEP perto delas e confira a Alta em primeiro (selo vermelho) e a Baixa em último (selo cinza). Volte as duas para Média depois.
- Comandos: `npm run lint -w frontend`, `npm run lint -w backend`, `npm test -w backend`, `npm test -w frontend`.

## Consumo pelo MCP

- `TriagemService.buscar` (usada por `POST /api/v1/triagem/vagas`) **continua igual**: sincroniza endereços das empresas (Google + `UPDATE` em `public.empresa`/`public.vaga`), alinha `public.vaga` às vagas abertas (`INSERT`/`UPDATE`/`DELETE`) e só então mede.
- A medição foi movida para o método privado `buscarNoPostgres`; `buscar` chama os dois passos de sincronização e depois ele. O novo `buscarSemSincronizar(input)` chama **só** `buscarNoPostgres`: apenas `SELECT`, sem `INSERT`/`UPDATE`/`DELETE`. Ainda consulta serviços externos de CEP/mapas (Google, AwesomeAPI, ViaCEP), que não gravam no banco.
- O MCP usa `buscarSemSincronizar` (ferramenta `buscar_vagas_por_cep`), `TriagemMatchingService.avaliar` (`consultar_compatibilidade_profissional`, com mascaramento de dados pessoais e remoção de trechos sobre características protegidas **antes** do envio ao JEV) e `DossieService` (`consultar_dados_dossie` e `gerar_dossie`, que **nunca** chama `salvarNota` nem o CRM e não envia sexo, idade, telefone ou CEP à IA). Detalhes e limites por hora em [docs/mcp/ferramentas.md](../../mcp/ferramentas.md).
- Cuidado: ao mudar `buscar`/`buscarNoPostgres`, rode `backend/test/triagem*.test.ts` e `backend/test/mcp-ferramentas-db.test.ts` (prova que `buscarSemSincronizar` não grava e que `buscar` continua alinhando as vagas).
