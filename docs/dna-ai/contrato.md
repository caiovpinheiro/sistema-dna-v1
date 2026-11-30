# DNA AI — contratos entre painel, backend e worker

> Última revisão: 2026-11-30. Fonte única dos formatos trocados entre `frontend` ↔ `backend` (monólito) ↔ `dna-ai-worker`.

## Visão geral

```
Navegador (/assistente) ──cookie da sessão──▶ Monólito /api/v1/assistente/*  (identidade, permissões, limites, orçamento, histórico)
                                                  │  HMAC (rede privada) + token MCP do próprio usuário (curto)
                                                  ▼
                                            dna-ai-worker /v1/responder  (OpenAI Responses API + cliente MCP)
                                                  │  MCP Streamable HTTP (Bearer do usuário)
                                                  ▼
                                   Gateway MCP interno (o mesmo do ChatGPT)  ·  MCPs remotos configurados (ex.: Bwipo)
```

- O monólito é dono de **quem** pode usar, **quanto** pode usar e **o que** fica gravado. O worker não tem banco.
- O worker é dono da conversa com a OpenAI e da execução das ferramentas MCP. Ele nunca recebe senha nem cookie do usuário.
- A base de conhecimento entra pelas ferramentas MCP já existentes (`buscar_conhecimento`, `consultar_documento`, `listar_categorias_conhecimento`): mesma base, mesmas regras de publicação e permissão do ChatGPT externo.

## 1. Monólito → worker

`POST {DNA_AI_WORKER_URL}/v1/responder` — corpo JSON; resposta `text/event-stream`.

Cabeçalhos de autenticação (segredo compartilhado `DNA_AI_WORKER_SECRET`, só nos dois serviços):

| Cabeçalho | Valor |
|---|---|
| `x-dna-ai-timestamp` | segundos Unix (janela de ±60 s) |
| `x-dna-ai-nonce` | 16–64 caracteres `[A-Za-z0-9_-]`, uso único |
| `x-dna-ai-signature` | `base64url(HMAC-SHA256(segredo, "v1\n" + timestamp + "\n" + nonce + "\n" + sha256hex(corpo)))` |

Corpo:

```jsonc
{
  "requisicao_id": "uuid",
  "usuario": { "id": "uuid", "primeiro_nome": "Ana" },      // mínimo necessário; nunca e-mail, CPF, senha
  "modelo": "gpt-5-mini",
  "instrucoes": "texto institucional configurado no painel",
  "historico": [ { "papel": "user" | "assistant", "conteudo": "..." } ],  // já compactado; o último é a pergunta nova
  "limites": {
    "max_tokens_saida": 2000,
    "max_chamadas_ferramentas": 8,
    "max_rodadas": 6,
    "timeout_geracao_ms": 120000,
    "timeout_ferramenta_ms": 25000
  },
  "integracoes": [
    {
      "id": "uuid", "nome": "DNA Work (interno)", "prefixo": "dna",       // prefixo entra no nome da função: dna__buscar_vagas
      "url": "https://.../mcp/mcpinterno",
      "autenticacao": { "tipo": "bearer", "token": "..." }                 // token MCP do próprio usuário, emitido pelo monólito, vida curta
      // ou { "tipo": "ambiente", "variavel": "DNA_AI_MCP_BWIPO_TOKEN" }  // o worker lê do PRÓPRIO ambiente; só nomes com prefixo DNA_AI_MCP_
      // ou { "tipo": "nenhuma" }
    }
  ]
}
```

Respostas antes do stream (JSON `{ "error": { "code", "message" } }`): `401 ASSINATURA_INVALIDA`, `400 REQUISICAO_INVALIDA`, `503 OCUPADO` (concorrência global cheia; `retry-after`), `503 OPENAI_NAO_CONFIGURADA`.

Eventos do stream (`event: <tipo>` + `data: <json>`):

