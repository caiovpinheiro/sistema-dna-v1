import type { Pool, PoolClient } from "pg";

/**
 * Relatório de faturamento enviado à empresa antes do boleto ("em conferência"). O portal das empresas mostra esta
 * linha como uma fatura "Em conferência", com o relatório, e deixa contestar (fatura_contestacao.id_cobranca guarda
 * o id da conferência). Quando o boleto é gerado, a conferência passa a apontar para a cobrança e as contestações
 * dela passam para a cobrança. A tabela é a mesma nos dois sistemas.
 */
export type SituacaoConferencia = "aguardando" | "boleto";

type Db = Pool | PoolClient;

let garantida: Promise<void> | null = null;

export function garantirConferencia(db: Db) {
  garantida ??= db.query(`
    CREATE TABLE IF NOT EXISTS dna_work.faturamento_conferencia (
      id uuid PRIMARY KEY,
      id_empresa varchar(40) NOT NULL,
      mes integer NOT NULL,
      ano integer NOT NULL,
      consolidado boolean NOT NULL DEFAULT false,
      itens jsonb NOT NULL DEFAULT '[]'::jsonb,
      valor numeric(12,2) NOT NULL,
      situacao varchar(20) NOT NULL DEFAULT 'aguardando',
      id_cobranca uuid,
      enviado_em timestamptz NOT NULL DEFAULT now(),
      atualizado_em timestamptz NOT NULL DEFAULT now(),
      UNIQUE (id_empresa, mes, ano, consolidado)
    );
    CREATE INDEX IF NOT EXISTS faturamento_conferencia_empresa ON dna_work.faturamento_conferencia (id_empresa, situacao);
    ALTER TABLE dna_work.faturamento_conferencia ADD COLUMN IF NOT EXISTS aprovado_por varchar(255);
    ALTER TABLE dna_work.faturamento_conferencia ADD COLUMN IF NOT EXISTS aprovado_em timestamptz;
  `).then(() => undefined).catch((erro: unknown) => { garantida = null; throw erro; });
  return garantida;
}

/** Grava (ou atualiza, se ainda não virou boleto) a foto do relatório enviado para a empresa conferir. */
export async function registrarConferencia(db: Db, input: { id: string; idEmpresa: string; mes: string; ano: string; consolidado: boolean; itens: unknown[]; valor: number }) {
  await garantirConferencia(db);
  await db.query(`
    INSERT INTO dna_work.faturamento_conferencia (id, id_empresa, mes, ano, consolidado, itens, valor)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
    ON CONFLICT (id_empresa, mes, ano, consolidado) DO UPDATE
      SET itens = EXCLUDED.itens, valor = EXCLUDED.valor, enviado_em = now(), atualizado_em = now()
      WHERE dna_work.faturamento_conferencia.situacao = 'aguardando'
  `, [input.id, input.idEmpresa, Number(input.mes), Number(input.ano), input.consolidado, JSON.stringify(input.itens), input.valor]);
}

/** Conferência em aberto (ainda sem boleto) da empresa no mês. */
export async function conferenciaAguardando(db: Db, idEmpresa: string, mes: string, ano: string, consolidado: boolean) {
  await garantirConferencia(db);
  const { rows } = await db.query<{ id: string }>(`
    SELECT id::text FROM dna_work.faturamento_conferencia
    WHERE id_empresa = $1 AND mes = $2 AND ano = $3 AND consolidado = $4 AND situacao = 'aguardando'
  `, [idEmpresa, Number(mes), Number(ano), consolidado]);
  return rows[0]?.id ?? null;
}

/** A empresa contestou o relatório e a DNA Work ainda não respondeu? Então o boleto não pode sair. */
export async function temContestacaoAberta(db: Db, idConferencia: string) {
  const { rows } = await db.query<{ ok: string | null }>("SELECT to_regclass('dna_work.fatura_contestacao')::text AS ok");
  if (!rows[0]?.ok) return false;
  const aberta = await db.query(
    "SELECT 1 FROM dna_work.fatura_contestacao WHERE id_cobranca::text = $1 AND situacao IN ('aberta', 'em_analise')",
    [idConferencia],
  );
  return Boolean(aberta.rowCount);
}

/** O boleto saiu: a conferência aponta para a cobrança e as contestações (já respondidas) acompanham a fatura. */
export async function concluirConferencia(db: Db, idConferencia: string, idCobranca: string) {
  await db.query(
    "UPDATE dna_work.faturamento_conferencia SET situacao = 'boleto', id_cobranca = $2, atualizado_em = now() WHERE id::text = $1",
    [idConferencia, idCobranca],
  );
  const { rows } = await db.query<{ ok: string | null }>("SELECT to_regclass('dna_work.fatura_contestacao')::text AS ok");
  if (rows[0]?.ok) {
    await db.query("UPDATE dna_work.fatura_contestacao SET id_cobranca = $2 WHERE id_cobranca::text = $1", [idConferencia, idCobranca]);
  }
}

export type Conferencia = {
  id: string; id_empresa: string; mes: number; ano: number; consolidado: boolean;
  itens: Array<{ nome: string | null; cargo: string | null; modalidade: string | null; inicio?: string | null; situacao: string; valor: number; unidade?: string | null }>;
  valor: number; situacao: SituacaoConferencia; id_cobranca: string | null;
};

export async function buscarConferencia(db: Db, id: string) {
  await garantirConferencia(db);
  const { rows } = await db.query<Conferencia>(`
    SELECT id::text, id_empresa, mes, ano, consolidado, itens, valor::float8 AS valor, situacao, id_cobranca::text
    FROM dna_work.faturamento_conferencia WHERE id::text = $1
  `, [id]);
  return rows[0] ?? null;
}

/** A empresa aprovou o relatório pelo portal (quem e quando ficam na conferência). */
export async function marcarAprovacao(db: Db, id: string, usuario: string) {
  await db.query("UPDATE dna_work.faturamento_conferencia SET aprovado_por = $2, aprovado_em = now(), atualizado_em = now() WHERE id::text = $1", [id, usuario]);
}
