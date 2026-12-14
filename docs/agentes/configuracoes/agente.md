# Agente — Configurações

> Última revisão: 2026-12-11 (sync manual: public.vaga agora é gravada na hora; a rota só confere tudo); 2026-11-30 (confirmações em modal da página, sem window.confirm); 2026-11-30 (Assistente IA: remover integração confirma em modal da página); 2026-11-30 (Acessos: marcar/desmarcar administrador; Assistente IA: vínculo com o CRM); DNA AI: aba Assistente IA e página "DNA AI" no catálogo

## Para que serve

Tela só do administrador para gerenciar quem entra no sistema interno. Lista os usuários com contagem (total, com acesso, sem acesso), permite criar usuário (nome, e-mail, senha e páginas), bloquear/liberar o login, trocar a senha, marcar as páginas que cada pessoa pode usar (por área ou uma a uma) e apagar o usuário.

## Rotas e abas

| Rota | Componente | Arquivo | O que mostra |
|---|---|---|---|
| `/configuracoes` | `ConfiguracoesPage` | `frontend/src/pages/ConfiguracoesPage.tsx` | Cabeçalho padrão com "Novo usuário", três cartões de contagem, lista "Pessoas com login" à esquerda (selo Administrador ou Sem acesso, ou a quantidade de páginas; a escolhida fica em ciano) e o painel da direita. Sem ninguém escolhido, mostra um `Empty` com o que fazer. |
| `/configuracoes` (painel "Novo usuário") | `NovoUsuario` | mesmo arquivo | Seções "Dados de acesso" (Nome/E-mail/Senha) e "Páginas que pode usar"; Cancelar e "Criar usuário" no fim |
| `/configuracoes` (painel do usuário escolhido) | `Editor` | mesmo arquivo | Nome com selo (Administrador, Com acesso ou Sem acesso) e "Apagar usuário" (com confirmação) no topo; seções "Senha", "Entrada no sistema" ("Pode entrar no sistema") e "Páginas que pode usar"; "Salvar alterações" no fim |

Componentes internos: `PaginasMarcadas` (caixas agrupadas por área, cada área num quadro com "N de M"), `CaixaArea` (caixa da área com estado "meio marcado"), `Secao` (título e uma frase de cada parte do formulário) e `Contagem`. Erros e avisos usam `Alerta`.

## Arquivos

Frontend
- `frontend/src/pages/ConfiguracoesPage.tsx` — tudo da tela.
- `frontend/src/components/shell.tsx` — link "Configurações" só aparece para admin; a rota mostra "Somente o administrador configura os acessos." para os demais (`shell.tsx`, no `<main>`).
- `frontend/src/components/ui.tsx`, `frontend/src/lib/api.ts`.

Backend
- `backend/src/routes/index.ts` — rotas `/api/v1/configuracoes/*` (~linhas 591-620).
- `backend/src/services/acesso.service.ts` — `listar`, `criar`, `salvar`, `apagar`, `daSessao`.
- `backend/src/lib/paginas.ts` — `PAGINAS` (id, nome, grupo) e `IDS_PAGINA`.
- `backend/src/app.ts` — hook que exige admin para qualquer `/api/v1/configuracoes*`.
- `backend/src/services/sync-ciclo.service.ts` — usado só pela rota `POST /configuracoes/sync` (não chamada por esta tela).
- `prisma/migrations/20261021193000_app_usuario/migration.sql`, `prisma/migrations/20261025040000_acesso_paginas/migration.sql`, `prisma/migrations/20261113170000_pagina_disparador/migration.sql` (dá a página `disparador` a todos os usuários que já existiam).
- `backend/test/paginas.test.ts` — confere a página `disparador` no catálogo, a migration e o item do menu.

## API usada

| Método | Caminho | O que faz | Onde está no backend |
|---|---|---|---|
| GET | `/api/v1/configuracoes/acessos` | Usuários com páginas, contagens e catálogo `PAGINAS` | `AcessoService.listar` |
| POST | `/api/v1/configuracoes/usuarios` | Cria usuário ativo com senha e páginas; devolve o painel + `criado` (id) | `AcessoService.criar` |
| PATCH | `/api/v1/configuracoes/usuarios/:id` | Salva `ativo`, `paginas` e `senha` opcional | `AcessoService.salvar` |
| DELETE | `/api/v1/configuracoes/usuarios/:id` | Apaga o usuário e as páginas | `AcessoService.apagar` |
| POST | `/api/v1/configuracoes/sync?dry=1` | Dispara manualmente a conferência de todas as vagas em `public.vaga` (só Postgres), cargos e Notion. No dia a dia, `public.vaga` é gravada na hora por quem mexe na vaga. O agendado está desligado (só com `NOTION_SYNC_AGENDA=1`) | `SyncCicloService.executar` — **não é usado por esta tela** (não encontrei chamada no frontend) |

