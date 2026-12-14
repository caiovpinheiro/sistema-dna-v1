import { isoToLegacy } from "../lib/dates.js";
import type { ContratacaoListQuery } from "../schemas/contratacao.js";
import { many, one, REGIME_SQL, sortClause, type Db } from "./sql.js";
import { condicaoPorPalavras, palavrasDaBusca } from "../lib/busca-texto.js";

export type ContratacaoRow = {
  id_contratacao: number;
  id_vaga: string | null;
  id_candidato: string | null;
  id_empresa: string | null;
  data_contratacao: string | null;
  data_demicao: string | null;
  status: number | null;
  contador: number | null;
  comparador: string | null;
  datainicio: string | null;
  datafim: string | null;
  ferias: number | null;
  id_supervisor: number | null;
  id_responsavel_agente: number | null;
  candidato_nome: string | null;
  candidato_cpf: string | null;
  empresa_razao: string | null;
  empresa_fantasia: string | null;
  cargo: string | null;
  salario: string | null;
  tipo_vaga: number | null;
  modalidade: string | null;
  carga_horaria: string | null;
  /** Só na listagem com rescisao=1. */
  rescisao_assinatura?: string | null;
  rescisao_data?: string | null;
};

const SELECT = `
  SELECT cv.id_contratacao, cv.id_vaga, cv.id_candidato, cv.id_empresa, cv.data_contratacao,
         cv.data_demicao, cv.status, cv.contador, cv.comparador, cv.datainicio, cv.datafim,
         cv.ferias, cv.id_supervisor, cv.id_responsavel_agente,
         c.nome AS candidato_nome, c.cpf AS candidato_cpf,
         e.razao_social AS empresa_razao, e.nome_fantasia AS empresa_fantasia,
         v.cargo, v.salario, v.tipo_vaga, v.carga_horaria, m.descricao AS modalidade
  FROM dna_work.conratacaovaga cv
  LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
  LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
  LEFT JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
  LEFT JOIN dna_work.modalidade_vaga m ON m.id = v.tipo_vaga
`;

const SORTS: Record<string, string> = {
  data_inicio: "cv.datainicio",
  candidato: "c.nome",
  empresa: "e.razao_social",
  status: "cv.status",
  id: "cv.id_contratacao",
};

export class ContratacaoRepository {
  findById(db: Db, id: number): Promise<ContratacaoRow | null> {
    return one<ContratacaoRow>(db, `${SELECT} WHERE cv.id_contratacao = $1`, [id]);
  }

  async lockById(db: Db, id: number): Promise<ContratacaoRow | null> {
    const locked = await one<{ id_contratacao: number }>(db, `
      SELECT id_contratacao FROM dna_work.conratacaovaga WHERE id_contratacao = $1 FOR UPDATE
    `, [id]);
    if (!locked) return null;
    return this.findById(db, id);
  }

  countActiveByVaga(db: Db, idVaga: string, statusAtivo: number): Promise<{ total: number }> {
    return one<{ total: number }>(db, `
      SELECT count(*)::int AS total
      FROM dna_work.conratacaovaga
      WHERE id_vaga = $1 AND status = $2
    `, [idVaga, statusAtivo]).then((row) => row ?? { total: 0 });
  }

  findActiveDuplicate(db: Db, idVaga: string, idCandidato: string, statusAtivo: number) {
    return one<{ id_contratacao: number }>(db, `
      SELECT id_contratacao
      FROM dna_work.conratacaovaga
      WHERE id_vaga = $1 AND id_candidato = $2 AND status = $3
      LIMIT 1
    `, [idVaga, idCandidato, statusAtivo]);
  }

  findOtherActive(db: Db, idCandidato: string, statusAtivo: number) {
    return one<{ id_contratacao: number; id_empresa: string | null }>(db, `
      SELECT id_contratacao, id_empresa
      FROM dna_work.conratacaovaga
      WHERE id_candidato = $1 AND status = $2
      LIMIT 1
    `, [idCandidato, statusAtivo]);
  }

