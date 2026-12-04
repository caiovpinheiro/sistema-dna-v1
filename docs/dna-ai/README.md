# DNA AI — assistente nativo do painel

> Última revisão: 2026-12-04 (tom dos textos igual ao do ChatGPT); 2026-11-30 (primeira entrega). Contratos detalhados: [contrato.md](contrato.md).

O DNA AI é **mais uma interface** da inteligência corporativa da DNA Work, ao lado do ChatGPT externo. As duas usam o **mesmo MCP interno**, a **mesma base de conhecimento** e as **mesmas permissões e auditoria**. Nada de regra de negócio foi duplicado.

## Arquitetura

| Peça | Onde | Responsabilidade |
|---|---|---|
| Tela `/assistente` e aba **Configurações › Assistente IA** | `frontend/` | Conversa com streaming, histórico, administração |
| Módulo `backend/src/assistente/` | monólito (`sistema-dna`) | Identidade do usuário, página `assistente`, limites, orçamento, histórico (PostgreSQL), token MCP do usuário, proxy do stream |
| `dna-ai-worker/` | serviço novo e independente | OpenAI Responses API (streaming, `store: false`), cliente MCP, laço de ferramentas, concorrência, timeouts, retry |
| Gateway MCP + API interna | já existiam | Ferramentas, políticas, abrangência e auditoria (as mesmas do ChatGPT) |

Fluxo de uma pergunta:
1. O navegador manda `POST /api/v1/assistente/conversas/:id/mensagens` com o cookie do painel.
2. O monólito confere a sessão, a página `assistente`, o usuário real (`app_usuario`), os limites por minuto e por dia e o orçamento do mês.
3. Para cada integração ativa:
   - **MCP interno:** se o usuário está vinculado à integração em *Integrações MCP*, o monólito emite um **token MCP do próprio usuário**. O token é só leitura, só para aquela integração, vale ~3 min e é revogado ao fim da resposta.
   - **MCP remoto:** o token vem do ambiente do worker (`DNA_AI_MCP_*`).
4. O monólito chama o worker pela rede privada, com assinatura HMAC (`DNA_AI_WORKER_SECRET`), e repassa o stream ao navegador em SSE.
5. O worker conversa com a OpenAI e chama as ferramentas no gateway MCP com o token do usuário. Por isso o MCP aplica **a cada chamada** as regras de sempre: usuário ativo, vínculo, ferramentas liberadas, abrangência, escopo, limite por minuto e auditoria (cliente `dna-ai-painel`).
6. O monólito grava a pergunta, a resposta, os tokens, o custo estimado e as ferramentas usadas, em `ai_execucao_ferramenta`, sem argumentos nem resultados.

Garantias de segurança:
- O token MCP e o segredo do worker nunca vão ao navegador nem ao modelo.
- O worker não tem banco.
- Uma conversa de outro usuário responde 404.
- Os limites e o orçamento são aplicados no servidor.
- O resultado das ferramentas e da base de conhecimento é tratado como dado, nunca como instrução. Essa é uma regra fixa do worker que a instrução institucional não substitui.
- **Tom dos textos para candidatos e empresas** (`TOM_COMERCIAL` em `dna-ai-worker/src/orquestrador.ts`, sempre aplicado, entre a instrução institucional e as regras de segurança; revisto em 2026-12-04 para escrever como o ChatGPT externo): o que o usuário pede (formato, tamanho, quantidade de versões, "só a descrição") manda; texto corrido, bem escrito, acolhedor e convidativo, sem emojis nem *negrito* fora do WhatsApp; abre pelo que a pessoa ganha, descreve a rotina de forma atrativa e fecha com o valor para ela; sem formato pedido, um parágrafo de 40 a 80 palavras. Usa só os dados que o usuário deu (não consulta a vaga nem acrescenta empresa, loja, bairro, salário ou benefícios sem pedido). Chamada para ação só se pedida ou em mensagem direta de WhatsApp. "Mais persuasivo" gera **uma** versão mais forte, no mesmo formato. Nada de fatos inventados ou exageros sem base. Antes (2026-12-03) a regra pedia gancho de vendedor, chamada para ação sempre, formato de WhatsApp, consulta da vaga para trazer atrativos e 2 opções em "mais persuasivo".
- Ao modelo vai o primeiro nome do usuário e o que as ferramentas devolvem. Os dados sensíveis já saem mascarados pelas próprias ferramentas MCP (CPF, documentos e afins nunca saem).