| Evento | Dados |
|---|---|
| `inicio` | `{ "modelo": "..." }` |
| `texto` | `{ "delta": "..." }` |
| `ferramenta` | `{ "id": "call_x", "integracao": "uuid", "nome": "buscar_vagas", "estado": "executando" \| "ok" \| "erro", "duracao_ms"?: 120, "erro"?: "INDISPONIVEL" \| "TIMEOUT" \| "NEGADO" \| "INVALIDO" \| "LIMITE" }` |
| `integracao` | `{ "id": "uuid", "nome": "...", "estado": "indisponivel", "mensagem": "..." }` (falhou ao descobrir ferramentas; as outras seguem) |
| `uso` | `{ "tokens_entrada": 0, "tokens_saida": 0, "chamadas_ferramentas": 0, "rodadas": 0 }` (pode vir mais de uma vez; o último vale) |
| `fim` | `{ "motivo": "completo" \| "limite_ferramentas" \| "limite_rodadas" \| "limite_tokens" }` |
| `erro` | `{ "codigo": "OPENAI_INDISPONIVEL" \| "TIMEOUT" \| "LIMITE_OPENAI" \| "INTERNO", "mensagem": "..." }` (fatal; encerra o stream) |

Cancelamento: o monólito fecha a conexão; o worker aborta a OpenAI e as ferramentas em andamento.

`GET /health` → `{ "status": "ok" }` · `GET /ready` → `{ "pronto": bool, "openai": bool, "ativos": n, "maxConcorrencia": n }`.

## 2. Navegador → monólito

Todas exigem a sessão do painel e a página `assistente` (administrador: sempre). Com `DNA_AI_ENABLED` desligado: `404 DNA_AI_DESLIGADO`.

| Método | Caminho | Corpo / query | Resposta (`data`) |
|---|---|---|---|
| GET | `/api/v1/assistente/estado` | — | `{ habilitado, motivo?, modelo, sugestoes: string[], uso: { mensagens_hoje, limite_diario } }` |
| GET | `/api/v1/assistente/conversas` | `?antes=<iso>&limite=30` | `{ itens: [{ id, titulo, atualizado_em }], proximo: <iso> \| null }` |
| POST | `/api/v1/assistente/conversas` | `{ titulo? }` | `{ id, titulo, atualizado_em }` |
| PATCH | `/api/v1/assistente/conversas/:id` | `{ titulo }` | `{ id, titulo, atualizado_em }` |
| DELETE | `/api/v1/assistente/conversas/:id` | — | `{ ok: true }` |
| GET | `/api/v1/assistente/conversas/:id/mensagens` | `?antes=<iso>&limite=50` | `{ itens: [Mensagem], proximo }` (ordem cronológica) |
| POST | `/api/v1/assistente/conversas/:id/mensagens` | `{ conteudo, cliente_id: uuid }` | **SSE** (abaixo) |
| POST | `/api/v1/assistente/conversas/:id/regenerar` | `{ cliente_id: uuid }` | **SSE**: refaz a última resposta |
| POST | `/api/v1/assistente/mensagens/:id/feedback` | `{ valor: 1 \| -1 \| 0, comentario? }` | `{ ok: true }` |

`Mensagem = { id, papel: "user" | "assistant", conteudo, estado: "completa" | "interrompida" | "erro", ferramentas: [{ nome, integracao, estado }], feedback: 1 | -1 | 0, criado_em }`.

SSE do navegador (`event:` + `data:`): `mensagem_usuario {id, conteudo, criado_em}` · `inicio {id_mensagem, modelo}` · `texto {delta}` · `ferramenta {nome, integracao, estado, rotulo}` · `aviso {mensagem}` · `fim {id_mensagem, estado, titulo?}` · `erro {codigo, mensagem}`.
Interromper = o navegador aborta o `fetch`; a resposta parcial fica gravada como `interrompida`.
Erros antes do stream saem em JSON normal (`429 LIMITE_EXCEDIDO`, `402 ORCAMENTO_ESGOTADO`, `409 GERACAO_EM_ANDAMENTO`, `409 DUPLICADA`, `503 DNA_AI_INDISPONIVEL`).

