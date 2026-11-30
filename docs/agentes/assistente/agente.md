# Agente — DNA AI (assistente)

> Última revisão: 2026-11-30 (DNA AI: página /assistente, chat com streaming e aba "Assistente IA" em Configurações)

## Para que serve

Assistente de IA dentro do painel, no estilo do ChatGPT, com a cara do DNA Work. O colaborador conversa em português e o assistente responde consultando o sistema (vagas, candidatos, empresas, desempenho, base de conhecimento) pelas mesmas ferramentas MCP que o ChatGPT externo usa, sempre com as permissões da própria pessoa. As conversas ficam guardadas no servidor: histórico na lateral, renomear, apagar, continuar depois.

A configuração (modelo, instruções, limites, orçamento, integrações, consumo e status) fica na aba "Assistente IA" de Configurações; ver [configuracoes](../configuracoes/agente.md).

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/assistente` | `AssistentePage` | `frontend/src/pages/AssistentePage.tsx` | Histórico de conversas à esquerda (gaveta no celular, botão "Abrir conversas") e o chat à direita: barra com o título da conversa e o modelo, mensagens, campo de texto com Enviar/Parar e o uso do dia ("N de M mensagens hoje"). Sem conversa aberta: "Como posso ajudar você hoje?" com sugestões clicáveis. |
| `/assistente?conversa=<id>` | mesmo | mesmo | A conversa aberta fica na URL: recarregar a página reabre a mesma conversa (mensagens lidas da API). |

A página ocupa a área inteira do `main` (sem a margem padrão): `shell.tsx` troca `overflow-y-auto p-4 md:p-6` por `overflow-hidden` quando o caminho começa com `/assistente`; o chat tem rolagem própria.

Estados da página: carregando (`Skeleton`); `GET /estado` com 404 `DNA_AI_DESLIGADO` → "O DNA AI não está ativo neste ambiente."; `habilitado: false` → "DNA AI indisponível" com o `motivo` do servidor; outro erro → mensagem genérica.

## Arquivos

Frontend
- `frontend/src/pages/AssistentePage.tsx` — página: estado, histórico (`useInfiniteQuery`), carga das mensagens, envio, regenerar, parar, feedback, rolagem e campo que cresce.
- `frontend/src/components/assistente/historico.tsx` — lateral: Nova conversa, grupos por data (Hoje, Ontem, Últimos 7/30 dias, Mais antigas), renomear em linha, apagar com confirmação, "Carregar conversas anteriores"; helpers do cache (`adicionarConversa`, `atualizarConversa`, `CHAVE_CONVERSAS`).
- `frontend/src/components/assistente/mensagem.tsx` — bolha do usuário (texto puro) e resposta do assistente (Markdown, atividade da ferramenta, avisos, "Resposta interrompida", erro, consultas feitas, copiar, regenerar, gostei e não gostei).
- `frontend/src/lib/assistente.ts` — tipos do contrato, `SUGESTOES_PADRAO`, `interpretarEventoChat`, `postarSse` (POST que responde SSE) e `mensagemDeErro`.
- `frontend/src/lib/sse.ts` — leitor de `text/event-stream` puro (`criarLeitorSse`) e `lerSse(response.body)`.
- `frontend/src/lib/links.ts` — `classificarLink`: caminho do painel → interno (react-router), http(s)/mailto → externo, o resto → texto.
- `frontend/src/lib/markdown.ts` + `frontend/src/components/markdown.tsx` — o mesmo Markdown seguro da base de conhecimento, agora com tabelas GFM e a opção `linksInternos`.
- `frontend/src/components/shell.tsx` — item "DNA AI" (ícone `Sparkles`, primeiro do menu), `CAMINHOS` (`/assistente` → `assistente`) e título da rota.
- `frontend/src/App.tsx` — rota `/assistente`; `/auth/me` passa `recursos.dna_ai` para o `Shell`.
- Testes: `frontend/test/sse.test.ts`, `frontend/test/links.test.ts` (inclui tabela e links internos do Markdown), `frontend/test/markdown.test.ts`.

Backend (feito em paralelo; contrato em `docs/dna-ai/contrato.md`)
- `backend/src/assistente/index.ts` — rotas `/api/v1/assistente/*` e `/api/v1/configuracoes/assistente/*`.
- `backend/src/assistente/servico.ts` — estado, conversas, mensagens, geração (proxy do SSE do worker), feedback, consumo, retenção.
- `backend/src/assistente/config.ts`, `worker.ts`, `token-mcp.ts`; `backend/src/lib/paginas.ts` (página `assistente`, grupo Geral, e a regra `/api/v1/assistente`).
- Serviço separado `dna-ai-worker/` (OpenAI + cliente MCP).

## API usada

Todas exigem a sessão do painel e a página `assistente` (administrador: sempre). Com `DNA_AI_ENABLED` desligado: 404 `DNA_AI_DESLIGADO`. Formato completo em `docs/dna-ai/contrato.md`, seção 2.

| Método | Caminho | O que faz |
|---|---|---|
| GET | `/api/v1/auth/me` | Além de `admin` e `paginas`, traz `recursos: { dna_ai }`; ausente = desligado (o item do menu some) |
| GET | `/api/v1/assistente/estado` | `habilitado`, `motivo`, `modelo`, `sugestoes`, `uso { mensagens_hoje, limite_diario }` |
| GET | `/api/v1/assistente/conversas?limite=30&antes=<iso>` | Histórico paginado (`proximo` = cursor da próxima página) |
| POST | `/api/v1/assistente/conversas` | Cria a conversa (só na primeira mensagem, corpo `{}`) |
| PATCH | `/api/v1/assistente/conversas/:id` | Renomeia (`{ titulo }`) |
| DELETE | `/api/v1/assistente/conversas/:id` | Apaga a conversa |
| GET | `/api/v1/assistente/conversas/:id/mensagens?limite=50&antes=<iso>` | Mensagens em ordem cronológica; `proximo` = cursor das mais antigas ("Carregar mensagens anteriores") |
| POST | `/api/v1/assistente/conversas/:id/mensagens` | `{ conteudo, cliente_id }` → SSE |
| POST | `/api/v1/assistente/conversas/:id/regenerar` | `{ cliente_id }` → SSE que refaz a última resposta |
| POST | `/api/v1/assistente/mensagens/:id/feedback` | `{ valor: 1 \| -1 \| 0 }` |

Eventos SSE tratados: `mensagem_usuario` (troca o id provisório da pergunta), `inicio` (id da resposta), `texto` (delta), `ferramenta` (rótulo "Consultando…" e lista de consultas), `aviso`, `fim` (estado e `titulo`, que atualiza a lateral), `erro`.

## Dados

A tela não guarda nada no navegador além do cache do react-query; conversas, mensagens, feedback e uso ficam no Postgres pelo backend (tabelas `dna_work.ai_*`, migration `prisma/migrations/20261130120000_dna_ai`). Nenhum token, senha ou segredo passa pelo navegador: o monólito emite o token MCP do próprio usuário para o worker a cada mensagem.

Variáveis (só nomes; ficam no servidor/EasyPanel): `DNA_AI_ENABLED`, `DNA_AI_WORKER_URL`, `DNA_AI_WORKER_SECRET`, `DNA_AI_MODELO_PADRAO` (monólito); `OPENAI_API_KEY` e `DNA_AI_MCP_*` (worker).

## Regras e comportamentos importantes

- **Quem vê**: o item "DNA AI" do menu aparece só com `recursos.dna_ai === true` **e** `admin || paginas.includes("assistente")`. A rota está em `CAMINHOS`, então sem a página o `Shell` mostra "Você não tem acesso a esta página." mesmo digitando a URL. Com o recurso desligado e a página liberada, a URL mostra a mensagem de indisponível (404 do `/estado`).
- **Conversa preguiçosa**: "Nova conversa" só limpa a tela; a conversa é criada no primeiro envio, entra no topo da lateral e o id vai para a URL (`?conversa=`), sem recarregar as mensagens que já estão na tela.
- **Envio**: Enter envia, Shift+Enter quebra a linha (respeita composição de IME); o campo cresce até ~8 linhas e fica desabilitado enquanto a resposta chega. Cada envio gera um `cliente_id` com `crypto.randomUUID()` (idempotência no backend). Limite de 8.000 caracteres no campo.
- **Streaming**: `fetch` com `credentials: "include"` e leitura manual de `response.body` (`lib/sse.ts`); os deltas são juntados e aplicados a cada ~40 ms. Se a resposta não for `text/event-stream` (429 `LIMITE_EXCEDIDO`, 402 `ORCAMENTO_ESGOTADO`, 409 `GERACAO_EM_ANDAMENTO`/`DUPLICADA`, 503 `DNA_AI_INDISPONIVEL`), nada foi gravado: a pergunta sai da tela, o texto volta para o campo e a mensagem do servidor aparece num `Alerta` (com "Tente de novo em N s." quando há `retry-after`).
- **Parar**: aborta o `fetch` (AbortController); a resposta parcial fica na tela com "Resposta interrompida." e o backend a grava como `interrompida`. Trocar de conversa ou sair da página durante a geração também aborta.
- **Fim sem `fim`**: se o stream acabar sem `fim`/`erro`, a resposta mostra "A conexão foi encerrada antes do fim da resposta."
- **Regenerar**: só na última resposta do assistente e fora de geração; troca a resposta no lugar. Erro antes do stream devolve a resposta anterior.
- **Feedback**: Gostei/Não gostei (polegar para cima/para baixo) alternam e clicar de novo volta a 0; só para mensagens com id definitivo. Falha desfaz a marcação.
- **Ferramentas**: durante a geração aparece o rótulo da ferramenta em curso (ex.: "Consultando buscar vagas…"); no fim, "N consultas feitas" abre a lista (nome sem o prefixo da integração; as que falharam ficam em vermelho). `aviso` aparece numa faixa âmbar discreta (ex.: Bwipo indisponível). Avisos não vêm no histórico.
- **Markdown**: respostas do assistente usam o `Markdown` seguro (sem HTML cru, nada de `dangerouslySetInnerHTML`), com títulos, listas, citação, código, tabelas e links. Com `linksInternos`, `/vagas/123`, `/candidatos/abc` ou URL completa do próprio painel navegam pelo react-router; links externos abrem em nova aba com `rel="noopener noreferrer nofollow"`; `javascript:`, `data:`, `//host` e afins viram texto. Mensagens do usuário são texto puro (`whitespace-pre-wrap`).
- **Rolagem**: acompanha o fim enquanto a resposta chega; se a pessoa subir mais de ~80 px, para de acompanhar e aparece o botão "Ir para o fim". Carregar mensagens anteriores mantém a posição.
- **Sugestões**: vêm de `estado.sugestoes`; lista vazia usa `SUGESTOES_PADRAO` (seis perguntas de `lib/assistente.ts`). Clicar envia na hora.
- **Uso do dia**: `uso.mensagens_hoje` / `uso.limite_diario` no rodapé do campo; recarrega depois de cada resposta.

## Cuidados ao mudar

- O contrato (`docs/dna-ai/contrato.md`) é a fonte única dos formatos; mudou evento ou campo, mude o contrato, o backend e `lib/assistente.ts` juntos.
- `lib/sse.ts`, `lib/links.ts` e `lib/markdown.ts` são importados pelos testes com `tsx` direto do `src`: não use o alias `@/` dentro deles.
- O Markdown é compartilhado com a base de conhecimento (Configurações). Não introduza HTML cru; links internos só com a opção `linksInternos` (a base de conhecimento continua só com http(s)/mailto).
- Página nova `assistente` precisa estar nos dois lados: `PAGINAS`/`REGRAS_API` no backend e `CAMINHOS` no `shell.tsx`. Ninguém recebe a página automaticamente; o administrador marca "DNA AI" na aba Acessos.
- Não mostrar token, segredo, e-mail de outras pessoas ou payload de ferramenta na tela do chat.
- O `Shell` tira a margem do `main` só para `/assistente`; outra página de tela cheia precisa da mesma exceção.

## Como testar

- Com `DNA_AI_ENABLED=true`, worker configurado e a página "DNA AI" marcada para um usuário de teste: abrir `/assistente`, clicar numa sugestão, ver o rótulo da ferramenta, a resposta em streaming e o título aparecer na lateral; recarregar e conferir que a conversa volta.
- Shift+Enter quebra a linha; "Parar" no meio deixa "Resposta interrompida."; regenerar a última resposta; gostei e não gostei alternando; copiar; renomear e apagar na lateral; "Carregar conversas anteriores" com mais de 30 conversas.
- Link `/vagas/<id>` numa resposta abre a vaga sem recarregar; link externo abre em nova aba.
- Atingir o limite diário (ou baixar `mensagens_por_dia` na aba Assistente IA) e ver o aviso de 429 com o texto devolvido ao campo.
- Celular: a lateral vira gaveta (botão à esquerda da barra do chat).
- Sem a página "DNA AI": o item some do menu e a URL mostra "Você não tem acesso a esta página.". Com `DNA_AI_ENABLED` desligado: o item some e a URL mostra "O DNA AI não está ativo neste ambiente.".
- Testes: `frontend/test/sse.test.ts` (leitor SSE, cortes entre `\r\n`, UTF-8 partido, eventos do contrato) e `frontend/test/links.test.ts` (interno × externo × perigoso, tabela GFM). Backend: `backend/test/assistente.test.ts`.
- Comandos: `npm test -w frontend`, `npm run lint -w frontend`, `npm run build -w frontend`, `npm run agentes:conferir`.