Todas as respostas de escrita devolvem o painel inteiro (mesmo formato do GET).

## Dados

Postgres, schema `dna_work`:
- `dna_work.app_usuario` — `id` (uuid gerado com `randomUUID`), `nome`, `email` (único, gravado em minúsculas), `senha_hash` (argon2, `@node-rs/argon2`), `ativo`, `admin`, `criado_em`. Lido e gravado.
- `dna_work.app_usuario_pagina` — (`id_usuario`, `pagina`), chave primária composta, FK para `app_usuario`. Lido e gravado (apaga tudo e reinsere ao salvar).

Variável usada: `ADMIN_EMAIL` (o administrador do ambiente). Nenhum serviço externo nesta tela.

## Regras e comportamentos importantes

- Acesso: o hook em `app.ts` recusa qualquer `/api/v1/configuracoes*` para quem não é admin (403 `ACESSO_NEGADO`). Admin = `app_usuario.admin = true`, ou e-mail igual a `ADMIN_EMAIL`, ou sessão `bootstrap-admin`.
- `listar` ordena por admin, depois ativos, depois nome; marca como admin quem tem e-mail igual a `ADMIN_EMAIL`.
- Criar (`acesso.service.ts:58-84`): nome 2–120, e-mail válido até 180, senha 8–80 (com `trim`) — validação zod na rota. O frontend exige pelo menos uma página marcada ("Marque pelo menos uma página."), o backend aceita lista vazia. E-mail igual ao `ADMIN_EMAIL` ou já existente (sem diferenciar maiúsculas) → 409 `EMAIL_EM_USO`. Ids de página desconhecidos são descartados em silêncio. Insere usuário e páginas numa transação; sempre cria com `ativo = true`, `admin = false`.
- Salvar (`acesso.service.ts:117-148`): senha opcional; se vier, mínimo 8 (422 `SENHA_CURTA`). Para admin só troca a senha; sem senha → 409 `ADMIN_PROTEGIDO` "O administrador mantém acesso a todas as páginas." Para os demais, atualiza `ativo`, mantém a senha se não vier nova, apaga e regrava todas as páginas (transação).
- Desmarcar "Pode entrar no sistema" bloqueia o login (`findStaff` exige `ativo`) e as requisições já abertas (403 `SEM_ACESSO`); as páginas ficam guardadas.
- Apagar (`acesso.service.ts:87-115`): 404 se não existe; admin → 409 `ADMIN_PROTEGIDO`; o próprio usuário logado → 409 `PROPRIO_USUARIO`. Apaga páginas e usuário numa transação. É definitivo. O frontend esconde o botão para admin e pede confirmação ("isso não pode ser desfeito").
- A mudança de páginas vale na próxima requisição da pessoa, porque a permissão é lida do banco a cada chamada (`daSessao`); o menu dela só muda quando o frontend recarregar `/auth/me`.
- **DNA AI** (`assistente`, grupo Geral): libera a página `/assistente` (item "DNA AI" do menu, que só aparece se o servidor também tiver `DNA_AI_ENABLED` ligado) e as rotas `/api/v1/assistente/*`. Ninguém recebe a página automaticamente (sem migration de liberação); o administrador marca a caixa. **É aqui que se define quem usa o assistente**; a aba Assistente IA não tem seletor de pessoas. Detalhes em [assistente](../assistente/agente.md).
- **Disparador pelo CRM** (`disparador-crm`, grupo Geral): item "Pelo CRM" do grupo "Disparador" do menu e as rotas `/api/v1/disparo-crm/*`. Não é liberada para ninguém automaticamente (não há migration); o administrador marca a caixa. Detalhes em [disparador](../disparador/agente.md).
- **Disparador Infojobs** (`disparador`, grupo Geral): é o item externo "Infojobs" do grupo "Disparador" do menu (`DISPARADOR_URL` em `shell.tsx`, abre em nova aba). A caixa só mostra ou esconde o item do menu; não protege nenhuma rota da API nem o endereço externo, que tem acesso próprio. Quando a página entrou no catálogo (2026-11-13), a migration `20261113170000_pagina_disparador` liberou para todos os usuários que já tinham login, porque até ali o item aparecia para todos. Usuário novo só vê se a caixa for marcada.
- Mensagens de sucesso: "Usuário criado.", "Acesso salvo.", "Usuário apagado."; após criar, o novo usuário fica selecionado.