  async insert(db: Db, values: {
    idVaga: string;
    idCandidato: string;
    idEmpresa: string;
    dataContratacao: string;
    dataInicio: string;
    dataFim: string | null;
    status: number;
    contador: number | null;
    comparador: string | null;
  }): Promise<number> {
    // Outras origens (sync do legado) gravam contratações com id explícito e a sequence fica para trás,
    // gerando "duplicate key conratacaovaga_pkey". Antes de usar a sequence, alinha com o maior id gravado.
    // O lock (preso à transação da contratação) serializa só este trecho; nextval continua atômico.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('dna_work.conratacaovaga.id_contratacao'))");
    await db.query(`
      SELECT setval(
        'dna_work.conratacaovaga_id_contratacao_seq',
        GREATEST(
          (SELECT COALESCE(MAX(id_contratacao), 0) FROM dna_work.conratacaovaga),
          (SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM dna_work.conratacaovaga_id_contratacao_seq),
          1
        ),
        true
      )
    `);
    const row = await one<{ id_contratacao: number }>(db, `
      INSERT INTO dna_work.conratacaovaga (
        id_contratacao, id_vaga, id_candidato, id_empresa, data_contratacao, status,
        contador, comparador, datainicio, datafim
      ) VALUES (
        nextval('dna_work.conratacaovaga_id_contratacao_seq'),
        $1,$2,$3,$4,$5,$6,$7,$8,$9
      )
      RETURNING id_contratacao
    `, [
      values.idVaga, values.idCandidato, values.idEmpresa, values.dataContratacao,
      values.status, values.contador, values.comparador, values.dataInicio, values.dataFim,
    ]);
    return row!.id_contratacao;
  }

