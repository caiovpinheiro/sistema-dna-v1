-- Vínculo entre o usuário do painel e o atendente do CRM Bwipo (aditiva).
-- O CRM não expõe e-mail dos atendentes para a chave de integração; o vínculo é feito pelo nome (automático, quando único)
-- ou definido pelo administrador (manual). As ferramentas de atendimento do MCP só mostram as conversas do atendente vinculado.
CREATE TABLE IF NOT EXISTS dna_work.crm_usuario_vinculo (
  id_usuario uuid PRIMARY KEY REFERENCES dna_work.app_usuario (id) ON DELETE CASCADE,
  crm_usuario_id varchar(64) NOT NULL,
  crm_nome varchar(160),
  origem varchar(10) NOT NULL CHECK (origem IN ('auto', 'manual')),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_usuario_vinculo_crm_idx ON dna_work.crm_usuario_vinculo (crm_usuario_id);
