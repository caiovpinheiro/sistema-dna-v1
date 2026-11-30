# dna-ai-worker

Serviço independente do **DNA AI**. Recebe do monólito (rede privada, HMAC) a conversa já autorizada, fala com a **OpenAI Responses API** em streaming e executa ferramentas de **integrações MCP** (gateway interno da DNA Work e MCPs remotos) em nome do usuário. Não tem banco: quem decide quem pode usar, quanto e o que fica gravado é o monólito.

Contrato: [`docs/dna-ai/contrato.md`](../docs/dna-ai/contrato.md), seção 1.

## Endpoints

| Método | Caminho | O que faz |
|---|---|---|
| POST | `/v1/responder` | Assinado (`x-dna-ai-timestamp`, `x-dna-ai-nonce`, `x-dna-ai-signature`). Responde `text/event-stream` com `inicio`, `texto`, `ferramenta`, `integracao`, `uso`, `fim`, `erro`. |
| GET | `/health` | `{ "status": "ok" }` (vivo). |
| GET | `/ready` | `{ pronto, openai, ativos, maxConcorrencia }` — 200 quando pronto, 503 sem `OPENAI_API_KEY` ou em encerramento. |

Como funciona uma geração:

1. Valida assinatura (janela ±60 s, nonce de uso único em memória, comparação em tempo constante) e corpo (zod).
2. Conecta em paralelo em cada integração MCP (Streamable HTTP) e lista as ferramentas; a que falhar vira evento `integracao` `indisponivel` e as outras seguem.
3. Converte as ferramentas em funções `<prefixo>__<ferramenta>` (máx. 128) e chama a OpenAI com `stream: true`, `store: false`, instruções institucionais + regras de segurança fixas.
4. Executa as chamadas de função (4 em paralelo, prazo por ferramenta), devolve os resultados ao modelo e repete até a resposta final ou os limites (`max_chamadas_ferramentas`, `max_rodadas` → última rodada com `tool_choice: "none"`).
5. Se o monólito fechar a conexão, aborta a OpenAI e as ferramentas em andamento.

Logs nunca trazem prompt, argumentos, resultados de ferramentas nem tokens — só contagens, durações, códigos, `requisicao_id` e id do usuário.

## Variáveis de ambiente

Veja [`.env.example`](.env.example). Configuração inválida derruba o processo no boot.

| Variável | Padrão | Observação |
|---|---|---|
| `PORT` / `HOST` | `3100` / `0.0.0.0` | |
| `LOG_LEVEL` | `info` | |
| `DNA_AI_WORKER_SECRET` | — | Obrigatória, mín. 32 caracteres; igual à do monólito. |
| `OPENAI_API_KEY` | — | Opcional; sem ela `/v1/responder` responde `503 OPENAI_NAO_CONFIGURADA`. |
| `OPENAI_API_URL` | `https://api.openai.com/v1` | |
| `DNA_AI_MAX_CONCORRENCIA` | `8` | Gerações simultâneas. |
| `DNA_AI_FILA_MAX` | `16` | Fila de espera (até 10 s); depois `503 OCUPADO` com `retry-after`. |
| `DNA_AI_TIMEOUT_MAX_MS` | `180000` | Teto para `timeout_geracao_ms`. |
| `DNA_AI_DESCOBERTA_TIMEOUT_MS` | `8000` | Prazo de conexão + `tools/list` por integração. |
| `DNA_AI_MAX_BODY_BYTES` | `2000000` | |
| `SHUTDOWN_TIMEOUT_MS` | `30000` | SIGTERM: para de aceitar e espera os streams ativos até este prazo. |
| `DNA_AI_MCP_*` | — | Credenciais de MCPs com autenticação `ambiente` (só nomes `^DNA_AI_MCP_[A-Z0-9_]{1,60}$`). |

## Desenvolvimento e testes

```bash
cd dna-ai-worker
npm install
npm run dev        # tsx watch
npm test           # node:test via tsx — OpenAI e MCP falsos em 127.0.0.1, nenhuma chamada externa
npm run lint       # tsc --noEmit
npm run build && npm start
```

## EasyPanel

- Novo serviço **App** a partir do GitHub, mesmo repositório; **build path `/dna-ai-worker`** (usa o `Dockerfile` desta pasta).
- Porta interna **3100**. **Sem domínio público**: só o monólito fala com ele pela rede privada do EasyPanel (ex.: `DNA_AI_WORKER_URL=http://<nome-do-serviço>:3100` no backend).
- Variáveis: `DNA_AI_WORKER_SECRET` (a mesma do backend), `OPENAI_API_KEY` e, se houver MCP remoto com autenticação `ambiente`, as `DNA_AI_MCP_*`.
- A imagem roda como usuário não-root e tem `HEALTHCHECK` em `/health`.
- Deploy: uma réplica basta; a proteção contra replay (nonces) é por processo, e a janela de ±60 s limita o risco entre réplicas.