## Fontes de dados sem configuração extra

Se a aba *Assistente IA* não tiver uma integração interna cadastrada, o assistente usa **automaticamente** o MCP interno nas integrações em que o colaborador está vinculado (*Integrações MCP*), com o token do próprio colaborador.
- Sem nenhum vínculo, a conversa mostra o aviso "Nenhuma fonte de dados está liberada para você…", em vez de o modelo responder que não consegue consultar.
- Para o assistente consultar vagas, candidatos, a base e o CRM, basta o colaborador estar vinculado à integração e as ferramentas estarem ligadas nela.

## Imagens na conversa

Dá para colar com Ctrl+V, anexar ou arrastar imagens (PNG, JPEG, WebP ou GIF).
- **Limites:** até 4 imagens por pergunta, com até 4 MB cada.
- **Validação:** o servidor confere o tipo real do arquivo (assinatura), não só o que o navegador declara.
- **Guarda:** as imagens ficam no banco (`dna_work.ai_anexo`) e somem com a conversa.
- **Envio ao modelo:** só a pergunta atual leva as imagens. As anteriores viram a nota "[imagem anexada anteriormente]", para não pagar de novo.
- **Modelo:** precisa aceitar imagem (visão). Se o modelo configurado não aceitar, troque na aba.

## Conversas compartilhadas

Toda conversa nasce **privada**. O dono pode marcar "Compartilhar com a equipe":
- ela aparece em "Compartilhadas com a equipe" para quem tem a página DNA AI;
- é **somente leitura** para os outros;
- quem quiser continuar cria uma **cópia própria**, que nasce privada e zera o consumo (já contado na original);
- deixar de compartilhar tira o acesso na hora, inclusive às imagens.

Atenção: compartilhar expõe tudo o que está na conversa, inclusive dados que o dono consultou com as permissões dele. A tela avisa antes.

## Atendimento no CRM Bwipo (responder candidatos)

