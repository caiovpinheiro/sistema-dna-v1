import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AppError } from "../lib/errors.js";
import { onlyDigits, semEntidades } from "../lib/normalize.js";

/** Campos do formulário "Nova instituição de ensino". */
export type NovaInstituicao = {
  tipo_ensino: string;
  tipo_instituicao?: string;
  cnpj_inep?: string;
  ie_im?: string;
  mantenedora?: string;
  razao_social: string;
  nome_fantasia?: string;
  diretor?: string;
  diretor_email?: string;
  diretor_cpf?: string;
  diretor_rg?: string;
  representante_legal?: string;
  representante_cpf?: string;
  representante_cargo?: string;
  representante_email?: string;
  telefone?: string;
  telefone2?: string;
  email?: string;
  cep?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  latitude?: string;
  longitude?: string;
};

/** Convênio informado no cadastro e na edição: "Sim" grava convenio = 1 com o período; "Não" deixa sem convênio. */
export type ConvenioInstituicao = {
  conveniada: "Sim" | "Não";
  convenio_inicio?: string;
  convenio_termino?: string;
};

export type InstituicaoComConvenio = NovaInstituicao & Partial<ConvenioInstituicao>;

/**
 * Para cada campo do formulário, os nomes de coluna possíveis em dna_work.instituicao (cópia do sistema antigo,
 * com nomes legados como "tipo_encino"). Grava na primeira que existir; campo sem coluna volta em "ignorados".
 */
export const COLUNAS_DO_CAMPO: Record<keyof NovaInstituicao, string[]> = {
  tipo_ensino: ["tipo_encino", "tipo_ensino"],
  tipo_instituicao: ["tipo_instituicao", "tipo_intituicao", "tipo"],
  cnpj_inep: ["cnpj", "cnpj_inep", "inep"],
  ie_im: ["ie_im", "ie", "im", "inscricao_estadual"],
  mantenedora: ["mantenedora"],
  razao_social: ["razao_social"],
  nome_fantasia: ["nome_fantasia"],
  diretor: ["diretor", "responsavel"],
  diretor_email: ["diretor_email", "email_diretor"],
  diretor_cpf: ["diretor_cpf", "cpf_diretor"],
  diretor_rg: ["diretor_rg", "rg_diretor"],
  representante_legal: ["representante_legal", "representante"],
  representante_cpf: ["representante_legal_cpf", "representante_cpf", "cpf_representante", "cpf_representante_legal"],
  representante_cargo: ["cargo_representante_legal", "representante_cargo", "cargo_representante"],
  representante_email: ["representante_email", "email_representante", "email_representante_legal"],
  telefone: ["telefone", "telefone1", "fone"],
  telefone2: ["telefone2", "segundo_telefone", "celular"],
  email: ["email"],
  cep: ["cep"],
  logradouro: ["logradouro", "rua", "endereco"],
  numero: ["numero"],
  complemento: ["complemento"],
  bairro: ["bairro"],
  cidade: ["cidade"],
  uf: ["uf", "estado"],
  latitude: ["latitude", "lat"],
  longitude: ["longitude", "lng", "lon"],
};

const CAMPOS_COM_NOME = new Set<keyof NovaInstituicao>(["mantenedora", "razao_social", "nome_fantasia", "diretor", "representante_legal", "logradouro", "bairro", "cidade"]);

type Coluna = { column_name: string; data_type: string; column_default: string | null };

/** Valor de cada campo já limpo; CPF, CNPJ, CEP e telefone só com dígitos, como no restante do cadastro antigo. */
export function valorDoCampo(campo: keyof NovaInstituicao, valor: string | undefined): string {
  const texto = String(valor ?? "").trim();
  if (!texto) return "";
  if (campo === "cep" || campo === "diretor_cpf" || campo === "representante_cpf" || campo === "telefone" || campo === "telefone2") return onlyDigits(texto);
  if (campo === "uf") return texto.toUpperCase().slice(0, 2);
  if (CAMPOS_COM_NOME.has(campo)) return semEntidades(texto);
  return texto;
}

/** Para cada campo, a coluna que existe neste banco (a primeira da lista que ainda não foi usada por outro campo). */
export function mapaDeColunas(colunas: Set<string>) {
  const mapa = new Map<keyof NovaInstituicao, string>();
  const usadas = new Set<string>();
  for (const campo of Object.keys(COLUNAS_DO_CAMPO) as Array<keyof NovaInstituicao>) {
    const coluna = COLUNAS_DO_CAMPO[campo].find((nome) => colunas.has(nome) && !usadas.has(nome));
    if (coluna) {
      mapa.set(campo, coluna);
      usadas.add(coluna);
    }
  }
  return mapa;
}