## 3. Administração (`/api/v1/configuracoes/assistente`, só administrador)

| Método | Caminho | O que faz |
|---|---|---|
| GET / PUT | `/api/v1/configuracoes/assistente` | Configuração: `ativo, modelo, instrucoes, max_tokens_saida, max_chamadas_ferramentas, mensagens_por_dia, mensagens_por_minuto, orcamento_mensal_usd, preco_entrada_1m_usd, preco_saida_1m_usd, retencao_dias, contexto_max_mensagens` |
| GET / POST | `/api/v1/configuracoes/assistente/integracoes` | Lista / cria integração `{ nome, tipo: "interno" \| "mcp_remoto", slug_interno?, url?, autenticacao: "token_usuario" \| "nenhuma" \| "ambiente", variavel_ambiente?, prefixo, ativa }` |
| PATCH / DELETE | `/api/v1/configuracoes/assistente/integracoes/:id` | Edita / remove |
| GET | `/api/v1/configuracoes/assistente/consumo` | `?mes=AAAA-MM` → totais, por colaborador, orçamento |
| GET | `/api/v1/configuracoes/assistente/status` | flag, worker (`/ready`), integrações (último erro), erros recentes |

Nenhuma resposta traz segredo: tokens ficam no ambiente (`DNA_AI_MCP_*` no worker) ou são emitidos por requisição.

## 4. Imagens e conversas compartilhadas (2026-11-30)

**Imagens (colar com Ctrl+V, anexar ou arrastar):**
- `POST /api/v1/assistente/conversas/:id/mensagens` aceita `{ conteudo, cliente_id, imagens?: [{ mime, dados }] }`:
  - `mime` ∈ `image/png`, `image/jpeg`, `image/webp`, `image/gif`;
  - `dados` em base64, sem o prefixo `data:`;
  - até **4** imagens, cada uma com até **4 MB** depois de decodificada;
  - `conteudo` pode ser vazio quando houver imagem.
- `Mensagem` ganha `anexos: [{ id, mime, tamanho }]`. O evento SSE `mensagem_usuario` também traz `anexos`.
- `GET /api/v1/assistente/anexos/:id` devolve a imagem (binário com o `content-type` dela). Só o dono da conversa ou, se ela estiver compartilhada, quem tem a página `assistente`.
- `GET /api/v1/assistente/estado` ganha `anexos: { max_imagens: 4, max_mb: 4, tipos: [...] }`.
- Para o worker: item do `historico` ganha `imagens?: [{ mime, base64 }]`. Só a pergunta mais recente leva as imagens; nas anteriores fica a nota `[imagem anexada anteriormente]`.

**Conversas compartilhadas (por conversa; nascem privadas):**
- Item de conversa ganha `compartilhada: boolean`.
- `PATCH /api/v1/assistente/conversas/:id` aceita `{ titulo?, compartilhada? }`. Só o dono.
- `GET /api/v1/assistente/compartilhadas?antes=&limite=` → `{ itens: [{ id, titulo, atualizado_em, dono: { nome } }], proximo }`. São as conversas compartilhadas por **outros** colegas.
- `GET /api/v1/assistente/conversas/:id/mensagens` também funciona para uma conversa compartilhada (leitura) e passa a devolver `conversa: { id, titulo, compartilhada, sou_dono, dono: { nome } }` junto com `itens` e `proximo`.
- **Só leitura** para quem não é dono: enviar, regenerar, renomear, apagar e feedback ficam com o dono (os outros recebem 404 ou 403).
- `POST /api/v1/assistente/conversas/:id/copiar` → `{ id, titulo, atualizado_em }`: cria uma cópia da conversa (mensagens e anexos) para quem pediu continuar.
