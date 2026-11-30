-- Foto do relatório de faturamento no momento da cobrança (colaborador, cargo, modalidade, início, situação, valor).
-- O portal das empresas lê esta coluna para mostrar de onde vem o valor do boleto. Nula nas cobranças antigas.
ALTER TABLE dna_work.cobranca_asaas ADD COLUMN IF NOT EXISTS itens jsonb;
