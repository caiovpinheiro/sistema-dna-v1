import type { Pool } from "pg";

type Endereco = { logradouro?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null; cep?: string | null };

/** "Rua X, 123 - Bairro, Cidade - UF, 00000-000, Brasil": o endereço inteiro, para o Google achar o ponto certo. */
export function enderecoParaGeocode(partes: Endereco) {
  const limpo = (valor: string | null | undefined) => (valor ?? "").replace(/\s+/g, " ").trim();
  const rua = [limpo(partes.logradouro), limpo(partes.numero)].filter(Boolean).join(", ");
  const cidadeUf = [limpo(partes.cidade), limpo(partes.uf).toUpperCase()].filter(Boolean).join(" - ");
  const digitos = limpo(partes.cep).replace(/\D/g, "");
  const cep = digitos.length === 8 ? `${digitos.slice(0, 5)}-${digitos.slice(5)}` : "";
  const trechos = [[rua, limpo(partes.bairro)].filter(Boolean).join(" - "), cidadeUf, cep].filter(Boolean);
  return rua && cidadeUf ? `${trechos.join(", ")}, Brasil` : "";
}

/** "Bairro - Cidade / UF", o formato de public.empresa.local. */
export function localDaEmpresa(bairro: string, cidade: string, uf: string) {
  const cidadeUf = `${cidade.trim()} / ${uf.trim().toUpperCase()}`;
  return bairro.trim() ? `${bairro.trim()} - ${cidadeUf}` : cidadeUf;
}

/**
 * Latitude e longitude pelo endereço completo; sem resultado, pelo CEP. Null quando o Google não acha.
 * Só o CEP não basta: em cidade de CEP único (ex.: Mongaguá, Capivari) o Google devolve o centro da cidade.
 */
export async function geocodeEndereco(apiKey: string, cep: string, endereco?: Endereco): Promise<{ lat: number; lng: number } | null> {
  const completo = endereco ? enderecoParaGeocode({ ...endereco, cep }) : "";
  for (const busca of [completo, cep].filter(Boolean)) {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", busca);
    url.searchParams.set("components", "country:BR");
    url.searchParams.set("region", "br");
    url.searchParams.set("key", apiKey);
    const response = await fetch(url);
    const body = await response.json() as { status?: string; results?: Array<{ geometry?: { location?: { lat: number; lng: number } } }> };
    const location = body.results?.[0]?.geometry?.location;
    if (response.ok && location && body.status === "OK") return location;
  }
  return null;
}

