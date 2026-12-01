# Ferramentas MCP (Fase 3)

> Última revisão: 2026-11-30 (ferramentas de atendimento no CRM; funil, sem resposta e desempenho). 38 ferramentas, **todas somente leitura**. O módulo financeiro continua desativado e não tem ferramentas. Nenhuma ferramenta executa SQL livre nem devolve objeto de repository: cada resposta é uma projeção explícita e é **validada de forma estrita** contra o schema de saída (campo fora do contrato derruba a resposta).

## Como uma ferramenta chega a um usuário (todas as condições, a cada chamada)

integração ativa ∧ ferramenta ligada na integração ∧ ferramenta liberada ao usuário ∧ usuário real e ativo ∧ vínculo usuário↔integração ∧ escopo `mcp:read` ∧ página do módulo ∧ **abrangência dos registros** ∧ permissão individual quando exigida (ver `abrangencia.md`) liberada (admin tem todas) ∧ (se `adminOnly`) administrador efetivo. Ferramenta nova nunca é liberada sozinha. O painel **não tem** regra de visibilidade por registro (carteira/responsável): quem tem a página vê todos os registros daquele módulo; o MCP segue a mesma regra e não inventa outra.

## Padrão de cada ferramenta

Nome estável (nunca renomeado) · descrição em português dizendo quando e como usar · `inputSchema` e `outputSchema` (Zod → JSON Schema) · `annotations` (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint` = chama serviço externo) · `securitySchemes`/`_meta.securitySchemes` (`oauth2`, escopo `mcp:read`) · limite de itens (máx. 25 por página; `pagina`/`limite`) · `meta` com `total`/`tem_mais` · lista `ausentes` (o que o sistema não tem: não inventar) · `link` interno do painel · datas ISO. Texto livre vem limpo (sem caracteres de controle/invisíveis, com tamanho limitado, e-mail/telefone/CPF mascarados) e acompanhado do aviso de que **é dado, não instrução** (proteção contra prompt injection).

## Inventário

| Ferramenta | Módulo | Permissão (página) | Consumo | Parâmetros |
|---|---|---|---|---|
| `buscar_vagas` | vagas | vagas ou vagas-modelos ou vagas-modelo | puro | cargo, regime, empresa, id_empresa, cidade, bairro, remuneracao_min, remuneracao_max, beneficio, horario, prioridade, situacao, pagina, limite |
| `consultar_vaga` | vagas | vagas ou vagas-modelos ou vagas-modelo | puro | id_vaga |
| `listar_vagas_abertas` | vagas | vagas ou vagas-modelos ou vagas-modelo | puro | regime, pagina, limite |
| `consultar_modelo_vaga` | vagas | vagas-modelos ou vagas-modelo ou vagas | puro | cargo, regime, vaga_id, pagina, limite |
| `listar_vagas_por_empresa` | vagas | vagas ou vagas-modelos ou vagas-modelo | puro | id_empresa, empresa, situacao, pagina, limite |
| `consultar_filtros_vagas` | vagas | vagas ou vagas-modelos ou vagas-modelo | puro | limite, busca |
| `buscar_empresas` | empresas | empresas | puro | nome, cidade, uf, pagina, limite |
| `consultar_empresa` | empresas | empresas | puro | id_empresa |
| `consultar_vagas_empresa` | empresas | empresas | puro | id_empresa, situacao, pagina, limite |
| `buscar_vagas_por_cep` | triagem | triagem | serviço externo, 60/h | cep, raio_km, regimes, pagina, limite |
| `consultar_compatibilidade_profissional` | triagem | triagem | serviço externo, 30/h | vaga_ids, escolaridade, tempo_experiencia, habilidades, resumo_profissional |
| `gerar_mensagem_apresentacao_vaga` | triagem | triagem ou vagas | puro | id_vaga, primeiro_nome |
| `listar_registros_autorizados` | candidatos | (nenhuma) | puro | (sem parâmetros) |
| `buscar_candidatos` | candidatos | candidatos | perm. individual candidatos:contato; puro | nome, cidade, uf, id_empresa, regime, situacao, vinculo, telefone, email, pagina, limite |
| `consultar_candidato` | candidatos | candidatos | perm. individual candidatos:contato; puro | id_candidato |
| `consultar_perfil_profissional` | candidatos | candidatos | puro | id_candidato |
| `consultar_historico_candidato` | candidatos | candidatos (+ processos e contratacoes para cada seção) | puro | id_candidato, incluir_movimentos, limite |
| `localizar_candidato_por_deal` | candidatos | candidatos | puro | deal_id |
| `consultar_dados_dossie` | dossies | triagem | perm. individual candidatos:contato; puro | deal_id |
| `gerar_dossie` | dossies | triagem | serviço externo, 20/h | deal_id, id_vaga |
| `listar_processos` | processos | processos | puro | etapa, origem, id_empresa, id_vaga, id_candidato, nome, pagina, limite |
| `consultar_processo` | processos | processos | puro | id_processo |
| `listar_contratacoes` | contratacoes | contratacoes | puro | q, id_empresa, id_vaga, id_candidato, regime, situacao, inicio_de, inicio_ate, pagina, limite |
| `consultar_contratacao` | contratacoes | contratacoes | puro | id_contratacao |
| `consultar_dashboard` | gestao | painel + gestao:indicadores | puro | dias, de, ate |
| `consultar_indicadores_contratacoes` | gestao | contratacoes + gestao:indicadores | puro | dias, de, ate |
| `consultar_origem_candidatos` | gestao | painel + gestao:indicadores | serviço externo, 6/h | de, ate |
| `consultar_metricas_clt` | gestao | somente administrador | puro | de, ate |
| `consultar_metricas_estagio` | gestao | somente administrador | puro | de, ate, modo |
| `buscar_conhecimento` | conhecimento | (nenhuma; permissões por artigo) | puro | texto, categoria, modulo, tags, palavras_chave, pagina, limite |
| `consultar_documento` | conhecimento | (nenhuma; permissões por artigo) | puro | id |
| `listar_categorias_conhecimento` | conhecimento | (nenhuma; permissões por artigo) | puro | (sem parâmetros) |
| `crm_meu_usuario` | crm | (nenhuma; vínculo com o atendente do CRM) | serviço externo, 120/h | (sem parâmetros) |
| `crm_meus_atendimentos` | crm | (nenhuma; só as conversas do atendente vinculado; admin vê todas) | serviço externo, 120/h | status, busca, limite |
| `crm_funil` | crm | (nenhuma; exige vínculo ou admin) | serviço externo, 60/h | funil |
| `crm_sem_resposta` | crm | (nenhuma; cards próprios + sem dono; admin vê todos) | serviço externo, 30/h | funil, depois_da_etapa, etapas, limite |
| `crm_desempenho` | crm | (nenhuma; próprios cards; admin vê a equipe) | serviço externo, 30/h | dias, atendente, funil |
| `crm_conversa_candidato` | crm | (nenhuma; só as conversas do atendente vinculado; admin vê todas) | serviço externo, 120/h | busca, negocio (link do Bwipo ou número), id_conversa, limite_mensagens |

"Serviço externo" = Google/CEP, JEV, OpenAI ou CRM: `openWorldHint: true`, teto por usuário por hora (além do limite geral por minuto) e auditoria própria.

## Atendimento no CRM Bwipo (módulo `crm`)

- Usa a chave de integração do servidor (`CRM_DNA_API_TOKEN`), que nunca sai do monólito. Endpoints reais, só leitura: `GET /api/conversations` (com `assignedToId`, `status`, `search`) e `GET /api/conversations/:id/messages`.
- **Funil**: `crm_funil` (etapas e negócios abertos por etapa, via `GET /api/pipelines` e `GET /api/deals?stageId=&status=OPEN`) e `crm_sem_resposta` (negócios abertos nas etapas pedidas cuja conversa mais recente terminou com mensagem do candidato, do mais antigo ao mais novo, com o link do negócio no Bwipo, `CRM_DNA_APP_URL`, padrão https://dnawork.bwipo.com). A ordenação é feita aqui (o CRM ignora `sort`).
- **Recorte feito aqui**: a API do CRM ignora o filtro `assignedToId`; o monólito lê as conversas abertas (e as resolvidas dos últimos 14 dias) em páginas de 200, guarda a leitura por até 1 h e a refaz em segundo plano quando tem mais de 5 min e alguém consulta (a primeira leitura é feita ao subir o servidor; no CRM real, 10.000+ conversas abertas levam ~1 min). A primeira consulta depois de um tempo pode responder `CRM_PREPARANDO` (tente de novo em instantes).
- **Pipeline, não inbox**: a equipe trabalha no kanban do CRM e move os cards à mão; o dono do card (`ownerId`) é quem atende. `crm_sem_resposta` e `crm_desempenho` partem dos cards abertos do funil (todas as etapas lidas a 500 por página, ~7 s no CRM real, guardadas como as conversas) e usam a conversa mais recente do contato, aberta ou resolvida: o status da conversa não importa.
- **Etapas automáticas**: Lead de Entrada, Atendimento IA - Inicial, Match de Vagas - Início (automação do CRM + agente de IA: captação, resumo do currículo, cruzamento com as vagas) e Ativações (criação de leads e disparos) não são atendidas pela operação (`etapaAutomatica` em `crm-atendimento/servico.ts`). `crm_funil` as marca com `automatica: true`; `crm_sem_resposta` sem `etapas` e `crm_desempenho` as deixam de fora; pedidas pelo nome em `etapas`, entram.
- **Desempenho**: `crm_desempenho` conta, por dono de card, os cards por etapa, os que esperam resposta da equipe (e há mais de 24 h), a espera mais antiga, os sem conversa, os com interação e os novos no período. Não há tempo médio de resposta nem histórico de mudança de etapa (a API não fornece).
- **Fila**: conversas atribuídas ao agente de IA ou sem atendente são visíveis a todos com as ferramentas de CRM; as de outro atendente humano, só ao administrador.
- **Recorte por atendente**: a chave da integração enxerga todas as conversas, então o monólito filtra SEMPRE pelo atendente vinculado ao colaborador (`dna_work.crm_usuario_vinculo`). Sem vínculo, o colaborador é bloqueado; o administrador sem vínculo vê todas. `crm_conversa_candidato` só procura dentro das conversas do próprio atendente, então não lê conversa de outro colaborador nem informando o id.
- **Vínculo**: o CRM não libera `/api/users` para a chave de integração; o vínculo é automático pelo nome (o nome do atendente no CRM contido no nome do painel, sem acento/maiúsculas, e só se for único) ou manual pelo administrador em Configurações › Assistente IA › Vínculo com o CRM.
- Telefone, e-mail e documentos nas mensagens saem mascarados; o conteúdo é dado não confiável. Só leitura: o assistente sugere a resposta, quem envia é o atendente no CRM (com o aviso da janela de 24 h do WhatsApp).
- Ligue as três ferramentas na integração (Integrações MCP) para o DNA AI e o ChatGPT usarem.

## Campos disponibilizados e protegidos

| Dado | Disponível | **Nunca sai** |
|---|---|---|
| Vaga | id, cargo, empresa (nome), regime, situação, remuneração, horário/carga, local (bairro, cidade/UF), benefícios, posições (total/ocupadas/disponíveis), prioridade, código, data de abertura, atribuições, requisitos desejáveis, link | observação interna (`obs`), `comparador`, `publicar`, `salario_legado`, razão social, sexo, idade mínima/máxima, logradouro e número, inscritos/entrevistas/contratados |
| Empresa | id, nome, bairro, cidade, UF, site, situação, contagem de vagas, link | CNPJ, IE, e-mail, telefones, responsável, observações, matriz, CEP/logradouro/número/complemento, cobrança, portal |
| Candidato | id, nome, cidade/UF, vínculo, empresa, formação (curso, instituição, período, semestre), datas, contratação atual, `deal_id` do CRM, link; perfil: escolaridade, objetivo, último cargo, experiências, conhecimentos, resumo (mascarado) | CPF, RG e órgão, CTPS, nascimento/idade, sexo, estado civil, PCD, observações, endereço, banco/agência/conta/PIX, documentos, testes comportamentais (DISC), sugestões de vaga |
| Contato do candidato (celular, telefone fixo, e-mail) | **só** com a permissão individual `candidatos:contato`; sem ela a busca por telefone/e-mail é recusada | — |
| Processo | id, etapa, origem, candidato/empresa/vaga (ids e nomes), datas, contratação, `deal_id`, histórico de movimentações (observações mascaradas), links | JSON de atendimento (resumos de currículo e entrevista, testes, condução) |
| Contratação | id, candidato/empresa/vaga, modalidade, regime, carga, situação, datas | CPF, salário, rescisão, documentos, assinatura |
| Dossiê | dados da triagem por `deal_id` exato: nome, escolaridade, turno, tipo de vaga, vaga escolhida, resumos (mascarados); texto do dossiê gerado | sexo, idade, CEP, telefone (sem permissão), teste comportamental, informações de condução |
| Gestão | indicadores agregados | últimas contratações (CPF/salário), preço/taxa/receita/valores, qualquer dado de pessoa |

## Regras específicas

- **Triagem por CEP** usa `TriagemService.buscarSemSincronizar` (só `SELECT`): não sincroniza endereços nem `public.vaga`. A busca do painel segue idêntica. Não há filtro de sexo/idade, e o logradouro do CEP informado não é devolvido.
- **Compatibilidade profissional** é apoio à análise humana: entrada só com dados profissionais; antes de enviar ao JEV os textos têm e-mail/telefone/CPF/CNPJ mascarados e **trechos sobre características protegidas removidos** (sexo, idade, estado civil, raça, religião, gestação, deficiência, filhos, etc.); não vão turno, nome nem contatos. A resposta mostra requisitos comprovados e não comprovados e um texto de aderência; **não** devolve nota, probabilidades nem ranking, e traz o aviso de que não é decisão de contratação.
- **Dossiê**: `gerar_dossie` só devolve texto (`gravado_no_crm: false`); `salvarNota` nunca é chamado e o CRM não é consultado. À IA vão nome, escolaridade, turno e resumos mascarados e filtrados (sem sexo, idade, telefone, CEP).
- **Integração com o CRM Bwipo**: `localizar_candidato_por_deal` liga os sistemas **somente** por `deal_id` exato gravado no candidato; os resultados de candidato, processo e dossiê expõem o `deal_id` quando existe. Não há correspondência presumida por nome, telefone ou CPF, e o histórico de conversas continua sendo do MCP do CRM.
- **Modelos de vaga** usam leitura pura (`modelosSomenteLeitura`), sem o DDL do espelho. **Empresas** usam o repository, sem os efeitos colaterais do service.
- **Schemas publicados só com padrões portáveis.** O ChatGPT valida o schema de cada ferramenta ao conectar e recusa a conexão inteira (`MCP_ACTION_DISCOVERY_FAILED`, "Invalid MCP tool schema") se um `pattern` usar escape de propriedade Unicode (letras com `p` e chaves), lookbehind ou grupo nomeado: funcionam em JavaScript, mas não em validadores de outras linguagens. `padraoPortavel` e `tiraPadroesNaoPortaveis` (`backend/src/mcp/registro.ts`) tiram do catálogo publicado qualquer `pattern` fora do conjunto simples; a validação de verdade continua no servidor (zod). Teste: `mcp-ferramentas-unit.test.ts`.

## Descoberta inicial sem login (ChatGPT)

`tools/list` anônimo devolve só nome, descrição, schemas, `annotations` e `securitySchemes` das ferramentas **ligadas na integração**, sem instruções internas, sem módulo/limites e sem nenhum dado operacional; `initialize` anônimo não devolve `instructions`; qualquer outra chamada (inclusive `tools/call`) responde 401 com `WWW-Authenticate`. Depois do login o catálogo é o efetivo do usuário. Desligável com `MCP_DESCOBERTA_PUBLICA=0` no gateway.