/** Junta campos e colunas existentes: o que vai para o INSERT e o que não tem onde gravar. */
export function montarGravacao(input: NovaInstituicao, colunas: Set<string>) {
  const mapa = mapaDeColunas(colunas);
  const valores = new Map<string, string>();
  const ignorados: string[] = [];
  for (const campo of Object.keys(COLUNAS_DO_CAMPO) as Array<keyof NovaInstituicao>) {
    const valor = valorDoCampo(campo, input[campo]);
    if (!valor) continue;
    const coluna = mapa.get(campo);
    if (coluna) valores.set(coluna, valor);
    else ignorados.push(campo);
  }
  return { valores, ignorados };
}

/**
 * Edição: todo campo enviado entra no UPDATE, e campo apagado vira NULL (para dar para limpar um telefone, por exemplo).
 * Campo que não veio no corpo fica como está.
 */
export function montarAtualizacao(input: Partial<NovaInstituicao>, colunas: Set<string>) {
  const mapa = mapaDeColunas(colunas);
  const valores = new Map<string, string | null>();
  const ignorados: string[] = [];
  for (const campo of Object.keys(COLUNAS_DO_CAMPO) as Array<keyof NovaInstituicao>) {
    if (input[campo] === undefined) continue;
    const valor = valorDoCampo(campo, input[campo]);
    const coluna = mapa.get(campo);
    if (coluna) valores.set(coluna, valor || null);
    else if (valor) ignorados.push(campo);
  }
  return { valores, ignorados };
}

/** Valor da linha do banco para mostrar no formulário: datas em AAAA-MM-DD, nulo vira vazio. */
function paraTexto(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  // O driver monta DATE como meia-noite local: as partes locais devolvem o mesmo dia gravado.
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? "" : `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, "0")}-${String(valor.getDate()).padStart(2, "0")}`;
  return String(valor);
}

/** "convenio" do sistema antigo: 1 = conveniada; o resto (0, vazio, sem linha) = sem convênio. */
export function estaConveniada(valor: unknown) {
  return String(valor ?? "").trim() === "1";
}

type ColunasConvenio = Map<string, Coluna>;

export class InstituicaoService {
  constructor(private readonly db: Pool) {}

  private async colunas(client: PoolClient, tabela = "instituicao"): Promise<Coluna[]> {
    const { rows } = await client.query<Coluna>(
      `SELECT column_name, data_type, column_default FROM information_schema.columns
       WHERE table_schema = 'dna_work' AND table_name = $1`,
      [tabela],
    );
    return rows;
  }

  /** Colunas de instituicao_convenio; vazio quando a tabela (ou as colunas mínimas) não existe neste banco. */
  private async colunasConvenio(client: PoolClient): Promise<ColunasConvenio> {
    const lista = await this.colunas(client, "instituicao_convenio");
    const mapa: ColunasConvenio = new Map(lista.map((coluna) => [coluna.column_name, coluna]));
    return mapa.has("id_intituicao") && mapa.has("convenio") ? mapa : new Map();
  }

  /** Próximo id quando a coluna não tem padrão: max + 1 se for número, UUID se for texto. A tabela já está travada. */
  private async proximoId(client: PoolClient, tabela: string, coluna: Coluna): Promise<string | null> {
    if (coluna.column_default) return null;
    if (/int|numeric/.test(coluna.data_type)) {
      const { rows } = await client.query<{ proximo: string }>(`SELECT (coalesce(max("${coluna.column_name}"), 0) + 1)::text AS proximo FROM dna_work.${tabela}`);
      return rows[0].proximo;
    }
    return randomUUID();
  }

  private async conferirDuplicada(client: PoolClient, nomes: Set<string>, cnpj: string | undefined, ignorarId?: string) {
    const documento = onlyDigits(String(cnpj ?? ""));
    if (!documento || !nomes.has("cnpj")) return;
    const repetida = await client.query<{ nome: string | null }>(
      `SELECT coalesce(nullif(btrim(nome_fantasia), ''), razao_social) AS nome FROM dna_work.instituicao
       WHERE regexp_replace(coalesce(cnpj::text, ''), '\\D', '', 'g') = $1
         ${ignorarId !== undefined ? "AND id_instiduicao::text <> $2" : ""}
       LIMIT 1`,
      ignorarId !== undefined ? [documento, ignorarId] : [documento],
    );
    if (repetida.rows[0]) {
      throw new AppError(409, "INSTITUICAO_DUPLICADA", `Já existe uma instituição com esse CNPJ/INEP: ${semEntidades(repetida.rows[0].nome ?? "sem nome")}.`);
    }
  }