const digitos = (valor: string | null | undefined) => (valor ?? "").replace(/\D/g, "");
const texto = (valor: string | null | undefined) =>
  (valor ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

export type EnderecoComparado = { cep: string | null; logradouro: string | null; numero: string | null };

/** Ficha com CEP, rua e cidade: dá para geocodificar e serve de referência. */
export function fichaCompleta(ficha: { cep: string | null; logradouro: string | null; cidade: string | null }): boolean {
  return digitos(ficha.cep).length === 8 && Boolean(texto(ficha.logradouro)) && Boolean(texto(ficha.cidade));
}

/** A ficha (dna_work.empresa) tem outro endereço que o da triagem (public.empresa)? Ficha incompleta não conta. */
export function enderecoMudou(triagem: EnderecoComparado, ficha: EnderecoComparado & { cidade: string | null }): boolean {
  if (!fichaCompleta(ficha)) return false;
  return digitos(triagem.cep) !== digitos(ficha.cep)
    || texto(triagem.logradouro) !== texto(ficha.logradouro)
    || texto(triagem.numero) !== texto(ficha.numero);
}

type Linha = {
  id: string;
  cep_triagem: string | null;
  logradouro_triagem: string | null;
  numero_triagem: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  /** Alguma vaga da empresa em public.vaga está com outro CEP que o da ficha. */
  vaga_divergente: boolean;
};

/** Empresa que o Google não localizou: não tenta de novo por 1 hora (a triagem chama isto a cada busca). */
const PAUSA_FALHA_MS = 60 * 60 * 1000;
const falhas = new Map<string, number>();

export type EnderecoAtualizado = { id: string; antes: string; depois: string; lat: number; lng: number; vagas: number };
type Log = { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void };

/**
 * Condição SQL: a vaga `aliasVaga` (public.vaga) NÃO tem endereço próprio, ou seja, segue o endereço da empresa.
 * Endereço próprio = dna_work.vaga_endereco da vaga com CEP completo e diferente do CEP da empresa (`cepEmpresa`),
 * como a vaga aberta pelo cadastro público num local que não é o do CNPJ.
 */
export function vagaSegueEmpresaSql(aliasVaga: string, cepEmpresa: string) {
  return `NOT EXISTS (
    SELECT 1 FROM dna_work.vaga dv_end
    JOIN dna_work.vaga_endereco en_end ON en_end.comparador = dv_end.comparador
    WHERE dv_end.id_vaga = ${aliasVaga}.id::text
      AND length(regexp_replace(coalesce(en_end.cep, ''), '\\D', '', 'g')) = 8
      AND regexp_replace(coalesce(en_end.cep, ''), '\\D', '', 'g') <> regexp_replace(coalesce(${cepEmpresa}, ''), '\\D', '', 'g')
  )`;
}

/**
 * A triagem mede a distância por public.empresa e public.vaga, que guardam uma cópia do endereço feita no cadastro.
 * Quando o endereço muda na ficha (dna_work.empresa), a cópia ficava velha e a distância saía da unidade antiga.
 * Aqui o endereço da ficha volta para a cópia, com latitude e longitude novas, na empresa e nas vagas dela.
 * Vaga com endereço próprio (ver vagaSegueEmpresaSql) fica de fora: o endereço dela é tratado em sincronizarEnderecoDasVagas.
 */
export async function sincronizarEnderecoEmpresas(
  db: Pool,
  apiKey: string,
  log: Log,
  opcoes: { dry?: boolean; ids?: string[] } = {},
): Promise<EnderecoAtualizado[]> {
  const filtro = opcoes.ids?.length ? "AND p.id::text = ANY($1::text[])" : "";
  const { rows } = await db.query<Linha>(
    `SELECT p.id::text AS id, p.cep AS cep_triagem, p.logradouro AS logradouro_triagem, p.numero AS numero_triagem,
            e.cep, e.logradouro, e.numero, e.complemento, e.bairro, e.cidade, e.uf,
            EXISTS (
              SELECT 1 FROM public.vaga v
              WHERE v.empresa_id::text = p.id::text
                AND regexp_replace(coalesce(v.cep, ''), '\\D', '', 'g') <> regexp_replace(coalesce(e.cep, ''), '\\D', '', 'g')
                AND ${vagaSegueEmpresaSql("v", "e.cep")}
            ) AS vaga_divergente
     FROM public.empresa p
     JOIN dna_work.empresa e ON e.id_empresa::text = p.id::text
     WHERE true ${filtro}`,
    opcoes.ids?.length ? [opcoes.ids] : [],
  );
  const mudaram = rows.filter((linha) => enderecoMudou(
    { cep: linha.cep_triagem, logradouro: linha.logradouro_triagem, numero: linha.numero_triagem },
    linha,
  ) || (linha.vaga_divergente && fichaCompleta(linha)));
  const agora = Date.now();
  const pendentes = mudaram.filter((linha) => (falhas.get(linha.id) ?? 0) <= agora - PAUSA_FALHA_MS);
  if (!pendentes.length) return [];
  if (!apiKey) {
    log.warn({ empresas: pendentes.map((linha) => linha.id) }, "endereço da empresa: GOOGLE_MAPS_API_KEY ausente, distância da triagem segue no endereço antigo");
    for (const linha of pendentes) falhas.set(linha.id, agora);
    return [];
  }

  const atualizadas: EnderecoAtualizado[] = [];
  for (const linha of pendentes) {
    const antes = [linha.logradouro_triagem, linha.numero_triagem, linha.cep_triagem].filter(Boolean).join(", ");
    const depois = [linha.logradouro, linha.numero, linha.cep].filter(Boolean).join(", ");
    try {
      const ponto = await geocodeEndereco(apiKey, digitos(linha.cep), linha);
      if (!ponto) {
        falhas.set(linha.id, Date.now());
        log.warn({ id_empresa: linha.id, depois }, "endereço da empresa: Google não localizou o endereço da ficha");
        continue;
      }
      let vagas = 0;
      if (!opcoes.dry) {
        const cliente = await db.connect();
        try {
          await cliente.query("BEGIN");
          await cliente.query(
            `UPDATE public.empresa SET cep = $2, logradouro = $3, numero = $4, complemento = $5, local = $6, latitude = $7, longitude = $8
             WHERE id::text = $1`,
            [
              linha.id, linha.cep, linha.logradouro, linha.numero || null, linha.complemento || null,
              localDaEmpresa(linha.bairro ?? "", linha.cidade ?? "", linha.uf ?? ""), ponto.lat, ponto.lng,
            ],
          );
          const resultado = await cliente.query(
            `UPDATE public.vaga v SET cep = $2, latitude = $3, longitude = $4
             WHERE v.empresa_id::text = $1 AND ${vagaSegueEmpresaSql("v", "$2::text")}`,
            [linha.id, linha.cep, ponto.lat, ponto.lng],
          );
          vagas = resultado.rowCount ?? 0;
          await cliente.query("COMMIT");
        } catch (error) {
          await cliente.query("ROLLBACK").catch(() => undefined);
          throw error;
        } finally {
          cliente.release();
        }
      }
      falhas.delete(linha.id);
      atualizadas.push({ id: linha.id, antes, depois, lat: ponto.lat, lng: ponto.lng, vagas });
      log.info({ dry: Boolean(opcoes.dry), id_empresa: linha.id, antes, depois, vagas }, "endereço da empresa: triagem atualizada");
    } catch (error) {
      falhas.set(linha.id, Date.now());
      log.error({ id_empresa: linha.id, erro: error instanceof Error ? error.message : String(error) }, "endereço da empresa: falha ao atualizar");
    }
  }
  return atualizadas;
}

type LinhaVagaEndereco = {
  id: string;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
};

export type EnderecoVagaAtualizado = { id: string; cep: string; lat: number; lng: number };

/**
 * Vaga com endereço próprio (dna_work.vaga_endereco com CEP diferente do da empresa, ver vagaSegueEmpresaSql):
 * public.vaga recebe o CEP e a coordenada desse endereço, que é o que a triagem e o n8n usam para medir a distância.
 * Só mexe na vaga cujo CEP em public.vaga ainda é outro; depois de alinhada, é só uma consulta.
 */
export async function sincronizarEnderecoDasVagas(
  db: Pool,
  apiKey: string,
  log: Log,
  opcoes: { dry?: boolean } = {},
): Promise<EnderecoVagaAtualizado[]> {
  const { rows } = await db.query<LinhaVagaEndereco>(
    `SELECT DISTINCT ON (v.id) v.id::text AS id, en.cep, en.logradouro, en.numero, en.bairro, en.cidade, en.uf
     FROM public.vaga v
     JOIN dna_work.vaga dv ON dv.id_vaga = v.id::text
     JOIN dna_work.vaga_endereco en ON en.comparador = dv.comparador
     JOIN dna_work.empresa e ON e.id_empresa::text = v.empresa_id::text
     WHERE length(regexp_replace(coalesce(en.cep, ''), '\\D', '', 'g')) = 8
       AND regexp_replace(coalesce(en.cep, ''), '\\D', '', 'g') <> regexp_replace(coalesce(e.cep, ''), '\\D', '', 'g')
       AND regexp_replace(coalesce(en.cep, ''), '\\D', '', 'g') <> regexp_replace(coalesce(v.cep, ''), '\\D', '', 'g')
     ORDER BY v.id`,
  );
  const agora = Date.now();
  const pendentes = rows.filter((linha) => (falhas.get(`vaga:${linha.id}`) ?? 0) <= agora - PAUSA_FALHA_MS);
  if (!pendentes.length) return [];
  if (!apiKey) {
    log.warn({ vagas: pendentes.map((linha) => linha.id) }, "endereço da vaga: GOOGLE_MAPS_API_KEY ausente, distância da triagem segue no endereço da empresa");
    for (const linha of pendentes) falhas.set(`vaga:${linha.id}`, agora);
    return [];
  }
  const atualizadas: EnderecoVagaAtualizado[] = [];
  for (const linha of pendentes) {
    const chave = `vaga:${linha.id}`;
    const cep = digitos(linha.cep);
    const cepFormatado = `${cep.slice(0, 5)}-${cep.slice(5)}`;
    try {
      const ponto = await geocodeEndereco(apiKey, cep, linha);
      if (!ponto) {
        falhas.set(chave, Date.now());
        log.warn({ id_vaga: linha.id, cep: cepFormatado }, "endereço da vaga: Google não localizou o endereço da vaga");
        continue;
      }
      if (!opcoes.dry) {
        await db.query("UPDATE public.vaga SET cep = $2, latitude = $3, longitude = $4 WHERE id::text = $1", [linha.id, cepFormatado, ponto.lat, ponto.lng]);
      }
      falhas.delete(chave);
      atualizadas.push({ id: linha.id, cep: cepFormatado, lat: ponto.lat, lng: ponto.lng });
      log.info({ dry: Boolean(opcoes.dry), id_vaga: linha.id, cep: cepFormatado }, "endereço da vaga: triagem no endereço próprio da vaga");
    } catch (error) {
      falhas.set(chave, Date.now());
      log.error({ id_vaga: linha.id, erro: error instanceof Error ? error.message : String(error) }, "endereço da vaga: falha ao atualizar");
    }
  }
  return atualizadas;
}
