import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { AppConfig } from "../config.js";
import { AsaasClient } from "../lib/asaas.js";
import { enviarModelo, textoHtml } from "../lib/email-modelo.js";
import { AppError } from "../lib/errors.js";
import { idServicoMunicipal, notasSugeridas, type NotaSugerida } from "../lib/nota-fiscal.js";
import { classifyRegime, onlyDigits, primeiroEmail } from "../lib/normalize.js";

type EmpresaAsaas = {
  id_empresa: string;
  razao_social: string | null;
  nome_fantasia: string | null;
  cnpj: string | null;
  email: string | null;
  email_financeiro: string | null;
  telefone: string | null;
  celular: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  id_asaas: string | null;
};

export type Cobranca = {
  id: string;
  id_empresa: string;
  /** Grupo do interno (public.grupo); nulo se a empresa não está lá. */
  grupo_id?: string | null;
  grupo_nome?: string | null;
  empresa_razao: string | null;
  empresa_fantasia: string | null;
  empresa_cnpj: string | null;
  descricao: string;
  valor: number;
  valor_liquido: number | null;
  vencimento: string;
  forma: string;
  status: string;
  situacao: string;
  url_pagamento: string | null;
  data_pagamento: string | null;
  envio: string | null;
  notas: Array<{ id: string; tipo: string; valor: number; status: string; pdf_url: string | null }>;
};

/** Linha do relatório de faturamento guardada junto com a cobrança (foto do momento em que o boleto foi gerado). */
export type ItemCobranca = {
  nome: string | null;
  cargo: string | null;
  modalidade: string | null;
  inicio?: string | null;
  situacao: string;
  valor: number;
  unidade?: string | null;
  /** Valor antes de um ajuste (contestação aceita). */
  valor_original?: number | null;
};

function situacaoDe(status: string) {
  const value = status.toUpperCase();
  if (value === "RECEIVED" || value === "CONFIRMED" || value === "RECEIVED_IN_CASH") return "paga";
  if (value === "DELETED" || value === "REFUNDED") return "cancelada";
  return "aberta";
}

/** Notas que a cobrança deve ter (o relatório do mês divide estágio e CLT). "padrao" = sem relatório para dividir. */
type SugestaoDeNotas = (idEmpresa: string, descricao: string, valor: number) => Promise<{ notas: NotaSugerida[]; origem: string }>;

export class AsaasService {
  constructor(private readonly db: Pool, private readonly config: AppConfig) {}

  private sugestaoDeNotas: SugestaoDeNotas | null = null;

  /** Ligado pelas rotas (a sugestão usa o relatório do faturamento, que fica no LegadoService). */
  usarSugestaoDeNotas(sugerir: SugestaoDeNotas) {
    this.sugestaoDeNotas = sugerir;
  }

  /**
   * Nota fiscal automática: toda cobrança nova emite as notas sugeridas (estágio = administração de estagiários, CLT =
   * recrutamento e seleção). Sem relatório para dividir ("padrao"), fica sem nota e a tela mostra para emitir à mão.
   * Falha aqui não desfaz a cobrança: a cobrança aparece como "sem nota" e dá para tentar de novo.
   */
  async notaAutomatica(id: string) {
    if (!this.sugestaoDeNotas) return { emitidas: 0, motivo: "Sugestão de notas indisponível." };
    const cobranca = (await this.db.query<{ id_empresa: string; descricao: string; valor: string; situacao: string; itens: ItemCobranca[] | null }>(
      "SELECT id_empresa::text AS id_empresa, descricao, valor::text AS valor, situacao, itens FROM dna_work.cobranca_asaas WHERE id = $1",
      [id],
    )).rows[0];
    if (!cobranca) throw new AppError(404, "NAO_ENCONTRADO", "Cobrança não encontrada.");
    if (cobranca.situacao === "cancelada") return { emitidas: 0, motivo: "Cobrança cancelada." };
    if ((this.config.NOTA_AUTOMATICA_IGNORAR ?? []).includes(cobranca.id_empresa)) return { emitidas: 0, motivo: "Empresa de teste: sem nota automática." };
    const validas = await this.db.query("SELECT 1 FROM dna_work.nota_asaas WHERE id_cobranca = $1 AND status NOT IN ('ERROR', 'CANCELED', 'CANCELLED')", [id]);
    if (validas.rowCount) return { emitidas: 0, motivo: "A cobrança já tem nota." };
    // Com o relatório guardado na cobrança (que soma o valor do boleto, inclusive depois de um ajuste), a divisão
    // estágio/CLT sai dele; sem relatório guardado, do relatório do faturamento do mês.
    const sugestao = cobranca.itens?.length
      ? notasSugeridas(Number(cobranca.valor), cobranca.itens.reduce((partes, item) => {
        const regime = classifyRegime(item.modalidade);
        if (regime === "clt") partes.clt += Number(item.valor);
        else if (regime === "estagio") partes.estagio += Number(item.valor);
        return partes;
      }, { estagio: 0, clt: 0 }))
      : await this.sugestaoDeNotas(cobranca.id_empresa, cobranca.descricao, Number(cobranca.valor));
    if (sugestao.origem === "padrao" || !sugestao.notas.length) return { emitidas: 0, motivo: "Sem relatório para dividir estágio e CLT: emita a nota à mão." };
    let emitidas = 0;
    for (const nota of sugestao.notas) {
      await this.emitirNota(id, { tipo: nota.tipo, valor: nota.valor, codigoServico: nota.codigo, iss: nota.iss, descricao: nota.descricao }, { esperarPdf: false });
      emitidas += 1;
    }
    return { emitidas, motivo: null };
  }