  async garantirRescisao(db: Db): Promise<void> {
    await db.query(`
      CREATE TABLE IF NOT EXISTS dna_work.rescisao_documento (
        id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        id_contratacao integer NOT NULL UNIQUE,
        nome character varying(200) NOT NULL,
        motivo character varying(200) NOT NULL,
        motivo_interno text,
        avaliacao character varying(40),
        resumo text,
        data_demissao character varying(20) NOT NULL,
        cargo character varying(200),
        empresa character varying(200),
        criado_em timestamp without time zone NOT NULL DEFAULT now()
      )
    `);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS texto text`);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS assinatura character varying(80) DEFAULT 'Não assina digitalmente'`);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS zapsign_token character varying(120)`);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS sign_url text`);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS signatarios text`);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS preview_url text`);
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS enviado_em timestamp without time zone`);
    // Quem assina, quando a equipe troca o nome ou e-mail só nesta rescisão (JSON [{papel, nome, email}]).
    await db.query(`ALTER TABLE dna_work.rescisao_documento ADD COLUMN IF NOT EXISTS assinantes text`);
  }

  async salvarRescisao(db: Db, values: {
    idContratacao: number;
    nome: string;
    motivo: string;
    motivoInterno: string | null;
    avaliacao: string | null;
    resumo: string | null;
    dataDemissao: string;
    cargo: string | null;
    empresa: string | null;
    texto: string | null;
  }): Promise<void> {
    await this.garantirRescisao(db);
    await db.query(`
      INSERT INTO dna_work.rescisao_documento (
        id_contratacao, nome, motivo, motivo_interno, avaliacao, resumo, data_demissao, cargo, empresa, texto
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (id_contratacao) DO UPDATE SET
        nome = EXCLUDED.nome,
        motivo = EXCLUDED.motivo,
        motivo_interno = EXCLUDED.motivo_interno,
        avaliacao = EXCLUDED.avaliacao,
        resumo = EXCLUDED.resumo,
        data_demissao = EXCLUDED.data_demissao,
        cargo = EXCLUDED.cargo,
        empresa = EXCLUDED.empresa,
        texto = EXCLUDED.texto,
        criado_em = now()
    `, [
      values.idContratacao, values.nome, values.motivo, values.motivoInterno, values.avaliacao,
      values.resumo, values.dataDemissao, values.cargo, values.empresa, values.texto,
    ]);
  }

  async listarRescisoes(db: Db, idContratacao: number) {
    await this.garantirRescisao(db);
    return many<{
      id: number;
      nome: string;
      motivo: string;
      motivo_interno: string | null;
      avaliacao: string | null;
      resumo: string | null;
      data_demissao: string;
      cargo: string | null;
      empresa: string | null;
      texto: string | null;
      assinatura: string | null;
      sign_url: string | null;
      zapsign_token: string | null;
      signatarios: string | null;
      preview_url: string | null;
      enviado_em: string | null;
      assinantes: string | null;
    }>(db, `
      SELECT id, nome, motivo, motivo_interno, avaliacao, resumo, data_demissao, cargo, empresa, texto,
             assinatura, sign_url, zapsign_token, signatarios, preview_url, enviado_em, assinantes
      FROM dna_work.rescisao_documento
      WHERE id_contratacao = $1
      ORDER BY id
    `, [idContratacao]);
  }

  /** Rescisão editada: o documento mudou, então a assinatura volta do zero (o envio antigo deixa de valer aqui). */
  async zerarAssinaturaRescisao(db: Db, idContratacao: number): Promise<void> {
    await db.query(`
      UPDATE dna_work.rescisao_documento
      SET assinatura = 'Não assina digitalmente', zapsign_token = NULL, sign_url = NULL, signatarios = NULL,
          preview_url = NULL, enviado_em = NULL
      WHERE id_contratacao = $1
    `, [idContratacao]);
  }

  /** Grava quem assina esta rescisão (troca feita na tela; não muda empresa, escola nem candidato). */
  async salvarAssinantesRescisao(db: Db, idContratacao: number, assinantes: string): Promise<void> {
    await db.query(`UPDATE dna_work.rescisao_documento SET assinantes = $2 WHERE id_contratacao = $1`, [idContratacao, assinantes]);
  }

  /** Nova data de demissão; o fim previsto só acompanha quando tinha sido preenchido com a data antiga. */
  async corrigirDataDemissao(db: Db, id: number, antiga: string | null, nova: string): Promise<void> {
    await db.query(`
      UPDATE dna_work.conratacaovaga
      SET data_demicao = $2::varchar,
          datafim = CASE WHEN $3::varchar IS NOT NULL AND btrim(coalesce(datafim, '')) = $3::varchar THEN $2::varchar ELSE datafim END
      WHERE id_contratacao = $1
    `, [id, nova, antiga]);
  }

  async gravarAssinatura(db: Db, idContratacao: number, values: {
    assinatura: string;
    token: string;
    url: string | null;
    signatarios: string;
    preview: string | null;
  }): Promise<void> {
    await this.garantirRescisao(db);
    await db.query(`
      UPDATE dna_work.rescisao_documento
      SET assinatura = $2, zapsign_token = $3, sign_url = $4, signatarios = $5, preview_url = $6,
          enviado_em = coalesce(enviado_em, now())
      WHERE id_contratacao = $1
    `, [idContratacao, values.assinatura, values.token, values.url, values.signatarios, values.preview]);
  }

  async marcarAssinaturaPorToken(db: Db, token: string, assinatura: string): Promise<boolean> {
    const existe = await one<{ ok: string | null }>(db, `SELECT to_regclass('dna_work.rescisao_documento')::text AS ok`);
    if (!existe?.ok) return false;
    const result = await db.query(`
      UPDATE dna_work.rescisao_documento SET assinatura = $2 WHERE zapsign_token = $1
    `, [token, assinatura]);
    return (result.rowCount ?? 0) > 0;
  }

  async listarContratosGerados(db: Db, idCandidato: string | null, idVaga: string | null) {
    if (!idCandidato) return [];
    const existe = await one<{ ok: string | null }>(db, `SELECT to_regclass('dna_work.contratos_gerados')::text AS ok`);
    if (!existe?.ok) return [];
    return many<{
      id: number;
      nome: string;
      vaga: string | null;
      empresa: string | null;
      data: string | null;
      devolvido_por: string | null;
      assinatura: string;
      status: string;
      motivo: string;
      motivo_interno: null;
      avaliacao: null;
      resumo: null;
      texto: string | null;
    }>(db, `
      SELECT cg.id_contratogerado AS id,
             coalesce(cg.nome_contrato, 'Documento') AS nome,
             v.cargo AS vaga,
             e.nome_fantasia AS empresa,
             cg.data,
             coalesce(u.u_nome, '') AS devolvido_por,
             CASE WHEN ad.id_contratogerado IS NULL THEN 'Não assina digitalmente' ELSE 'Digital' END AS assinatura,
             CASE cg.status::text
               WHEN '1' THEN 'Contratado'
               WHEN '0' THEN 'Demitido'
               WHEN '3' THEN 'Errado'
               WHEN '4' THEN 'Cancelado'
               ELSE coalesce(cg.status::text, '—')
             END AS status,
             '' AS motivo,
             NULL::text AS motivo_interno,
             NULL::text AS avaliacao,
             NULL::text AS resumo,
             tc.texto
      FROM dna_work.contratos_gerados cg
      LEFT JOIN dna_work.vaga v ON v.id_vaga::text = cg.vaga::text
      LEFT JOIN dna_work.empresa e ON e.id_empresa::text = cg.id_empresa::text
      LEFT JOIN dna_work.usuario u ON u.u_id::text = cg.id_usuario::text
      LEFT JOIN dna_work.assinatura_digital ad ON ad.id_contratogerado::text = cg.id_contratogerado::text
      LEFT JOIN dna_work.texto_contrato tc ON tc.id_contratogerado::text = cg.id_contratogerado::text
      WHERE cg.id_candidato::text = $1
        AND ($2::text = '' OR cg.vaga::text = $2)
      ORDER BY cg.id_contratogerado DESC
    `, [idCandidato, idVaga ?? ""]);
  }

  /** Contratos do sistema antigo do candidato nesta vaga, com o tipo e a regra de devolução (filtrados em `lib/contrato-faltante.ts`). */
  async listarContratosParaDevolucao(db: Db, idCandidato: string | null, idVaga: string | null) {
    if (!idCandidato) return [];
    const existe = await one<{ cg: string | null; cd: string | null }>(db, `
      SELECT to_regclass('dna_work.contratos_gerados')::text AS cg, to_regclass('dna_work.contratos_diversos')::text AS cd
    `);
    if (!existe?.cg || !existe.cd) return [];
    return many<{
      id: number;
      nome: string | null;
      data: string | null;
      status: string | null;
      devolvido: string | null;
      tipo: string | null;
      devolucao: string | null;
      texto: string | null;
    }>(db, `
      SELECT cg.id_contratogerado AS id,
             coalesce(cg.nome_contrato, cd.nome) AS nome,
             cg.data,
             cg.status::text AS status,
             cg.devolvido::text AS devolvido,
             cd.tipo,
             cd.devolucao::text AS devolucao,
             tc.texto
      FROM dna_work.contratos_gerados cg
      JOIN dna_work.contratos_diversos cd ON cd.id_contrato::text = cg.id_contrato::text
      LEFT JOIN dna_work.texto_contrato tc ON tc.id_contratogerado::text = cg.id_contratogerado::text
      WHERE cg.id_candidato::text = $1
        AND ($2::text = '' OR cg.vaga::text = $2)
      ORDER BY cg.id_contratogerado
    `, [idCandidato, idVaga ?? ""]);
  }

  /** TCEs gerados no sistema novo para esta contratação. */
  async listarTermosDaContratacao(db: Db, idContratacao: number) {
    const existe = await one<{ ok: string | null }>(db, `SELECT to_regclass('dna_work.termo_estagio')::text AS ok`);
    if (!existe?.ok) return [];
    return many<{ id: string; nome: string | null; status: string | null; criado_em: string | null }>(db, `
      SELECT id::text AS id, nome, status, criado_em::text AS criado_em
      FROM dna_work.termo_estagio
      WHERE id_contratacao = $1
      ORDER BY criado_em
    `, [idContratacao]);
  }

  /** Grava as datas corrigidas (formato legado AAAA/MM/DD); o início vai também para o colaborador ligado a ela. */
  async corrigirDatas(db: Db, id: number, datas: { inicio: string; fim: string | null; demissao: string | null }): Promise<void> {
    await db.query(`
      UPDATE dna_work.conratacaovaga
      SET datainicio = $2::varchar, datafim = $3::varchar, data_demicao = COALESCE($4::varchar, data_demicao)
      WHERE id_contratacao = $1
    `, [id, datas.inicio, datas.fim, datas.demissao]);
    await db.query("UPDATE dna_work.colaborador SET data_inicio = $2 WHERE id_contratacao = $1", [id, datas.inicio]);
  }

  async encerrar(db: Db, id: number, status: number, dataDemissao: string): Promise<void> {
    await db.query(`
      UPDATE dna_work.conratacaovaga
      SET status = $2,
          data_demicao = $3::varchar,
          datafim = COALESCE(NULLIF(btrim(datafim), ''), $3::varchar)
      WHERE id_contratacao = $1
    `, [id, status, dataDemissao]);
  }

  /** Move a contratação para outra vaga: vaga, empresa e comparador da contratação e os dados do colaborador ligado a ela. */
  async trocarVaga(db: Db, id: number, vaga: {
    idVaga: string; idEmpresa: string; comparador: string | null;
    cargo: string | null; tipoVaga: number | null; salario: string | null; cargaHoraria: string | null;
  }): Promise<void> {
    await db.query(`
      UPDATE dna_work.conratacaovaga
      SET id_vaga = $2, id_empresa = $3, comparador = $4
      WHERE id_contratacao = $1
    `, [id, vaga.idVaga, vaga.idEmpresa, vaga.comparador]);
    await db.query(`
      UPDATE dna_work.colaborador
      SET id_empresa = $2, cargo = $3, tipo_vaga = $4, salario = $5, carga_horaria = $6
      WHERE id_contratacao = $1
    `, [id, vaga.idEmpresa, vaga.cargo, vaga.tipoVaga, vaga.salario, vaga.cargaHoraria]);
  }

  async insertColaborador(db: Db, values: {
    idColaborador: string;
    idCandidato: string;
    idEmpresa: string;
    dataInicio: string;
    cargo: string | null;
    tipoVaga: number | null;
    salario: string | null;
    cargaHoraria: string | null;
    dataCadastro: string;
    status: number;
    idContratacao: number;
  }): Promise<void> {
    await db.query(`
      INSERT INTO dna_work.colaborador (
        id_colaborador, id_candidato, id_empresa, data_inicio, cargo, tipo_vaga, salario,
        carga_horaria, data_cadastro, status_colaborador, id_contratacao
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    `, [
      values.idColaborador, values.idCandidato, values.idEmpresa, values.dataInicio,
      values.cargo, values.tipoVaga, values.salario, values.cargaHoraria, values.dataCadastro,
      values.status, values.idContratacao,
    ]);
  }

  async encerrarColaborador(db: Db, idContratacao: number, status: number): Promise<void> {
    await db.query(`
      UPDATE dna_work.colaborador
      SET status_colaborador = $2
      WHERE id_contratacao = $1
    `, [idContratacao, status]);
  }

  async atualizarFlagCandidato(db: Db, idCandidato: string, idEmpresa: string | null, ativo: boolean, hoje: string): Promise<void> {
    if (ativo && idEmpresa) {
      await db.query(`
        UPDATE dna_work.candidato
        SET colaborador = 1, id_empresa = $2, ultimaalteracao = $3
        WHERE id_candidato = $1
      `, [idCandidato, idEmpresa, hoje]);
      return;
    }
    await db.query(`
      UPDATE dna_work.candidato
      SET colaborador = 0, ultimaalteracao = $2
      WHERE id_candidato = $1
    `, [idCandidato, hoje]);
  }

  async list(db: Db, query: ContratacaoListQuery): Promise<{ rows: ContratacaoRow[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replaceAll("$#", `$${params.length}`));
    };
    if (query.q) {
      // Pesquisa inteligente: cada palavra em candidato, empresa (razão ou fantasia) ou cargo, sem acento;
      // número acha pedaço do CPF.
      add(condicaoPorPalavras(["c.nome", "e.razao_social", "e.nome_fantasia", "v.cargo"], "$#", ["c.cpf"]), palavrasDaBusca(query.q));
    }
    if (query.id_empresa) add("cv.id_empresa = $#", query.id_empresa);
    if (query.id_vaga) add("cv.id_vaga = $#", query.id_vaga);
    if (query.id_candidato) add("cv.id_candidato = $#", query.id_candidato);
    // rescisao=1: o status pedido OU uma rescisão já gerada (quem foi demitido some dos ativos, mas a rescisão continua aqui).
    if (query.status !== undefined) add(query.rescisao ? "(cv.status = $# OR rd.id_contratacao IS NOT NULL)" : "cv.status = $#", query.status);
    else if (query.rescisao) where.push("rd.id_contratacao IS NOT NULL");
    if (query.regime) {
      params.push(`%${query.regime}%`);
      where.push(`${REGIME_SQL} LIKE $${params.length}`);
    }
    const periodo = `replace(coalesce(nullif(btrim(cv.datainicio), ''), nullif(btrim(cv.data_contratacao), '')), '-', '/')`;
    if (query.inicio_de) add(`${periodo} >= $#`, isoToLegacy(query.inicio_de));
    if (query.inicio_ate) add(`${periodo} <= $#`, isoToLegacy(query.inicio_ate));
    // Data da rescisão: a gravada na rescisão (aba Rescisão), senão a de encerramento do vínculo. Ativo não tem e fica de fora.
    const demissao = query.rescisao
      ? `left(replace(coalesce(nullif(btrim(rd.data_demissao), ''), nullif(btrim(cv.data_demicao), '')), '-', '/'), 10)`
      : `left(replace(nullif(btrim(cv.data_demicao), ''), '-', '/'), 10)`;
    if (query.rescisao_de) add(`${demissao} >= $#`, isoToLegacy(query.rescisao_de));
    if (query.rescisao_ate) add(`${demissao} <= $#`, isoToLegacy(query.rescisao_ate));
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const joinRescisao = query.rescisao ? "LEFT JOIN dna_work.rescisao_documento rd ON rd.id_contratacao = cv.id_contratacao" : "";
    const camposRescisao = query.rescisao ? ", rd.assinatura AS rescisao_assinatura, rd.data_demissao AS rescisao_data" : "";
    const order = query.sort
      ? sortClause(query.sort, query.order, SORTS, "cv.id_contratacao")
      : "cv.id_contratacao DESC";
    const totalRow = await one<{ total: number }>(db, `
      SELECT count(*)::int AS total
      FROM dna_work.conratacaovaga cv
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      LEFT JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      LEFT JOIN dna_work.modalidade_vaga m ON m.id = v.tipo_vaga
      ${joinRescisao}
      ${clause}
    `, params);
    const rows = await many<ContratacaoRow>(db, `
      ${SELECT.replace("\n  FROM dna_work.conratacaovaga cv", `${camposRescisao}\n  FROM dna_work.conratacaovaga cv`)}
      ${joinRescisao}
      ${clause}
      ORDER BY ${order}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, [...params, query.pageSize, (query.page - 1) * query.pageSize]);
    return { rows, total: totalRow?.total ?? 0 };
  }

  async recent(db: Db, limit: number): Promise<ContratacaoRow[]> {
    return many<ContratacaoRow>(db, `${SELECT} ORDER BY
      CASE WHEN cv.data_contratacao ~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}' THEN to_date(left(cv.data_contratacao, 10), 'YYYY/MM/DD') END DESC NULLS LAST,
      CASE WHEN cv.datainicio ~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}' THEN to_date(left(cv.datainicio, 10), 'YYYY/MM/DD') END DESC NULLS LAST,
      cv.id_contratacao DESC
      LIMIT $1`, [limit]);
  }
}
