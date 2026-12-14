# Agente — DNA AI (assistente)

> Última revisão: 2026-12-14 (corrige: "Gerar de novo" numa resposta que deu erro dava "Não há resposta para regenerar"; ao reabrir a conversa, a resposta com erro mostra o motivo a partir de `ai_mensagem.erro_codigo`, campo `erro_mensagem` em `GET …/mensagens`); 2026-11-30 (corrige: apagar a conversa aberta ou clicar em Nova conversa agora limpa a tela); 2026-11-30 (confirmação de apagar conversa em modal da página (components/confirmacao.tsx), sem window.confirm); 2026-11-30 (imagens na pergunta — colar, anexar, arrastar — e conversas compartilhadas com a equipe; antes: página /assistente, chat com streaming e aba "Assistente IA" em Configurações)

## Para que serve

Assistente de IA dentro do painel, no estilo do ChatGPT, com a cara do DNA Work. O colaborador conversa em português e o assistente responde consultando o sistema (vagas, candidatos, empresas, desempenho, base de conhecimento) pelas mesmas ferramentas MCP que o ChatGPT externo usa, sempre com as permissões da própria pessoa. As conversas ficam guardadas no servidor: histórico na lateral, renomear, apagar, continuar depois. A pergunta pode levar imagens (print colado com Ctrl+V, arquivo anexado ou arrastado) e o dono pode compartilhar uma conversa com a equipe, que lê e, se quiser, continua numa cópia própria.