  private client() {
    return new AsaasClient(this.config.ASAAS_API_URL, this.config.ASAAS_API_KEY);
  }

  async listar(filtro: { situacao?: string; de?: string; ate?: string; idEmpresa?: string }) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (filtro.situacao) where.push(`c.situacao = $${params.push(filtro.situacao)}`);
    if (filtro.de) where.push(`c.vencimento >= $${params.push(filtro.de)}`);
    if (filtro.ate) where.push(`c.vencimento <= $${params.push(filtro.ate)}`);
    if (filtro.idEmpresa) where.push(`c.id_empresa = $${params.push(filtro.idEmpresa)}`);
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const cobrancas = await this.db.query<Omit<Cobranca, "notas"> & { valor: string; valor_liquido: string | null }>(`
      SELECT c.id, c.id_empresa, e.razao_social AS empresa_razao, e.nome_fantasia AS empresa_fantasia, e.cnpj AS empresa_cnpj,
             -- Grupo do interno (public.grupo), para o filtro e o relatório do grupo em Contas a receber.
             g.id::text AS grupo_id, g.nome AS grupo_nome,
             c.descricao, c.valor::float8 AS valor, c.valor_liquido::float8 AS valor_liquido, c.vencimento::text AS vencimento,
             c.forma, c.status, c.situacao, c.url_pagamento, c.data_pagamento::text AS data_pagamento,
             (SELECT fc.situacao FROM dna_work.fatura_contestacao fc WHERE fc.id_cobranca = c.id ORDER BY fc.criado_em DESC LIMIT 1) AS contestacao,
             (
               SELECT ce.data::text
               FROM dna_work.cobranca_email ce
               WHERE ce.id_empresa::text = c.id_empresa::text
                 AND c.descricao ~ '^Faturamento [0-9]+/[0-9]{4}([^0-9]|$)'
                 AND ltrim(substring(c.descricao from '^Faturamento ([0-9]+)/'), '0') = ltrim(ce.mes::text, '0')
                 AND substring(c.descricao from '^Faturamento [0-9]+/([0-9]{4})') = ce.ano::text
                 -- O e-mail só com o relatório (antes do boleto) não conta: o boleto ainda não foi enviado.
                 AND coalesce(ce.texto, '') NOT LIKE 'Relatório (sem boleto)%'
               ORDER BY ce.id DESC
               LIMIT 1
             ) AS envio
      FROM dna_work.cobranca_asaas c
      LEFT JOIN dna_work.empresa e ON e.id_empresa = c.id_empresa
      LEFT JOIN public.empresa pe ON pe.id::text = c.id_empresa::text
      LEFT JOIN public.grupo g ON g.id = pe.grupo_id
      ${clause}
      ORDER BY c.vencimento DESC
      LIMIT 200
    `, params);
    const ids = cobrancas.rows.map((row) => row.id);
    const notas = ids.length
      ? await this.db.query<{ id: string; id_cobranca: string; tipo: string; valor: number; status: string; pdf_url: string | null }>(`
          SELECT id, id_cobranca, tipo, valor::float8 AS valor, status, pdf_url
          FROM dna_work.nota_asaas WHERE id_cobranca = ANY($1::uuid[])
        `, [ids])
      : { rows: [] };
    return cobrancas.rows.map((row) => ({
      ...row,
      valor: Number(row.valor),
      valor_liquido: row.valor_liquido == null ? null : Number(row.valor_liquido),
      notas: notas.rows.filter((nota) => nota.id_cobranca === row.id).map(({ id_cobranca: _id, ...nota }) => nota),
    }));
  }

  async aReceber() {
    const asaas = this.client();
    const [pendente, vencido] = await Promise.all([
      asaas.estatisticas({ status: "PENDING" }),
      asaas.estatisticas({ status: "OVERDUE" }),
    ]);
    return {
      valor: Number(pendente.value ?? 0) + Number(vencido.value ?? 0),
      quantidade: Number(pendente.quantity ?? 0) + Number(vencido.quantity ?? 0),
    };
  }

  /** Faturas do mês em aberto, de empresa ativa, que ainda não têm boleto no Asaas (a mesma lista da prévia e da geração). */
  private async faturasSemBoleto(mes: string, ano: string) {
    return (await this.db.query<{
      id_fatura: number; id_empresa: string; valor: string; vencimento: string | null; nome: string | null;
    }>(`
      SELECT f.id_fatura, f.id_empresa::text AS id_empresa, f.valor_final AS valor,
             f.vencimento_fatura AS vencimento, coalesce(e.nome_fantasia, e.razao_social) AS nome
      FROM dna_work.fatura f
      JOIN dna_work.empresa e ON e.id_empresa = f.id_empresa
      WHERE ltrim(f.mes::text, '0') = ltrim($1, '0')
        AND f.ano::text = $2
        AND f.status_fatura IS DISTINCT FROM 1
        AND coalesce(f.tipo_fatura, '') <> 'Subfatura'
        AND e.status::text = '1'
        AND nullif(btrim(f.id_asaas::text), '') IS NULL
        AND replace(coalesce(f.valor_final, ''), ',', '.') ~ '^[0-9]+(\\.[0-9]+)?$'
        AND replace(f.valor_final, ',', '.')::numeric > 0
      ORDER BY e.razao_social
    `, [mes, ano])).rows;
  }

  /**
   * Prévia do "Gerar boletos do mês": para cada fatura que viraria boleto, o valor, o vencimento e o relatório por
   * candidato (com as edições salvas). Só gera o boleto de quem foi conferido e cujo relatório fecha com o valor.
   */
  async previaBoletos(mes: string, ano: string, relatorioDe: (idEmpresa: string) => Promise<{ itens: ItemCobranca[]; total: number } | null>) {
    const linhas = await this.faturasSemBoleto(mes, ano);
    const previa = [];
    for (const linha of linhas) {
      const vencimento = (linha.vencimento ?? "").slice(0, 10).replaceAll("/", "-");
      const valor = Number(String(linha.valor).replace(",", "."));
      const relatorio = await relatorioDe(linha.id_empresa).catch(() => null);
      const totalRelatorio = relatorio ? Math.round(relatorio.total * 100) / 100 : null;
      const fecha = totalRelatorio !== null && Math.abs(totalRelatorio - valor) <= 0.01;
      previa.push({
        idEmpresa: linha.id_empresa,
        empresa: linha.nome,
        valor,
        vencimento: /^\d{4}-\d{2}-\d{2}$/.test(vencimento) ? vencimento : null,
        totalRelatorio,
        fecha,
        itens: relatorio?.itens ?? [],
      });
    }
    return previa;
  }

  /**
   * `relatorioDe` devolve o relatório da empresa no mês (com as edições salvas); vira a foto da cobrança quando o total
   * fecha com o boleto. Com `empresas`, só gera o boleto delas (as conferidas na prévia).
   */
  async boletosDoMes(mes: string, ano: string, relatorioDe?: (idEmpresa: string) => Promise<{ itens: ItemCobranca[]; total: number } | null>, empresas?: string[], avisar?: boolean) {
    const escolhidas = empresas ? new Set(empresas) : null;
    const linhas = { rows: (await this.faturasSemBoleto(mes, ano)).filter((linha) => !escolhidas || escolhidas.has(linha.id_empresa)) };
    const gerados: Array<{ empresa: string | null; valor: number; vencimento: string }> = [];
    const falhas: Array<{ empresa: string | null; motivo: string }> = [];
    for (const linha of linhas.rows) {
      const vencimento = (linha.vencimento ?? "").slice(0, 10).replaceAll("/", "-");
      const valor = Number(String(linha.valor).replace(",", "."));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) {
        falhas.push({ empresa: linha.nome, motivo: "Vencimento inválido." });
        continue;
      }
      try {
        const relatorio = relatorioDe ? await relatorioDe(linha.id_empresa).catch(() => null) : null;
        const fecha = relatorio && Math.abs(Math.round(relatorio.total * 100) / 100 - valor) <= 0.01;
        const cobranca = await this.criar({
          idEmpresa: linha.id_empresa,
          valor,
          vencimento,
          descricao: `Faturamento ${mes}/${ano}`,
          forma: "BOLETO",
          ...(avisar === false ? { avisar: false } : {}),
          ...(relatorio && fecha ? { itens: relatorio.itens } : {}),
        });
        const pagamento = await this.db.query<{ asaas_payment_id: string }>(
          "SELECT asaas_payment_id FROM dna_work.cobranca_asaas WHERE id = $1",
          [cobranca.id],
        );
        const asaasId = pagamento.rows[0]?.asaas_payment_id;
        if (asaasId) await this.db.query("UPDATE dna_work.fatura SET id_asaas = $2 WHERE id_fatura = $1", [linha.id_fatura, asaasId]);
        gerados.push({ empresa: linha.nome, valor, vencimento });
      } catch (error) {
        falhas.push({ empresa: linha.nome, motivo: error instanceof AppError ? error.message : "O Asaas não gerou o boleto." });
      }
    }
    return { gerados: gerados.length, falhas, itens: gerados };
  }

  async criar(input: { idEmpresa: string; valor: number; vencimento: string; descricao: string; forma: string; avisar?: boolean; itens?: ItemCobranca[] }) {
    // A foto do relatório só vale se somar o valor cobrado; senão o portal mostraria uma composição que não fecha com o boleto.
    const itens = input.itens?.length ? input.itens : null;
    if (itens) {
      const soma = Math.round(itens.reduce((total, item) => total + item.valor, 0) * 100) / 100;
      if (Math.abs(soma - input.valor) > 0.01) {
        throw new AppError(422, "RELATORIO_NAO_FECHA", `A soma das linhas do relatório (R$ ${soma.toFixed(2)}) não bate com o valor da cobrança (R$ ${input.valor.toFixed(2)}).`);
      }
    }
    const empresa = await this.empresa(input.idEmpresa);
    const asaas = this.client();
    const customerId = await this.garantirCliente(asaas, empresa);
    const id = randomUUID();
    const payment = await asaas.criarCobranca({
      billingType: input.forma,
      customer: customerId,
      value: input.valor,
      dueDate: input.vencimento,
      description: input.descricao,
      externalReference: id,
      daysAfterDueDateToCancellationRegistration: 30,
    });
    await this.db.query(`
      INSERT INTO dna_work.cobranca_asaas
        (id, id_empresa, asaas_payment_id, asaas_customer_id, descricao, valor, valor_liquido, vencimento, forma, status, situacao, url_pagamento, invoice_number, itens)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
    `, [
      id, empresa.id_empresa, payment.id, customerId, input.descricao, input.valor, payment.netValue ?? null,
      input.vencimento, input.forma, payment.status ?? "PENDING", situacaoDe(payment.status ?? "PENDING"),
      payment.invoiceUrl ?? null, payment.invoiceNumber ?? null, itens ? JSON.stringify(itens) : null,
    ]);
    await this.notaAutomatica(id).catch((erro: unknown) => {
      console.warn(`Nota automática da cobrança ${id} não saiu: ${erro instanceof Error ? erro.message : String(erro)}`);
    });
    const cobranca = (await this.listar({ idEmpresa: input.idEmpresa })).find((item) => item.id === id);
    if (!cobranca) throw new AppError(404, "NAO_ENCONTRADO", "Cobrança não encontrada.");
    if (input.avisar === false) return { ...cobranca, emailEnviado: false };
    try {
      await this.enviarFatura(id);
      return { ...cobranca, emailEnviado: true };
    } catch {
      return { ...cobranca, emailEnviado: false };
    }
  }

  async boletoDoFaturamento(input: { idEmpresa: string; valor: number; vencimento: string; descricao: string; itens?: ItemCobranca[] }) {
    const existente = await this.db.query<{ id: string; url_pagamento: string | null; vencimento: string; asaas_payment_id: string | null }>(`
      SELECT id, url_pagamento, vencimento::text AS vencimento, asaas_payment_id
      FROM dna_work.cobranca_asaas
      WHERE id_empresa::text = $1
        AND situacao = 'aberta'
        -- "Faturamento 10/2026", também com texto depois ("… - Brito Confiança", "… consolidado - Loja 01 …").
        AND descricao ~ '^Faturamento [0-9]+/[0-9]{4}([^0-9]|$)'
        AND ltrim(substring(descricao from '^Faturamento ([0-9]+)/'), '0') = ltrim(substring($2 from '^Faturamento ([0-9]+)/'), '0')
        AND substring(descricao from '^Faturamento [0-9]+/([0-9]{4})') = substring($2 from '^Faturamento [0-9]+/([0-9]{4})')
      ORDER BY vencimento DESC
      LIMIT 1
    `, [input.idEmpresa, input.descricao]);
    const atual = existente.rows[0];
    if (atual) {
      let url = atual.url_pagamento;
      if (!url && atual.asaas_payment_id) {
        const payment = await this.client().consultarCobranca(atual.asaas_payment_id);
        url = payment.invoiceUrl ?? null;
        if (url) await this.db.query("UPDATE dna_work.cobranca_asaas SET url_pagamento = $2 WHERE id = $1", [atual.id, url]);
      }
      if (!url) throw new AppError(502, "BOLETO_SEM_LINK", "O boleto deste mês já existe e o Asaas não devolveu o link. Nenhuma cobrança nova foi criada.");
      return { id: atual.id, url, vencimento: atual.vencimento.slice(0, 10) };
    }
    const cobranca = await this.criar({ ...input, forma: "BOLETO", avisar: false });
    return { id: cobranca.id, url: cobranca.url_pagamento, vencimento: input.vencimento };
  }

  async enviarFatura(id: string) {
    const result = await this.db.query<{
      valor: number; vencimento: string; url_pagamento: string | null;
      nome_fantasia: string | null; razao_social: string | null; cnpj: string | null;
      email_financeiro: string | null; email: string | null; nome_financeiro: string | null;
    }>(`
      SELECT c.valor::float8 AS valor, c.vencimento::text AS vencimento, c.url_pagamento,
             e.nome_fantasia, e.razao_social, e.cnpj, e.email_financeiro, e.email, e.nome_financeiro
      FROM dna_work.cobranca_asaas c
      JOIN dna_work.empresa e ON e.id_empresa = c.id_empresa
      WHERE c.id = $1
    `, [id]);
    const fatura = result.rows[0];
    if (!fatura) throw new AppError(404, "NAO_ENCONTRADO", "Cobrança não encontrada.");
    const email = (fatura.email_financeiro || fatura.email || "").trim().toLowerCase();
    if (!email.includes("@")) throw new AppError(422, "EMAIL_AUSENTE", "A empresa não tem e-mail financeiro.");
    const nome = fatura.nome_fantasia || fatura.razao_social || "Empresa";
    return enviarModelo(this.db, this.config, "Geração de cobrança Asaas", {
      email,
      nome: fatura.nome_financeiro || nome,
    }, {
      "@Nome-Fantasia-Empresa": textoHtml(nome),
      "@Valor": fatura.valor.toFixed(2).replace(".", ","),
      "@Vencimento": dataBr(fatura.vencimento),
      "@link-pg": fatura.url_pagamento || "",
    });
  }

  async sincronizar(id: string) {
    const cobranca = await this.cobranca(id);
    const payment = await this.client().consultarCobranca(cobranca.asaas_payment_id);
    await this.aplicarStatus(cobranca.asaas_payment_id, payment.status ?? cobranca.status, payment.paymentDate ?? null, payment.netValue ?? null, payment.invoiceUrl ?? null);
    // A situação da nota muda no Asaas depois da emissão (agendada → enviada à prefeitura → emitida ou com erro).
    const notas = await this.db.query<{ id: string; asaas_invoice_id: string }>(
      "SELECT id, asaas_invoice_id FROM dna_work.nota_asaas WHERE id_cobranca = $1 AND asaas_invoice_id IS NOT NULL",
      [id],
    );
    for (const nota of notas.rows) {
      const atual = await this.client().consultarNota(nota.asaas_invoice_id).catch(() => null);
      if (atual?.status) {
        await this.db.query("UPDATE dna_work.nota_asaas SET status = $2, pdf_url = COALESCE($3, pdf_url) WHERE id = $1", [nota.id, atual.status, atual.pdfUrl || null]);
      }
    }
    return (await this.listar({})).find((item) => item.id === id);
  }

  async receber(id: string, data: string, valor?: number) {
    const cobranca = await this.cobranca(id);
    const payment = await this.client().receberEmDinheiro(cobranca.asaas_payment_id, data, valor ?? Number(cobranca.valor));
    await this.aplicarStatus(cobranca.asaas_payment_id, payment.status ?? "RECEIVED_IN_CASH", payment.paymentDate ?? data, null, null);
    return (await this.listar({})).find((item) => item.id === id);
  }

  /**
   * Muda o valor de uma cobrança em aberto (contestação aceita): atualiza o boleto no Asaas (o link continua o mesmo),
   * grava o relatório novo e refaz a nota fiscal (cancela as válidas e emite de novo com o valor novo).
   * Cobrança vencida ganha vencimento novo (hoje + 3 dias), porque o Asaas não aceita vencimento no passado.
   */
  async ajustarValor(id: string, itens: ItemCobranca[]) {
    const atual = (await this.db.query<{ asaas_payment_id: string; situacao: string; forma: string; vencimento: string; descricao: string; valor: number }>(`
      SELECT asaas_payment_id, situacao, forma, vencimento::text AS vencimento, descricao, valor::float8 AS valor
      FROM dna_work.cobranca_asaas WHERE id = $1
    `, [id])).rows[0];
    if (!atual?.asaas_payment_id) throw new AppError(404, "NAO_ENCONTRADO", "Cobrança não encontrada.");
    if (atual.situacao !== "aberta") throw new AppError(409, "COBRANCA_NAO_ABERTA", "Esta cobrança já foi paga ou cancelada: o boleto não pode mais mudar de valor.");
    const valor = Math.round(itens.reduce((soma, item) => soma + Number(item.valor), 0) * 100) / 100;
    if (valor < 5) throw new AppError(422, "VALOR_MINIMO", "O Asaas não aceita boleto abaixo de R$ 5,00. Se nada deve ser cobrado, cancele a cobrança em Contas a receber.");
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    let vencimento = atual.vencimento.slice(0, 10);
    if (vencimento < hoje) {
      const novo = new Date(`${hoje}T12:00:00Z`);
      novo.setUTCDate(novo.getUTCDate() + 3);
      vencimento = novo.toISOString().slice(0, 10);
    }
    const payment = await this.client().atualizarCobranca(atual.asaas_payment_id, {
      billingType: atual.forma, value: valor, dueDate: vencimento, description: atual.descricao,
    });
    await this.db.query(`
      UPDATE dna_work.cobranca_asaas
      SET valor = $2, itens = $3::jsonb, vencimento = $4, valor_liquido = COALESCE($5, valor_liquido),
          url_pagamento = COALESCE($6, url_pagamento), atualizado_em = now()
      WHERE id = $1
    `, [id, valor, JSON.stringify(itens), vencimento, payment.netValue ?? null, payment.invoiceUrl ?? null]);
    const avisos: string[] = [];
    if (vencimento !== atual.vencimento.slice(0, 10)) avisos.push(`A cobrança estava vencida: o novo vencimento é ${vencimento.split("-").reverse().join("/")}.`);
    // Nota fiscal: a antiga tinha o valor errado. Cancela as válidas e emite de novo com o relatório ajustado.
    const notas = await this.db.query<{ id: string }>("SELECT id FROM dna_work.nota_asaas WHERE id_cobranca = $1 AND status NOT IN ('ERROR', 'CANCELED', 'CANCELLED')", [id]);
    let canceladas = true;
    for (const nota of notas.rows) {
      await this.cancelarNota(nota.id).catch((erro: unknown) => {
        canceladas = false;
        avisos.push(`A nota fiscal antiga não pôde ser cancelada (${erro instanceof Error ? erro.message : "erro no Asaas"}). Cancele e emita a nova em Contas a receber.`);
      });
    }
    // Só refaz a nota se a cobrança tinha nota (ajuste não emite nota onde não havia).
    if (canceladas && notas.rowCount) {
      const nota = await this.notaAutomatica(id).catch((erro: unknown) => ({ emitidas: 0, motivo: erro instanceof Error ? erro.message : "erro no Asaas" }));
      if (!nota.emitidas && notas.rowCount) avisos.push(`A nota fiscal nova não saiu: ${nota.motivo}`);
    }
    return { valor, valorAnterior: Number(atual.valor), vencimento, avisos };
  }

  async excluir(id: string) {
    const cobranca = await this.cobranca(id);
    await this.client().excluirCobranca(cobranca.asaas_payment_id);
    await this.aplicarStatus(cobranca.asaas_payment_id, "DELETED", null, null, null);
    return { id, situacao: "cancelada" };
  }

  async emitirNota(id: string, input: { tipo: string; valor: number; codigoServico: string; iss: number; descricao: string }, opcoes: { esperarPdf?: boolean } = {}) {
    const cobranca = await this.cobranca(id);
    const asaas = this.client();
    const idServico = idServicoMunicipal(input.codigoServico);
    if (!idServico) throw new AppError(422, "SERVICO_INVALIDO", "Código de serviço municipal não reconhecido.");
    const agendada = await asaas.agendarNota({
      customer: cobranca.asaas_customer_id,
      payment: cobranca.asaas_payment_id,
      serviceDescription: input.descricao,
      observations: "",
      value: input.valor,
      effectiveDate: new Date().toISOString().slice(0, 10),
      municipalServiceId: idServico,
      municipalServiceCode: input.codigoServico,
      municipalServiceName: input.descricao,
      taxes: { retainIss: false, cofins: 0, inss: 0, ir: 0, pis: 0, iss: input.iss },
    });
    const emitida = await asaas.emitirNota(agendada.id);
    const consultada = emitida.pdfUrl || opcoes.esperarPdf === false ? emitida : await this.aguardarPdf(agendada.id);
    const notaId = randomUUID();
    await this.db.query(`
      INSERT INTO dna_work.nota_asaas (id, id_cobranca, asaas_invoice_id, tipo, valor, status, pdf_url)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
    `, [notaId, id, agendada.id, input.tipo, input.valor, consultada.status ?? emitida.status ?? agendada.status ?? "SCHEDULED", consultada.pdfUrl || null]);
    return (await this.listar({})).find((item) => item.id === id);
  }

  async baixarNota(idNota: string) {
    const nota = await this.db.query<{ asaas_invoice_id: string; pdf_url: string | null }>(
      "SELECT asaas_invoice_id, pdf_url FROM dna_work.nota_asaas WHERE id = $1",
      [idNota],
    );
    const row = nota.rows[0];
    if (!row?.asaas_invoice_id) throw new AppError(404, "NAO_ENCONTRADO", "Nota fiscal não encontrada.");
    if (row.pdf_url) return { id: idNota, pdf_url: row.pdf_url };
    const atual = await this.aguardarPdf(row.asaas_invoice_id);
    await this.db.query(
      "UPDATE dna_work.nota_asaas SET status = $2, pdf_url = COALESCE($3, pdf_url) WHERE id = $1",
      [idNota, atual.status ?? "SCHEDULED", atual.pdfUrl || null],
    );
    if (!atual.pdfUrl) {
      throw new AppError(409, "NOTA_SEM_PDF", atual.status === "ERROR"
        ? "A prefeitura recusou esta nota. Ela não tem PDF."
        : "A prefeitura ainda está autorizando a nota. Tente baixar de novo em alguns segundos.");
    }
    return { id: idNota, pdf_url: atual.pdfUrl };
  }

  private async aguardarPdf(asaasId: string) {
    let nota = await this.client().consultarNota(asaasId);
    for (let tentativa = 0; tentativa < 4 && !nota.pdfUrl && nota.status !== "ERROR" && nota.status !== "CANCELED"; tentativa += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      nota = await this.client().consultarNota(asaasId);
    }
    return nota;
  }

  async cancelarNota(idNota: string) {
    const nota = await this.db.query<{ asaas_invoice_id: string }>("SELECT asaas_invoice_id FROM dna_work.nota_asaas WHERE id = $1", [idNota]);
    const asaasId = nota.rows[0]?.asaas_invoice_id;
    if (!asaasId) throw new AppError(404, "NAO_ENCONTRADO", "Nota fiscal não encontrada.");
    const resposta = await this.client().cancelarNota(asaasId);
    await this.db.query("UPDATE dna_work.nota_asaas SET status = $2 WHERE id = $1", [idNota, resposta.status ?? "CANCELED"]);
    return { id: idNota, status: resposta.status ?? "CANCELED" };
  }

  async receberWebhook(payload: Record<string, unknown>) {
    const payment = payload.payment as { id?: string; status?: string; deleted?: boolean; paymentDate?: string | null; netValue?: number; invoiceUrl?: string } | undefined;
    if (!payment?.id) return { atualizado: false };
    // Cobrança excluída chega com status "PENDING" e deleted: true; sem isso o aviso reabria a cobrança cancelada.
    const status = payload.event === "PAYMENT_DELETED" || payment.deleted ? "DELETED" : String(payment.status ?? "");
    const atualizado = await this.aplicarStatus(payment.id, status, payment.paymentDate ?? null, payment.netValue ?? null, payment.invoiceUrl ?? null);
    return { atualizado };
  }

  private async aplicarStatus(paymentId: string, status: string, paymentDate: string | null, netValue: number | null, invoiceUrl: string | null) {
    const result = await this.db.query(`
      UPDATE dna_work.cobranca_asaas
      SET status = $2,
          situacao = $3,
          data_pagamento = COALESCE($4::date, data_pagamento),
          valor_liquido = COALESCE($5, valor_liquido),
          url_pagamento = COALESCE($6, url_pagamento),
          atualizado_em = now()
      WHERE asaas_payment_id = $1
    `, [paymentId, status, situacaoDe(status), paymentDate, netValue, invoiceUrl]);
    return (result.rowCount ?? 0) > 0;
  }

  async resumoNota(id: string) {
    const result = await this.db.query<{ id_empresa: string; descricao: string; valor: number }>(`
      SELECT id_empresa::text AS id_empresa, descricao, valor::float8 AS valor
      FROM dna_work.cobranca_asaas WHERE id = $1
    `, [id]);
    const row = result.rows[0];
    if (!row) throw new AppError(404, "NAO_ENCONTRADO", "Cobrança não encontrada.");
    return { ...row, valor: Number(row.valor) };
  }

  private async cobranca(id: string) {
    const result = await this.db.query<{ asaas_payment_id: string; asaas_customer_id: string; valor: number; status: string }>(`
      SELECT asaas_payment_id, asaas_customer_id, valor::float8 AS valor, status
      FROM dna_work.cobranca_asaas WHERE id = $1
    `, [id]);
    const row = result.rows[0];
    if (!row?.asaas_payment_id) throw new AppError(404, "NAO_ENCONTRADO", "Cobrança não encontrada.");
    return row;
  }

  private async empresa(id: string) {
    try {
      const result = await this.db.query<EmpresaAsaas>(`
        SELECT id_empresa, razao_social, nome_fantasia, cnpj, email, email_financeiro, telefone, celular, cep,
               logradouro, numero, complemento, bairro, id_asaas
        FROM dna_work.empresa WHERE id_empresa = $1
      `, [id]);
      const row = result.rows[0];
      if (!row) throw new AppError(404, "NAO_ENCONTRADO", "Empresa não encontrada.");
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === "42703") {
        throw new AppError(503, "MIGRACAO_PENDENTE", "A coluna id_asaas ainda não existe na empresa.");
      }
      throw error;
    }
  }

  private async garantirCliente(asaas: AsaasClient, empresa: EmpresaAsaas) {
    const body = {
      name: empresa.razao_social || empresa.nome_fantasia,
      cpfCnpj: onlyDigits(empresa.cnpj ?? ""),
      email: primeiroEmail(empresa.email_financeiro, empresa.email) || undefined,
      phone: onlyDigits(empresa.telefone ?? ""),
      mobilePhone: onlyDigits(empresa.celular ?? ""),
      postalCode: onlyDigits(empresa.cep ?? ""),
      address: empresa.logradouro ?? undefined,
      addressNumber: empresa.numero ?? undefined,
      complement: empresa.complemento ?? undefined,
      province: empresa.bairro ?? undefined,
    };
    if (empresa.id_asaas) {
      await asaas.atualizarCliente(empresa.id_asaas, body);
      return empresa.id_asaas;
    }
    const criado = await asaas.criarCliente(body);
    await this.db.query("UPDATE dna_work.empresa SET id_asaas = $2 WHERE id_empresa = $1", [empresa.id_empresa, criado.id]);
    return criado.id;
  }
}

function dataBr(iso: string) {
  const [ano, mes, dia] = iso.slice(0, 10).split("-");
  return dia && mes && ano ? `${dia}/${mes}/${ano}` : iso;
}