- **Administrador pela tela (Acessos)**: a seção "Perfil" do usuário tem a caixa "Administrador". `PATCH /api/v1/configuracoes/usuarios/:id` aceita `admin` (`AcessoService.salvar`). Regras: o administrador do ambiente (`ADMIN_EMAIL`, marcado `protegido` na listagem) não pode ser rebaixado; ninguém tira o próprio admin (409 `PROPRIO_ADMIN`); administrador usa todas as páginas e as páginas marcadas ficam guardadas para se voltar a ser usuário comum; para apagar um administrador é preciso rebaixá-lo antes.

## Cuidados ao mudar

- O catálogo de páginas vem do backend (`PAGINAS` em `lib/paginas.ts`); os grupos da tela são o campo `grupo`. Página nova precisa estar também em `REGRAS_API` (backend) e `CAMINHOS` do `shell.tsx` (frontend), senão marcar a caixa não protege nada. Exceção: link externo do menu (como `disparador`) só precisa do `permitido("<id>")` em volta do item no `shell.tsx`.
- Página nova que antes era visível para todos: crie uma migration que dê a página aos usuários existentes (como `20261113170000_pagina_disparador`), senão todo mundo perde o acesso no deploy.
- Renomear um id em `PAGINAS` não migra `app_usuario_pagina`: as linhas antigas viram lixo e as pessoas perdem o acesso.
- No `Editor` de um admin o botão Salvar sem nova senha recebe 409 do backend; é esperado.
- A validação de senha existe no frontend e no backend (zod + service); mantenha as duas iguais.
- `POST /configuracoes/sync` mora sob o mesmo prefixo só para herdar a regra "só admin"; não mova sem recriar a proteção.
- A migration de criação semeia usuários reais; não copie dados dela para documentação ou testes.

## Como testar

- Entrar como admin, abrir `/configuracoes`: criar usuário de teste com algumas páginas, entrar com ele em outra janela e conferir o menu; desmarcar "Pode entrar no sistema" e ver o 403/bloqueio; trocar a senha; apagar.
- Entrar como não admin e abrir `/configuracoes`: deve aparecer "Somente o administrador configura os acessos."
- Disparador: marcar e desmarcar "Disparador Infojobs" (Geral) num usuário de teste, recarregar o sistema com ele e conferir o item "Disparador" no menu.
- Testes: `backend/test/paginas.test.ts` (catálogo, migration e menu do Disparador). Não encontrei teste específico do `AcessoService` nem das rotas `/configuracoes`. `backend/test/triagem-rotas.test.ts` simula `app_usuario`/`app_usuario_pagina` para checar a permissão de página.
- Comandos: `npm test -w backend`, `npm run lint -w backend`, `npm run lint -w frontend`.


## Aba "Integrações MCP" (Fase 4)

Rota `/configuracoes?aba=mcp` (chips "Acessos" e "Integrações MCP"; só administrador, pelo mesmo hook de `/api/v1/configuracoes*`). Componente: `frontend/src/components/integracoes-mcp.tsx`. Quatro áreas:

- **Integrações**: lista, nova (nasce desativada, sem ferramentas e sem colaboradores), editar nome, descrição, finalidade e instruções (o slug não muda), ativar/desativar (desativar revoga as conexões), duplicar (copia só configuração e ferramentas), copiar URL de conexão, ferramentas por módulo (individual ou módulo inteiro, com finalidade, página exigida, permissão e selo de serviço externo) e colaboradores (abrangência, permissões individuais, limite de ferramentas, registros autorizados, revogar, desvincular).
- **Colaboradores**: visão por pessoa. Por integração mostra ferramentas disponíveis e bloqueadas com a origem do bloqueio (painel, integração, colaborador, abrangência, permissão, OAuth), conexões ativas, chamadas, negados e último acesso; revoga por integração ou tudo.
- **Auditoria**: filtros (integração, colaborador, ferramenta, período, resultado), indicadores (chamadas, sucesso, erros, negados, limite, tempo médio, mais usadas, mais ativos, serviços externos: quantidade de chamadas, não custo) e tabela paginada. Sem token, segredo nem payload; respeita a retenção.
- **Infraestrutura**: MCP ligado, contrato, OAuth, modo do canal interno e validade do certificado, última chamada do gateway, prontidão e passos para o ChatGPT. Nunca mostra chave privada nem segredo HMAC (só no EasyPanel).

