-- Disparador pelo CRM: registro de cada envio (lote) e das pessoas, com o andamento lido do CRM Bwipo (aditiva).
-- Um lote é um clique em "Criar" na tela /disparador/crm; as pessoas guardam o resultado (criado, já tinha deal, erro)
-- e, depois de "Consultar andamento", a etapa atual do deal e se a pessoa respondeu no WhatsApp.
CREATE TABLE IF NOT EXISTS dna_work.disparador_lote (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  criado_em timestamptz NOT NULL DEFAULT now(),
  id_usuario uuid,
  criado_por varchar(200) NOT NULL,
  etiqueta varchar(80),
  arquivo varchar(200),
  funil varchar(120) NOT NULL,
  fase varchar(120) NOT NULL,
  andamento_em timestamptz
);
CREATE INDEX IF NOT EXISTS disparador_lote_criado_idx ON dna_work.disparador_lote (criado_em DESC);

CREATE TABLE IF NOT EXISTS dna_work.disparador_pessoa (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_lote uuid NOT NULL REFERENCES dna_work.disparador_lote (id) ON DELETE CASCADE,
  telefone varchar(20) NOT NULL,
  nome varchar(160),
  status varchar(12) NOT NULL CHECK (status IN ('criado', 'ja_estava', 'erro')),
  motivo text,
  contato_id varchar(64),
  deal_id varchar(64),
  criado_em timestamptz NOT NULL DEFAULT now(),
  -- Andamento (preenchido por "Consultar andamento").
  deal_numero integer,
  funil_numero integer,
  funil_atual varchar(120),
  etapa_atual varchar(120),
  status_deal varchar(12),
  respondeu boolean,
  resposta text,
  respondeu_em timestamptz,
  ultima_mensagem_em timestamptz,
  atendente varchar(160),
  andamento_em timestamptz,
  andamento_erro text,
  UNIQUE (id_lote, telefone)
);
CREATE INDEX IF NOT EXISTS disparador_pessoa_telefone_idx ON dna_work.disparador_pessoa (telefone);
