-- DNA AI: imagens anexadas às perguntas e conversas compartilhadas com a equipe (aditiva).

ALTER TABLE dna_work.ai_conversa ADD COLUMN IF NOT EXISTS compartilhada boolean NOT NULL DEFAULT false;
ALTER TABLE dna_work.ai_conversa ADD COLUMN IF NOT EXISTS compartilhada_em timestamptz;
CREATE INDEX IF NOT EXISTS ai_conversa_compartilhada_idx ON dna_work.ai_conversa (atualizado_em DESC) WHERE compartilhada;

-- Imagens das perguntas (até 4 por mensagem, 4 MB cada). Ficam no banco para o histórico e para cópias da conversa;
-- saem junto quando a conversa é apagada (retenção ou exclusão).
CREATE TABLE IF NOT EXISTS dna_work.ai_anexo (
  id uuid PRIMARY KEY,
  id_mensagem uuid NOT NULL REFERENCES dna_work.ai_mensagem (id) ON DELETE CASCADE,
  id_usuario uuid NOT NULL,
  mime varchar(30) NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  tamanho integer NOT NULL CHECK (tamanho > 0 AND tamanho <= 4194304),
  dados bytea NOT NULL,
  posicao smallint NOT NULL DEFAULT 0,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_anexo_mensagem_idx ON dna_work.ai_anexo (id_mensagem, posicao);