  /** Convênio mais recente da instituição (o mesmo que a consulta mostra). */
  private async convenioAtual(client: PoolClient, colunas: ColunasConvenio, id: string) {
    if (!colunas.size) return null;
    const ordem = colunas.has("id_convenio") ? "ORDER BY c.id_convenio DESC" : "";
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM dna_work.instituicao_convenio c WHERE c.id_intituicao::text = $1 ${ordem} LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * Grava o convênio escolhido. Sem convênio anterior: "Sim" cria a linha; "Não" não cria nada (sem linha já é "Sem convênio").
   * Com convênio anterior: atualiza essa linha (situação e período), sem criar histórico novo.
   * Devolve false quando a tabela de convênios não existe neste banco.
   */
  private async gravarConvenio(client: PoolClient, idInstituicao: string, convenio: ConvenioInstituicao): Promise<boolean> {
    const colunas = await this.colunasConvenio(client);
    if (!colunas.size) return false;
    const sim = convenio.conveniada === "Sim";
    const periodo = new Map<string, string | null>();
    if (sim) {
      if (colunas.has("data_inicio")) periodo.set("data_inicio", convenio.convenio_inicio || null);
      if (colunas.has("data_termino")) periodo.set("data_termino", convenio.convenio_termino || null);
    }
    await client.query("LOCK TABLE dna_work.instituicao_convenio IN SHARE ROW EXCLUSIVE MODE");
    const atual = await this.convenioAtual(client, colunas, idInstituicao);
    if (atual) {
      const sets = new Map<string, string | null>([["convenio", sim ? "1" : "0"], ...periodo]);
      const lista = [...sets.keys()];
      const chave = colunas.has("id_convenio") ? "id_convenio" : null;
      await client.query(
        `UPDATE dna_work.instituicao_convenio SET ${lista.map((coluna, indice) => `"${coluna}" = $${indice + 1}`).join(", ")}
         WHERE ${chave ? `"${chave}"::text = $${lista.length + 1}` : `id_intituicao::text = $${lista.length + 1}`}`,
        [...lista.map((coluna) => sets.get(coluna)), chave ? paraTexto(atual[chave]) : idInstituicao],
      );
      return true;
    }
    if (!sim) return true;
    const valores = new Map<string, string | null>([["id_intituicao", idInstituicao], ["convenio", "1"], ...periodo]);
    const id = colunas.get("id_convenio");
    if (id) {
      const novo = await this.proximoId(client, "instituicao_convenio", id);
      if (novo) valores.set("id_convenio", novo);
    }
    const lista = [...valores.keys()];
    await client.query(
      `INSERT INTO dna_work.instituicao_convenio (${lista.map((coluna) => `"${coluna}"`).join(", ")})
       VALUES (${lista.map((_, indice) => `$${indice + 1}`).join(", ")})`,
      lista.map((coluna) => valores.get(coluna)),
    );
    return true;
  }

  private traduzirErro(error: unknown): never {
    const erro = error as { code?: string; column?: string; table?: string };
    if (erro.code === "23502") {
      const onde = erro.table === "instituicao_convenio" ? "no convênio" : "na instituição";
      throw new AppError(422, "CAMPO_OBRIGATORIO", `O banco exige o campo "${erro.column ?? "desconhecido"}" ${onde}.`);
    }
    if (erro.code === "22P02" || erro.code === "22003" || erro.code === "22007" || erro.code === "22008") throw new AppError(422, "VALOR_INVALIDO", "Algum valor não está no formato que o banco aceita. Confira datas, latitude, longitude e números.");
    if (erro.code === "22001") throw new AppError(422, "VALOR_LONGO", "Algum campo passou do tamanho que o banco aceita.");
    throw error;
  }

  async criar(input: InstituicaoComConvenio) {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const colunas = await this.colunas(client);
      if (!colunas.length) throw new AppError(503, "TABELA_AUSENTE", "A tabela de instituições não está disponível neste banco.");
      const nomes = new Set(colunas.map((coluna) => coluna.column_name));
      // Trava a tabela para o id (quando não há sequência) e a checagem de duplicada não correrem em paralelo.
      await client.query("LOCK TABLE dna_work.instituicao IN SHARE ROW EXCLUSIVE MODE");
      await this.conferirDuplicada(client, nomes, input.cnpj_inep);

      const { valores, ignorados } = montarGravacao(input, nomes);
      const id = colunas.find((coluna) => coluna.column_name === "id_instiduicao");
      let novoId: string | null = null;
      if (id) {
        novoId = await this.proximoId(client, "instituicao", id);
        if (novoId) valores.set("id_instiduicao", novoId);
      }

      const lista = [...valores.keys()];
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO dna_work.instituicao (${lista.map((coluna) => `"${coluna}"`).join(", ")})
         VALUES (${lista.map((_, indice) => `$${indice + 1}`).join(", ")})
         RETURNING ${id ? "id_instiduicao::text" : "NULL::text"} AS id`,
        lista.map((coluna) => valores.get(coluna)),
      );
      const criada = rows[0]?.id ?? novoId;
      if (input.conveniada && criada) {
        const gravou = await this.gravarConvenio(client, criada, { conveniada: input.conveniada, convenio_inicio: input.convenio_inicio, convenio_termino: input.convenio_termino });
        if (!gravou && input.conveniada === "Sim") ignorados.push("conveniada");
      }
      await client.query("COMMIT");
      return { id: criada, ignorados };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      this.traduzirErro(error);
    } finally {
      client.release();
    }
  }

  /** Ficha de uma instituição: os campos do formulário (pela mesma lista de colunas) e o convênio mais recente. */
  async buscar(id: string) {
    const client = await this.db.connect();
    try {
      const colunas = await this.colunas(client);
      if (!colunas.length) throw new AppError(503, "TABELA_AUSENTE", "A tabela de instituições não está disponível neste banco.");
      const { rows } = await client.query<Record<string, unknown>>(`SELECT * FROM dna_work.instituicao WHERE id_instiduicao::text = $1 LIMIT 1`, [id]);
      const linha = rows[0];
      if (!linha) throw new AppError(404, "INSTITUICAO_NAO_ENCONTRADA", "Instituição não encontrada.");
      const mapa = mapaDeColunas(new Set(colunas.map((coluna) => coluna.column_name)));
      const dados: Record<string, string> = {};
      for (const campo of Object.keys(COLUNAS_DO_CAMPO) as Array<keyof NovaInstituicao>) {
        const coluna = mapa.get(campo);
        dados[campo] = coluna ? paraTexto(linha[coluna]) : "";
      }
      const colunasConvenio = await this.colunasConvenio(client);
      const convenio = await this.convenioAtual(client, colunasConvenio, id);
      return {
        id: paraTexto(linha.id_instiduicao),
        dados,
        /** Campos do formulário que não têm coluna neste banco: a tela desabilita. */
        sem_coluna: (Object.keys(COLUNAS_DO_CAMPO) as Array<keyof NovaInstituicao>).filter((campo) => !mapa.has(campo)),
        convenio: {
          disponivel: colunasConvenio.size > 0,
          conveniada: convenio ? (estaConveniada(convenio.convenio) ? "Sim" : "Não") : "Não",
          tem_registro: Boolean(convenio),
          data_inicio: convenio ? paraTexto(convenio.data_inicio).slice(0, 10) : "",
          data_termino: convenio ? paraTexto(convenio.data_termino).slice(0, 10) : "",
        },
        experiencia: paraTexto(linha.parece),
      };
    } finally {
      client.release();
    }
  }

  async atualizar(id: string, input: Partial<InstituicaoComConvenio>) {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const colunas = await this.colunas(client);
      if (!colunas.length) throw new AppError(503, "TABELA_AUSENTE", "A tabela de instituições não está disponível neste banco.");
      const nomes = new Set(colunas.map((coluna) => coluna.column_name));
      await client.query("LOCK TABLE dna_work.instituicao IN SHARE ROW EXCLUSIVE MODE");
      const existe = await client.query(`SELECT 1 FROM dna_work.instituicao WHERE id_instiduicao::text = $1`, [id]);
      if (!existe.rowCount) throw new AppError(404, "INSTITUICAO_NAO_ENCONTRADA", "Instituição não encontrada.");
      if (input.cnpj_inep !== undefined) await this.conferirDuplicada(client, nomes, input.cnpj_inep, id);

      const { valores, ignorados } = montarAtualizacao(input, nomes);
      const lista = [...valores.keys()];
      if (lista.length) {
        await client.query(
          `UPDATE dna_work.instituicao SET ${lista.map((coluna, indice) => `"${coluna}" = $${indice + 1}`).join(", ")}
           WHERE id_instiduicao::text = $${lista.length + 1}`,
          [...lista.map((coluna) => valores.get(coluna)), id],
        );
      }
      if (input.conveniada) {
        const gravou = await this.gravarConvenio(client, id, { conveniada: input.conveniada, convenio_inicio: input.convenio_inicio, convenio_termino: input.convenio_termino });
        if (!gravou && input.conveniada === "Sim") ignorados.push("conveniada");
      }
      await client.query("COMMIT");
      return { id, ignorados };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      this.traduzirErro(error);
    } finally {
      client.release();
    }
  }
}