A configuração (modelo, instruções, limites, orçamento, integrações, consumo e status) fica na aba "Assistente IA" de Configurações; ver [configuracoes](../configuracoes/agente.md).

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/assistente` | `AssistentePage` | `frontend/src/pages/AssistentePage.tsx` | Lateral à esquerda (gaveta no celular, botão "Abrir conversas") com duas seções: "Minhas conversas" e "Compartilhadas com a equipe" (título e nome de quem compartilhou). À direita o chat: barra com o título, o selo "Compartilhada" e o botão "Compartilhar com a equipe"/"Parar de compartilhar" (só o dono) e o modelo; mensagens; campo de texto com "Anexar imagem", miniaturas das imagens escolhidas, Enviar/Parar e o uso do dia ("N de M mensagens hoje"). Sem conversa aberta: "Como posso ajudar você hoje?" com sugestões clicáveis. |
| `/assistente?conversa=<id>` | mesmo | mesmo | A conversa aberta fica na URL: recarregar a página reabre a mesma conversa (mensagens lidas da API), inclusive uma compartilhada por outro colega, que abre em modo somente leitura. |

A página ocupa a área inteira do `main` (sem a margem padrão): `shell.tsx` troca `overflow-y-auto p-4 md:p-6` por `overflow-hidden` quando o caminho começa com `/assistente`; o chat tem rolagem própria.

Estados da página: carregando (`Skeleton`); `GET /estado` com 404 `DNA_AI_DESLIGADO` → "O DNA AI não está ativo neste ambiente."; `habilitado: false` → "DNA AI indisponível" com o `motivo` do servidor; outro erro → mensagem genérica.

## Arquivos

Frontend
- `frontend/src/pages/AssistentePage.tsx` — página: estado, histórico e compartilhadas (`useInfiniteQuery`), carga das mensagens (e do cabeçalho `conversa`), envio com imagens (colar, anexar, arrastar), regenerar, parar, feedback, compartilhar/parar de compartilhar (com a confirmação), modo somente leitura com "Continuar numa cópia minha", visualizador de imagem, rolagem e campo que cresce.
- `frontend/src/components/assistente/historico.tsx` — lateral: Nova conversa; "Minhas conversas" em grupos por data (Hoje, Ontem, Últimos 7/30 dias, Mais antigas) com o selo de compartilhada, renomear em linha, apagar com confirmação, "Carregar conversas anteriores"; seção "Compartilhadas com a equipe" ("Carregar mais compartilhadas"); `SeloCompartilhada`; helpers do cache (`adicionarConversa`, `atualizarConversa`, `CHAVE_CONVERSAS`, `CHAVE_COMPARTILHADAS`).
- `frontend/src/components/assistente/mensagem.tsx` — bolha do usuário (miniaturas das imagens + texto puro) e resposta do assistente (Markdown, atividade da ferramenta, avisos, "Resposta interrompida", erro, consultas feitas, copiar, regenerar, gostei e não gostei; em somente leitura, só copiar).
- `frontend/src/components/assistente/imagens.tsx` — miniaturas no campo com o × (`ChipsImagens`), miniaturas da mensagem (`ImagensMensagem`, `loading="lazy"`, "Imagem indisponível" se não carregar) e a imagem em tela cheia (`VisualizadorImagem`, Esc fecha).
- `frontend/src/lib/anexos.ts` — funções puras das imagens: `limitesAnexos` (de `estado.anexos`, com o padrão do contrato), `validarImagens`, `imagensDaColagem`, `arrastandoArquivos`, `lerImagens`/`bytesParaBase64` (base64 sem o prefixo `data:`).
- `frontend/src/lib/assistente.ts` — tipos do contrato (inclui `Anexo`, `InfoConversa`, `ConversaCompartilhada`), `SUGESTOES_PADRAO`, `interpretarEventoChat`, `anexosDe`, `urlAnexo`, `postarSse` (POST que responde SSE) e `mensagemDeErro`.
- `frontend/src/lib/sse.ts` — leitor de `text/event-stream` puro (`criarLeitorSse`) e `lerSse(response.body)`.
- `frontend/src/lib/links.ts` — `classificarLink`: caminho do painel → interno (react-router), http(s)/mailto → externo, o resto → texto.
- `frontend/src/lib/markdown.ts` + `frontend/src/components/markdown.tsx` — o mesmo Markdown seguro da base de conhecimento, agora com tabelas GFM e a opção `linksInternos`.
- `frontend/src/components/shell.tsx` — item "DNA AI" (ícone `Sparkles`, primeiro do menu), `CAMINHOS` (`/assistente` → `assistente`) e título da rota.
- `frontend/src/App.tsx` — rota `/assistente`; `/auth/me` passa `recursos.dna_ai` para o `Shell`.
- Testes: `frontend/test/sse.test.ts`, `frontend/test/links.test.ts` (inclui tabela e links internos do Markdown), `frontend/test/markdown.test.ts`, `frontend/test/anexos.test.ts`.

Backend (feito em paralelo; contrato em `docs/dna-ai/contrato.md`)
- `backend/src/assistente/index.ts` — rotas `/api/v1/assistente/*` e `/api/v1/configuracoes/assistente/*`.
- `backend/src/assistente/servico.ts` — estado, conversas, mensagens, geração (proxy do SSE do worker), feedback, consumo, retenção.
- `backend/src/assistente/config.ts`, `worker.ts`, `token-mcp.ts`; `backend/src/lib/paginas.ts` (página `assistente`, grupo Geral, e a regra `/api/v1/assistente`).
- Serviço separado `dna-ai-worker/` (OpenAI + cliente MCP).

## API usada

Todas exigem a sessão do painel e a página `assistente` (administrador: sempre). Com `DNA_AI_ENABLED` desligado: 404 `DNA_AI_DESLIGADO`. Formato completo em `docs/dna-ai/contrato.md`, seções 2 e 4.

| Método | Caminho | O que faz |
|---|---|---|
| GET | `/api/v1/auth/me` | Além de `admin` e `paginas`, traz `recursos: { dna_ai }`; ausente = desligado (o item do menu some) |
| GET | `/api/v1/assistente/estado` | `habilitado`, `motivo`, `modelo`, `sugestoes`, `uso { mensagens_hoje, limite_diario }`, `anexos { max_imagens, max_mb, tipos }` |
| GET | `/api/v1/assistente/conversas?limite=30&antes=<iso>` | "Minhas conversas", paginado (`proximo` = cursor da próxima página); cada item traz `compartilhada` |
| GET | `/api/v1/assistente/compartilhadas?limite=30&antes=<iso>` | "Compartilhadas com a equipe": conversas que **outros** colegas compartilharam (`dono { nome }`) |
| POST | `/api/v1/assistente/conversas` | Cria a conversa (só na primeira mensagem, corpo `{}`) |
| PATCH | `/api/v1/assistente/conversas/:id` | Renomeia (`{ titulo }`) ou liga/desliga o compartilhamento (`{ compartilhada }`); só o dono |
| DELETE | `/api/v1/assistente/conversas/:id` | Apaga a conversa |
| GET | `/api/v1/assistente/conversas/:id/mensagens?limite=50&antes=<iso>` | Mensagens em ordem cronológica (com `anexos`) e `conversa { id, titulo, compartilhada, sou_dono, dono }`; `proximo` = cursor das mais antigas ("Carregar mensagens anteriores"). Funciona também para conversa compartilhada (leitura) |
| POST | `/api/v1/assistente/conversas/:id/copiar` | "Continuar numa cópia minha": cria a cópia (mensagens e anexos) e devolve `{ id, titulo, atualizado_em }` |
| GET | `/api/v1/assistente/anexos/:id` | A imagem (binário), usada direto no `<img src>` com o cookie da sessão |
| POST | `/api/v1/assistente/conversas/:id/mensagens` | `{ conteudo, cliente_id, imagens?: [{ mime, dados }] }` → SSE (`conteudo` pode ser vazio quando há imagem) |
| POST | `/api/v1/assistente/conversas/:id/regenerar` | `{ cliente_id }` → SSE que refaz a última resposta |
| POST | `/api/v1/assistente/mensagens/:id/feedback` | `{ valor: 1 \| -1 \| 0 }` |

Eventos SSE tratados: `mensagem_usuario` (troca o id provisório da pergunta e, com `anexos`, troca as prévias locais pelas imagens do servidor), `inicio` (id da resposta), `texto` (delta), `ferramenta` (rótulo "Consultando…" e lista de consultas), `aviso`, `fim` (estado e `titulo`, que atualiza a lateral), `erro`.

## Dados

A tela não guarda nada no navegador além do cache do react-query e dos object URLs das imagens ainda não confirmadas (revogados ao tirar a imagem, ao receber os anexos do servidor, ao trocar de conversa e ao sair da página); conversas, mensagens, feedback e uso ficam no Postgres pelo backend (tabelas `dna_work.ai_*`, migration `prisma/migrations/20261130120000_dna_ai`). Nenhum token, senha ou segredo passa pelo navegador: o monólito emite o token MCP do próprio usuário para o worker a cada mensagem.

Variáveis (só nomes; ficam no servidor/EasyPanel): `DNA_AI_ENABLED`, `DNA_AI_WORKER_URL`, `DNA_AI_WORKER_SECRET`, `DNA_AI_MODELO_PADRAO` (monólito); `OPENAI_API_KEY` e `DNA_AI_MCP_*` (worker).

## Regras e comportamentos importantes

- **Quem vê**: o item "DNA AI" do menu aparece só com `recursos.dna_ai === true` **e** `admin || paginas.includes("assistente")`. A rota está em `CAMINHOS`, então sem a página o `Shell` mostra "Você não tem acesso a esta página." mesmo digitando a URL. Com o recurso desligado e a página liberada, a URL mostra a mensagem de indisponível (404 do `/estado`).
- **Conversa preguiçosa**: "Nova conversa" só limpa a tela; a conversa é criada no primeiro envio, entra no topo da lateral e o id vai para a URL (`?conversa=`), sem recarregar as mensagens que já estão na tela.
- **Envio**: Enter envia, Shift+Enter quebra a linha (respeita composição de IME); o campo cresce até ~8 linhas e fica desabilitado enquanto a resposta chega. Cada envio gera um `cliente_id` com `crypto.randomUUID()` (idempotência no backend). Limite de 8.000 caracteres no campo.
- **Streaming**: `fetch` com `credentials: "include"` e leitura manual de `response.body` (`lib/sse.ts`); os deltas são juntados e aplicados a cada ~40 ms. Se a resposta não for `text/event-stream` (429 `LIMITE_EXCEDIDO`, 402 `ORCAMENTO_ESGOTADO`, 409 `GERACAO_EM_ANDAMENTO`/`DUPLICADA`, 503 `DNA_AI_INDISPONIVEL`), nada foi gravado: a pergunta sai da tela, o texto volta para o campo e a mensagem do servidor aparece num `Alerta` (com "Tente de novo em N s." quando há `retry-after`).
- **Parar**: aborta o `fetch` (AbortController); a resposta parcial fica na tela com "Resposta interrompida." e o backend a grava como `interrompida`. Trocar de conversa ou sair da página durante a geração também aborta.
- **Fim sem `fim`**: se o stream acabar sem `fim`/`erro`, a resposta mostra "A conexão foi encerrada antes do fim da resposta."
- **Regenerar**: só na última resposta do assistente e fora de geração; troca a resposta no lugar. Erro antes do stream devolve a resposta anterior. Resposta gravada com `estado = 'erro'` não entra no histórico mandado ao modelo, então o backend procura a última mensagem da conversa: se for uma resposta com erro, é ela que é apagada e refeita (antes isso dava 409 `NADA_A_REGENERAR`).
- **Motivo do erro ao reabrir**: o texto do evento `erro` não fica gravado, só o código (`ai_mensagem.erro_codigo`). `GET …/mensagens` devolve `erro_mensagem` (de `mensagemDoErro` em `assistente/servico.ts`: TIMEOUT, OPENAI_INDISPONIVEL, LIMITE_OPENAI, DNA_AI_INDISPONIVEL, INTERNO; outro código aparece entre parênteses) e a bolha mostra esse texto no lugar do genérico "Não foi possível concluir esta resposta.".
- **Feedback**: Gostei/Não gostei (polegar para cima/para baixo) alternam e clicar de novo volta a 0; só para mensagens com id definitivo. Falha desfaz a marcação.
- **Ferramentas**: durante a geração aparece o rótulo da ferramenta em curso (ex.: "Consultando buscar vagas…"); no fim, "N consultas feitas" abre a lista (nome sem o prefixo da integração; as que falharam ficam em vermelho). `aviso` aparece numa faixa âmbar discreta (ex.: Bwipo indisponível). Avisos não vêm no histórico.
- **Markdown**: respostas do assistente usam o `Markdown` seguro (sem HTML cru, nada de `dangerouslySetInnerHTML`), com títulos, listas, citação, código, tabelas e links. Com `linksInternos`, `/vagas/123`, `/candidatos/abc` ou URL completa do próprio painel navegam pelo react-router; links externos abrem em nova aba com `rel="noopener noreferrer nofollow"`; `javascript:`, `data:`, `//host` e afins viram texto. Mensagens do usuário são texto puro (`whitespace-pre-wrap`).
- **Rolagem**: acompanha o fim enquanto a resposta chega; se a pessoa subir mais de ~80 px, para de acompanhar e aparece o botão "Ir para o fim". Carregar mensagens anteriores mantém a posição.
- **Sugestões**: vêm de `estado.sugestoes`; lista vazia usa `SUGESTOES_PADRAO` (seis perguntas de `lib/assistente.ts`). Clicar envia na hora, exceto as que abrem um **bloco guiado** (`FLUXOS` em `components/assistente/fluxos.tsx`):
  - **"Quais pessoas estão sem resposta?"**: mostra as etapas do funil Candidaturas (`GET /api/v1/assistente/crm/etapas`, só as etapas em que a operação atende: as automáticas, Ganho e Perdido ficam de fora; com quantos cards do usuário há em cada uma: próprios + sem dono; admin, todos). O usuário marca uma ou mais etapas e o bloco envia a pergunta com os nomes exatos; o DNA AI responde com `crm_sem_resposta` numa chamada só.
  - **"Ajude-me a responder um candidato."**: pede o link do card no Bwipo (com `deal=`), o número do card ou o telefone com DDD; depois oferece **Ajudar na conversa** (resposta para a última mensagem e próximos passos) ou **Ver histórico** (resumo sem sugerir resposta).
  - **Vagas, empresas, desempenho e procedimentos** (`components/assistente/formularios.tsx`, `FORMULARIOS`): opções que batem com os filtros das ferramentas. Vagas: regime, cargo, cidade/bairro, empresa e o que mostrar primeiro. Empresas: regime e cidade. Desempenho: período (hoje, 7 ou 14 dias) e o que ver (uma ou mais opções). Procedimentos: assunto e dúvida (obrigatória em "Outro assunto"). Cada bloco monta a pergunta e envia.
  - As sugestões que abrem bloco aparecem destacadas (`SugestaoGuiada`: cor, ícone, dica do próximo passo e seta). O bloco fecha ao enviar, ao trocar de conversa e em "Nova conversa". O campo livre continua disponível.
- **Uso do dia**: `uso.mensagens_hoje` / `uso.limite_diario` no rodapé do campo; recarrega depois de cada resposta.
- **Imagens na pergunta**: três jeitos — Ctrl+V no campo (itens de imagem da área de transferência), botão "Anexar imagem" (seletor de arquivo, várias de uma vez) e arrastar para o campo (o campo fica destacado; soltar fora do campo é ignorado, sem o navegador abrir o arquivo). Limites de `estado.anexos` (padrão: 4 imagens, 4 MB cada, PNG/JPEG/WebP/GIF) conferidos no navegador antes de ler o arquivo; o que passa do limite fica de fora com um aviso âmbar (ex.: "“x.bmp” não é uma imagem aceita (PNG, JPEG, WebP ou GIF)."). As escolhidas aparecem como miniaturas acima do texto, com × para tirar. Dá para enviar só imagem, sem texto. No envio, os arquivos são lidos em base64 (sem o prefixo `data:`) e vão em `imagens`.
- **Colar texto × imagem**: se a área de transferência tiver texto puro junto (ex.: células do Excel, que vêm como texto e como imagem), o texto vence e nada é anexado.
- **Bolha otimista com imagem**: a pergunta aparece na hora com as prévias locais (object URLs); quando chega `mensagem_usuario` com `anexos`, passa a usar `/api/v1/assistente/anexos/:id` e as prévias são revogadas. Erro antes do stream devolve o texto **e as imagens** ao campo.
- **Imagens no histórico**: miniaturas (`loading="lazy"`, alt "Imagem anexada") acima do texto da pergunta; clicar abre em tela cheia (Esc, × ou clique fora fecham). Imagem que não carrega (apagada, sem acesso) vira "Imagem indisponível".
- **Compartilhar**: toda conversa nasce privada. Só o dono vê o botão "Compartilhar com a equipe"; antes de ligar aparece a confirmação "Todos que usam o DNA AI poderão ler esta conversa, inclusive dados que você consultou com as suas permissões (vagas, candidatos, conversas do CRM).". Compartilhada, a conversa ganha o selo "Compartilhada" na barra (na lateral, só o ícone de equipe, com o texto no `title` e para leitor de tela) e o botão vira "Parar de compartilhar" (sem confirmação).
- **Somente leitura**: quando `conversa.sou_dono === false` (ou, antes das mensagens chegarem, quando a conversa só está na lista de compartilhadas), aparece "Conversa de {nome}, compartilhada com a equipe (somente leitura)" no lugar do campo, sem regenerar, gostei/não gostei, renomear ou apagar (copiar a resposta continua). "Continuar numa cópia minha" chama `/copiar`, põe a cópia no topo de "Minhas conversas", recarrega essa lista e abre a cópia (`?conversa=<nova>`). Abrindo pela URL uma conversa que ainda não está em nenhuma lista, o campo só aparece depois que a resposta diz quem é o dono. Resposta sem `conversa` (backend antigo) = dono.

## Cuidados ao mudar

- O contrato (`docs/dna-ai/contrato.md`) é a fonte única dos formatos; mudou evento ou campo, mude o contrato, o backend e `lib/assistente.ts` juntos.
- `lib/sse.ts`, `lib/links.ts` e `lib/markdown.ts` são importados pelos testes com `tsx` direto do `src`: não use o alias `@/` dentro deles.
- O Markdown é compartilhado com a base de conhecimento (Configurações). Não introduza HTML cru; links internos só com a opção `linksInternos` (a base de conhecimento continua só com http(s)/mailto).
- Página nova `assistente` precisa estar nos dois lados: `PAGINAS`/`REGRAS_API` no backend e `CAMINHOS` no `shell.tsx`. Ninguém recebe a página automaticamente; o administrador marca "DNA AI" na aba Acessos.
- Não mostrar token, segredo, e-mail de outras pessoas ou payload de ferramenta na tela do chat.
- O `Shell` tira a margem do `main` só para `/assistente`; outra página de tela cheia precisa da mesma exceção.
- `lib/anexos.ts` também é importado pelos testes com `tsx`: sem alias `@/` e sem React.
- Object URLs: todo `URL.createObjectURL` da página tem dono (miniatura do campo ou prévia da bolha) e é revogado; ao mexer no envio ou na troca de conversa, mantenha `pendentesRef`/`previasRef` em dia para não vazar memória.
- O compartilhamento expõe a todos com a página `assistente` dados que o dono consultou com as permissões **dele**; não tire a confirmação nem compartilhe por padrão. Quem não é dono nunca pode enviar, regenerar, renomear, apagar ou dar feedback (o backend recusa; a tela esconde).
- As imagens vão no JSON em base64 (~33% maior que o arquivo): com 4 × 4 MB o corpo passa de 20 MB; o limite de corpo do backend precisa acompanhar.

## Como testar

- Com `DNA_AI_ENABLED=true`, worker configurado e a página "DNA AI" marcada para um usuário de teste: abrir `/assistente`, clicar numa sugestão, ver o rótulo da ferramenta, a resposta em streaming e o título aparecer na lateral; recarregar e conferir que a conversa volta.
- Shift+Enter quebra a linha; "Parar" no meio deixa "Resposta interrompida."; regenerar a última resposta; gostei e não gostei alternando; copiar; renomear e apagar na lateral; "Carregar conversas anteriores" com mais de 30 conversas.
- Link `/vagas/<id>` numa resposta abre a vaga sem recarregar; link externo abre em nova aba.
- Atingir o limite diário (ou baixar `mensagens_por_dia` na aba Assistente IA) e ver o aviso de 429 com o texto devolvido ao campo.
- Celular: a lateral vira gaveta (botão à esquerda da barra do chat).
- Imagens: colar um print com Ctrl+V, anexar pelo botão e arrastar um arquivo para o campo; tentar um .bmp, um arquivo com mais de 4 MB e uma 5ª imagem (aviso âmbar); enviar só a imagem, sem texto; ver a miniatura na pergunta, clicar, fechar com Esc; recarregar e conferir que a imagem volta do servidor. Copiar células do Excel e colar: entra o texto.
- Compartilhadas: com dois usuários de teste, A compartilha (aparece a confirmação, depois o selo "Compartilhada"); B vê a conversa em "Compartilhadas com a equipe" com o nome de A, abre (só leitura: sem campo, regenerar ou gostei), recarrega com `?conversa=<id>` (continua só leitura) e usa "Continuar numa cópia minha" (a cópia abre e entra em "Minhas conversas"). A para de compartilhar: a conversa some da lista de B.
- Sem a página "DNA AI": o item some do menu e a URL mostra "Você não tem acesso a esta página.". Com `DNA_AI_ENABLED` desligado: o item some e a URL mostra "O DNA AI não está ativo neste ambiente.".
- Testes: `frontend/test/sse.test.ts` (leitor SSE, cortes entre `\r\n`, UTF-8 partido, eventos do contrato), `frontend/test/links.test.ts` (interno × externo × perigoso, tabela GFM) e `frontend/test/anexos.test.ts` (limites, validação, colagem, base64, `anexos` no `mensagem_usuario`). Backend: `backend/test/assistente.test.ts`.
- Comandos: `npm test -w frontend`, `npm run lint -w frontend`, `npm run build -w frontend`, `npm run agentes:conferir`.