API (`backend/src/mcp/admin.ts`, prefixo `/api/v1/configuracoes/mcp`): GET `resumo`, `ferramentas`, `integracoes`, `colaboradores`, `auditoria`, `registros/busca`; POST `integracoes`; GET e PATCH `integracoes/:id`; POST `integracoes/:id/ativa`, `duplicar`, `revogar`; PUT `integracoes/:id/ferramentas`; PUT e DELETE `integracoes/:id/colaboradores/:usuario`; GET `.../registros`; GET `colaboradores/:id`; POST `colaboradores/:id/revogar`.

Dados: tabelas `dna_work.mcp_*` (migrations `20261126120000_mcp_base` e `20261127120000_mcp_gestao`, esta com `abrangencia` e `mcp_integracao_usuario_registro`). Regras e limites da abrangência em `docs/mcp/abrangencia.md`.

Cuidados: "próprios" e "equipe" ficam indisponíveis (o banco não registra responsável nem equipe); toda mudança vale na próxima chamada, sem rebuild; não expor segredos. Testes: `backend/test/mcp-admin.test.ts` e `backend/test/mcp-abrangencia.test.ts`.


## Aba "Base de conhecimento" (Fase 5)

Rota `/configuracoes?aba=conhecimento` (só administrador). Componentes: `frontend/src/components/base-conhecimento.tsx`, `frontend/src/components/markdown.tsx` e `frontend/src/lib/markdown.ts` (Markdown seguro, sem HTML cru). Três áreas:

- **Artigos**: lista com pesquisa e filtros (categoria, módulo, status, só desatualizados) e selos (rascunho pendente, revisar, acesso restrito); editor com título, resumo, Markdown com pré-visualização (lado a lado em tela larga, alternado no celular), tags, palavras-chave, referência, fonte e nota; organização (categoria, módulo, revisar em); permissões (só administradores, páginas exigidas, integrações); ações Salvar rascunho, Publicar (confirmação), Arquivar/Reativar, Duplicar e Histórico (ver versão, restaurar como novo rascunho).
- **Categorias**: criar, renomear, ativar/desativar (desativar tira os artigos do MCP).
- **Testar a busca**: mostra o que `buscar_conhecimento` encontra (só publicado), com relevância e trechos.

API (`backend/src/conhecimento/admin.ts`, prefixo `/api/v1/configuracoes/conhecimento`): GET `opcoes`, `categorias`, `artigos`, `artigos/:id`, `artigos/:id/versoes`, `artigos/:id/versoes/:v`, `auditoria`, `busca`; POST `categorias`, `artigos`, `artigos/:id/publicar|arquivar|reativar|duplicar`, `artigos/:id/versoes/:v/restaurar`, `importar`; PATCH `categorias/:id`, `artigos/:id`; PUT `artigos/:id/rascunho`.

Dados: `dna_work.conhecimento_*` (migration `20261128120000_conhecimento`). Regras completas em `docs/mcp/conhecimento.md`. Cuidados: a versão publicada é imutável; publicar é a única forma de mudar o que o MCP vê; nunca colocar dados pessoais, conversas reais ou credenciais nos artigos. Testes: `backend/test/mcp-conhecimento.test.ts`, `frontend/test/markdown.test.ts`.


## Aba "Assistente IA" (DNA AI)

Rota `/configuracoes?aba=assistente` (chip "Assistente IA"; só administrador, pelo mesmo hook de `/api/v1/configuracoes*`; funciona com `DNA_AI_ENABLED` desligado, para configurar antes de ligar). Componente: `frontend/src/components/configuracoes-assistente.tsx`. No topo, um aviso lembra que quem pode usar o assistente é definido na aba Acessos (página "DNA AI"). Quatro áreas:

