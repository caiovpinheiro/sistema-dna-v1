-- DNA AI: assistente nativo do painel. Migration só aditiva (nenhuma tabela existente muda).

-- Configuração única do assistente (linha id = 1). Credenciais NÃO ficam aqui: ficam no ambiente dos serviços.
CREATE TABLE IF NOT EXISTS dna_work.ai_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ativo boolean NOT NULL DEFAULT true,
  modelo varchar(80) NOT NULL DEFAULT '',
  instrucoes text NOT NULL DEFAULT '',
  max_tokens_saida integer NOT NULL DEFAULT 2000 CHECK (max_tokens_saida BETWEEN 256 AND 32000),
  max_chamadas_ferramentas integer NOT NULL DEFAULT 8 CHECK (max_chamadas_ferramentas BETWEEN 0 AND 30),
  mensagens_por_dia integer NOT NULL DEFAULT 200 CHECK (mensagens_por_dia BETWEEN 1 AND 10000),
  mensagens_por_minuto integer NOT NULL DEFAULT 6 CHECK (mensagens_por_minuto BETWEEN 1 AND 120),
  orcamento_mensal_usd numeric(12, 2) NOT NULL DEFAULT 0 CHECK (orcamento_mensal_usd >= 0),
  preco_entrada_1m_usd numeric(10, 4) NOT NULL DEFAULT 0 CHECK (preco_entrada_1m_usd >= 0),
  preco_saida_1m_usd numeric(10, 4) NOT NULL DEFAULT 0 CHECK (preco_saida_1m_usd >= 0),
  retencao_dias integer NOT NULL DEFAULT 180 CHECK (retencao_dias BETWEEN 30 AND 3650),
  contexto_max_mensagens integer NOT NULL DEFAULT 20 CHECK (contexto_max_mensagens BETWEEN 2 AND 100),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid
);

INSERT INTO dna_work.ai_config (id, instrucoes) VALUES (1,
  'Você é o DNA AI, assistente corporativo da DNA Work. Sua função é auxiliar os colaboradores nas atividades operacionais, comerciais, administrativas e de recrutamento e seleção. Utilize prioritariamente as informações da base de conhecimento institucional e dos sistemas integrados. Consulte as ferramentas disponíveis sempre que precisar de informações atualizadas. Seja objetivo, preciso e orientado à resolução de problemas. Não invente informações, dados, regras ou procedimentos. Respeite integralmente as permissões do usuário e informe quando uma informação não estiver disponível.'
) ON CONFLICT (id) DO NOTHING;

-- Integrações MCP que o assistente usa. "interno" = MCP da DNA Work (token do próprio usuário, emitido por requisição);
-- "mcp_remoto" = outro servidor MCP (ex.: Bwipo), com token lido do ambiente do worker (DNA_AI_MCP_*), nunca do banco.
CREATE TABLE IF NOT EXISTS dna_work.ai_integracao (
  id uuid PRIMARY KEY,
  nome varchar(80) NOT NULL,
  tipo varchar(20) NOT NULL CHECK (tipo IN ('interno', 'mcp_remoto')),
  slug_interno varchar(60),
  url varchar(500),
  autenticacao varchar(20) NOT NULL CHECK (autenticacao IN ('token_usuario', 'nenhuma', 'ambiente')),
  variavel_ambiente varchar(80),
  prefixo varchar(20) NOT NULL UNIQUE,
  ativa boolean NOT NULL DEFAULT true,
  ultimo_erro varchar(300),
  ultimo_erro_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dna_work.ai_conversa (
  id uuid PRIMARY KEY,
  id_usuario uuid NOT NULL REFERENCES dna_work.app_usuario (id) ON DELETE CASCADE,
  titulo varchar(120) NOT NULL DEFAULT 'Nova conversa',
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversa_usuario_idx ON dna_work.ai_conversa (id_usuario, atualizado_em DESC);

CREATE TABLE IF NOT EXISTS dna_work.ai_mensagem (
  id uuid PRIMARY KEY,
  id_conversa uuid NOT NULL REFERENCES dna_work.ai_conversa (id) ON DELETE CASCADE,
  id_usuario uuid NOT NULL,
  papel varchar(10) NOT NULL CHECK (papel IN ('user', 'assistant')),
  conteudo text NOT NULL DEFAULT '',
  estado varchar(12) NOT NULL DEFAULT 'completa' CHECK (estado IN ('gerando', 'completa', 'interrompida', 'erro')),
  cliente_id uuid,
  modelo varchar(80),
  tokens_entrada integer NOT NULL DEFAULT 0,
  tokens_saida integer NOT NULL DEFAULT 0,
  custo_usd numeric(12, 6) NOT NULL DEFAULT 0,
  ferramentas jsonb NOT NULL DEFAULT '[]'::jsonb,
  erro_codigo varchar(40),
  feedback smallint NOT NULL DEFAULT 0 CHECK (feedback IN (-1, 0, 1)),
  feedback_comentario varchar(500),
  feedback_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_mensagem_conversa_idx ON dna_work.ai_mensagem (id_conversa, criado_em);
CREATE INDEX IF NOT EXISTS ai_mensagem_usuario_idx ON dna_work.ai_mensagem (id_usuario, criado_em);
CREATE INDEX IF NOT EXISTS ai_mensagem_criado_idx ON dna_work.ai_mensagem (criado_em);
-- Idempotência: o mesmo envio (cliente_id) do mesmo usuário nunca grava duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS ai_mensagem_cliente_uidx ON dna_work.ai_mensagem (id_usuario, cliente_id) WHERE cliente_id IS NOT NULL;

-- Auditoria do assistente: que ferramenta, de qual integração, para qual usuário, com qual resultado. Sem argumentos nem resultados.
CREATE TABLE IF NOT EXISTS dna_work.ai_execucao_ferramenta (
  id bigserial PRIMARY KEY,
  id_mensagem uuid REFERENCES dna_work.ai_mensagem (id) ON DELETE SET NULL,
  id_usuario uuid NOT NULL,
  id_integracao uuid,
  ferramenta varchar(120) NOT NULL,
  resultado varchar(12) NOT NULL CHECK (resultado IN ('ok', 'erro')),
  erro_codigo varchar(40),
  duracao_ms integer,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_execucao_criado_idx ON dna_work.ai_execucao_ferramenta (criado_em);
CREATE INDEX IF NOT EXISTS ai_execucao_usuario_idx ON dna_work.ai_execucao_ferramenta (id_usuario, criado_em);