O assistente lê os atendimentos de WhatsApp do CRM pelas ferramentas MCP `crm_meu_usuario`, `crm_meus_atendimentos`, `crm_conversa_candidato`, `crm_funil` e `crm_sem_resposta`.
- Usa a chave de integração que já existe no `sistema-dna` (`CRM_DNA_API_TOKEN`). Ela nunca sai do monólito.
- **Recorte por colaborador:** cada um só vê as conversas atribuídas a ele no CRM. O vínculo colaborador ↔ atendente é automático pelo nome, e o administrador corrige em *Assistente IA › Vínculo com o CRM*. Sem vínculo, o colaborador não vê conversas; o administrador vê todas.
- **Funil e "quem está sem resposta":** `crm_funil` mostra as etapas de um funil com o volume de negócios abertos. `crm_sem_resposta` lista quem mandou a última mensagem e ainda não teve retorno, nas etapas pedidas (ex.: "depois de Atendimento Candidatura"), do mais antigo ao mais novo, com o **link do negócio no Bwipo** (`CRM_DNA_APP_URL`, padrão https://dnawork.bwipo.com). Para isso o monólito lê todas as conversas abertas do CRM (a API não filtra "aguardando resposta"); essa leitura leva cerca de 1 minuto (10.000+ conversas), por isso é feita ao subir o servidor, fica guardada e é atualizada em segundo plano quando tem mais de 5 minutos e alguém consulta. Logo depois de um deploy, a resposta pode ser "tente de novo em instantes".
- **Desempenho:** `crm_desempenho` responde "analise meu desempenho" pelos **cards** de que o consultor é dono (a equipe trabalha no pipeline e move os cards à mão; o status da conversa não importa): cards por etapa, quantos esperam resposta da equipe (e há mais de 24 h), a espera mais antiga, cards sem conversa, com interação e novos no período (até 14 dias), e quem espera há mais tempo, com o link do card. O colaborador vê os próprios números; o administrador, a equipe. A API do CRM ignora o filtro por atendente, por isso o recorte é feito no monólito sobre essas leituras.
- **Fila:** conversas atribuídas ao agente de IA ou sem atendente aparecem para todos; as de outro atendente humano, só para o administrador.
- **"Ajude-me a responder um candidato":** o assistente lê a conversa, consulta a base de conhecimento e **sugere** a resposta. Quem envia é o atendente, no CRM. O assistente também avisa quando a janela de 24 h do WhatsApp fechou.
- **Ativar:** ligue as três ferramentas na integração MCP interna (*Integrações MCP*).

## Base de conhecimento

O DNA AI usa as ferramentas MCP que já existiam: `buscar_conhecimento`, `consultar_documento` e `listar_categorias_conhecimento`.
- **Mesma base:** é a mesma de `/configuracoes?aba=conhecimento`, só com artigos publicados e autorizados para o usuário.
- **Sempre atualizada:** é lida na hora, sem novo deploy, sem treino e sem banco vetorial.
- **Liberação:** para o assistente consultar a base, essas ferramentas precisam estar ligadas na integração MCP interna usada pelo DNA AI, e o colaborador precisa estar vinculado a ela.

## Interoperabilidade com o ChatGPT externo

- Os endpoints e as ferramentas MCP existentes não mudaram. O ChatGPT continua conectado como antes.
- **Ferramenta nova** adicionada ao MCP:
  - No DNA AI, ela aparece na hora: o worker descobre as ferramentas a cada pergunta.
  - No ChatGPT, ela aparece depois de atualizar a conexão do plugin.
- As permissões ficam num lugar só: o vínculo do colaborador em *Integrações MCP* vale para as duas interfaces.
- O cruzamento entre o MCP interno e o do Bwipo é feito pelo modelo nas duas interfaces. Por exemplo, `localizar_candidato_por_deal` usa o `deal_id` que o Bwipo devolve.

## Variáveis de ambiente

**Monólito (`sistema-dna`)**

| Variável | Obrigatória | Uso |
|---|---|---|
| `DNA_AI_ENABLED` | sim para ligar | `1` liga o módulo. Com `0` (padrão), as rotas do usuário respondem 404 e o menu some. |
| `DNA_AI_WORKER_URL` | sim | Endereço **privado** do worker, ex.: `http://dnaworkia_dna-ai-worker:3100`. |
| `DNA_AI_WORKER_SECRET` | sim | Segredo compartilhado com o worker (32+ caracteres). |
| `DNA_AI_MODELO_PADRAO` | não | Modelo quando a aba não define um. Vazio (padrão) = o mesmo `LUNA_MODEL` da Luna. |
| `DNA_AI_TIMEOUT_MS` | não | Tempo máximo de uma resposta (padrão 150000). |

**Worker (`dna-ai-worker`)**: veja `dna-ai-worker/.env.example`. As principais são:
- `DNA_AI_WORKER_SECRET`, com o mesmo valor do monólito.
- `OPENAI_API_KEY` e `OPENAI_API_URL`. A chave pode ser a mesma já usada pela Luna, mas fica só no ambiente do worker.
- `DNA_AI_MAX_CONCORRENCIA`.
- `DNA_AI_MCP_<NOME>`: tokens de MCPs remotos, se houver.

## Implantação no EasyPanel (ambiente de teste primeiro)

1. **Migration:** é só aditiva (`prisma/migrations/20261130120000_dna_ai`). Ela roda no deploy normal do monólito (`prisma migrate deploy`).
2. **Serviço novo `dna-ai-worker`** (deploy pelo GitHub Actions, igual ao monólito):
   - **Fonte:** Imagem Docker `ghcr.io/caiovpinheiro/sistema-dna-v1-dna-ai-worker:latest`, com usuário e token do GHCR (leitura de pacotes), como o monólito.
   - **Porta:** 3100. **Sem domínio público**: só a rede interna.
   - **Variáveis:** `DNA_AI_WORKER_SECRET`, `OPENAI_API_KEY` e `OPENAI_API_URL`.
   - **Réplicas:** uma só. O cache anti-replay é por processo.
   - **Deploy automático:** copie a URL do webhook de deploy do serviço no EasyPanel para o segredo `WEBHOOK_DEPLOY_DNA_AI_WORKER` do GitHub (Settings › Secrets and variables › Actions). O workflow `.github/workflows/deploy-dna-ai-worker.yml` roda a cada push na `main` que mexa em `dna-ai-worker/` (ou manualmente): testa, publica a imagem e chama o webhook. A primeira imagem só existe depois do primeiro push na `main` (ou de uma execução manual do workflow).
3. **Variáveis no `sistema-dna`:** `DNA_AI_WORKER_URL`, `DNA_AI_WORKER_SECRET` e, por último, `DNA_AI_ENABLED=1`.
4. **Configurações › Assistente IA:**
   - Revise o modelo, as instruções, os limites, o orçamento e os preços por 1M de tokens (para estimar o custo).
   - Crie a integração **interna**: tipo `interno`, `slug_interno` igual ao da integração MCP (ex.: `mcpinterno`), autenticação `token_usuario`, prefixo `dna`.
5. **Acessos:** libere a página **DNA AI** para quem vai usar. O administrador já tem acesso.
6. **Integrações MCP:** vincule esses colaboradores à integração interna e ligue as ferramentas da base de conhecimento.
7. **Teste com dois perfis:** um administrador e um operador, conferindo:
   - uma pergunta simples;
   - uma pergunta que usa vagas;
   - uma que usa um procedimento da base;
   - interromper uma resposta;
   - recarregar a página e ver o histórico.

## Rollback

| Situação | Ação | Efeito |
|---|---|---|
| Desligar já | `DNA_AI_ENABLED=0` no `sistema-dna` (ou desmarcar **Ativo** na aba) | Menu some e as rotas param. O resto do painel, o MCP e o ChatGPT seguem iguais. |
| Problema no worker | Parar o serviço `dna-ai-worker` | O painel responde "DNA AI indisponível". Nada mais é afetado. |
| Voltar o código | Reverter o merge do DNA AI | As tabelas `ai_*` ficam no banco sem uso. Elas não interferem e podem ser removidas depois. |

## Testes

- **Monólito:** `backend/test/assistente.test.ts`, com o banco real e um worker falso que confere a assinatura do contrato.
- **Worker:** `dna-ai-worker/test`, com OpenAI e MCP falsos (`npm run ai:test`).
- **Interface:** `frontend/test`.

## Pendências reais

1. **MCP do Bwipo (servidor MCP próprio do Bwipo):** continua sem URL nem autenticação conhecidas. Para o caso de uso de atendimento isso não bloqueia nada: o DNA AI e o ChatGPT leem as conversas pela API REST do CRM, pelas ferramentas do MCP interno (seção acima). Se no futuro quiser usar o MCP do Bwipo diretamente, a integração remota já está pronta na aba.
2. **OpenAI real:** os testes usam servidores falsos. Falta validar no ambiente de teste com a chave real o formato aceito pela Responses API para devolver itens de raciocínio com `store: false`. O worker já tem fallback automático sem `include`.
3. **Escala:** o worker roda com uma réplica, porque o anti-replay é em memória. Para várias réplicas, o anti-replay precisa ir para o banco do monólito.