- **Configuração**: "Assistente ativo" (pausa para todos sem deploy), modelo da OpenAI (vazio = `modelo_padrao` do servidor, `DNA_AI_MODELO_PADRAO`), instruções institucionais (textarea grande, 20 a 20.000 caracteres) e limites: tokens por resposta (256–32.000), consultas por resposta (0–30), mensagens por dia (1–10.000) e por minuto (1–120) por pessoa, mensagens de contexto (2–100), retenção em dias (30–3.650), orçamento mensal em US$ (0 = sem limite) e preços por 1M tokens de entrada e saída (para estimar custo). A tela valida as mesmas faixas do `configSchema` do backend antes do PUT. O aviso de sucesso fica no componente pai porque o formulário remonta quando a configuração recarrega.
- **Integrações**: lista (ativa/desativada, tipo, prefixo, slug ou URL, autenticação, último erro) com editar e remover (confirmação). Formulário: nome (2–80), prefixo das ferramentas (`[a-z][a-z0-9]{1,15}`, entra no nome da função, ex.: `dna__buscar_vagas`), tipo "Interno" (slug de uma integração da aba Integrações MCP; autenticação fixa "token do próprio colaborador") ou "MCP remoto" (URL https; autenticação "variável de ambiente do worker" ou "sem autenticação"), nome da variável só quando a autenticação é "ambiente" (`DNA_AI_MCP_*`, com a dica de que o token de verdade fica no ambiente do `dna-ai-worker`) e "Integração ativa". Nenhum token é mostrado ou enviado por esta tela.
- **Consumo**: mês (`<input type="month">`, padrão o mês atual) → orçamento usado × limite com barra (âmbar a partir de 80%, vermelha em 100%), totais (conversas, mensagens, tokens de entrada e saída, custo estimado, consultas a ferramentas e as com erro, erros) e tabela por colaborador. Mostra o aviso `custo_estimado` quando os preços estão zerados.
- **Status**: `DNA_AI_ENABLED`, "ativo no painel", gateway MCP interno ligado, worker (configurado, pronto, OpenAI configurada, latência, gerações em andamento / concorrência máxima, erro do `/ready`), integrações com último erro e tabela de erros recentes (respostas e ferramentas, com código e colaborador). Botão "Verificar de novo".

API (`backend/src/assistente/index.ts`, prefixo `/api/v1/configuracoes/assistente`, contrato em `docs/dna-ai/contrato.md`, seção 3): GET e PUT `/`; GET e POST `integracoes`; PATCH e DELETE `integracoes/:id`; GET `consumo?mes=AAAA-MM`; GET `status`. O contrato não detalha o formato de consumo e status; a tela segue os nomes do backend (`totais.custo_usd`, `por_usuario`, `flag.DNA_AI_ENABLED`, `worker.ok`/`detalhe`, `erros.respostas`/`erros.ferramentas`) e lê de forma tolerante (campo ausente vira 0 ou "—").

Dados: `dna_work.ai_config` (linha única), `dna_work.ai_integracao`, `dna_work.ai_mensagem`, `dna_work.ai_execucao_ferramenta` (migration `20261130120000_dna_ai`). Cuidados: não colocar senha, token ou dado pessoal nas instruções; mudança de configuração vale na próxima mensagem; a variável `DNA_AI_MCP_*` precisa existir no worker com o mesmo nome. Testes: `backend/test/assistente.test.ts`; a tela não tem teste automatizado.

O Markdown seguro (`lib/markdown.ts`/`components/markdown.tsx`) usado pela pré-visualização da Base de conhecimento passou a entender tabelas GFM (`| a | b |` + `|---|---|`) e ganhou a opção `linksInternos`, usada só pelo chat do DNA AI; a base de conhecimento continua aceitando só links http(s) e mailto.

### Vínculo com o CRM (dentro da aba Assistente IA)

Área "Vínculo com o CRM": cada colaborador com o atendente do CRM Bwipo vinculado (`dna_work.crm_usuario_vinculo`). O vínculo é automático pelo nome (único) no primeiro uso das ferramentas de atendimento; o administrador confirma ou corrige pelo seletor (`GET/PUT /api/v1/configuracoes/assistente/crm-vinculos`, `backend/src/crm-atendimento/servico.ts`). As ferramentas MCP `crm_meus_atendimentos` e `crm_conversa_candidato` só mostram conversas do atendente vinculado (docs/mcp/ferramentas.md, seção do CRM).
