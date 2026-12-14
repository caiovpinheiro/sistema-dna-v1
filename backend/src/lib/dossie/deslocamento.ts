/**
 * Deslocamento por transporte público do candidato até a vaga, calculado na hora pelo Google
 * (o mesmo que o Google Maps mostra na aba do ônibus/trem). Usa a Directions API e, se ela não estiver
 * liberada para a chave, a Routes API. Nunca derruba o dossiê: sem resultado devolve null.
 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Uma rota: tempo total (porta a porta, com as caminhadas) e as linhas usadas, em ordem. */
export type Rota = { minutos: number; linhas: string[] };

export type Deslocamento = {
  principal: Rota;
  /** Rota com menos conduções, quando existe e não é muito mais demorada que a principal. */
  alternativa: Rota | null;
  /** Hora de chegada usada no cálculo ("08:00"), num dia útil. */
  chegada: string;
  texto: string;
};

const FUSO_SP_HORAS = 3; // América/São Paulo: UTC-3 (sem horário de verão desde 2019).

/** Primeiro "HH:MM" do horário da vaga (espelho "2=08:00-17:00;..." ou texto livre); 08:00 sem horário. */
export function horaDeEntrada(horario: string | null | undefined): string {
  const achado = String(horario ?? "").match(/\b([01]\d|2[0-3])[:h]([0-5]\d)\b/);
  return achado ? `${achado[1]}:${achado[2]}` : "08:00";
}

/** Próximo dia útil (seg–sex, a partir de amanhã) no horário de São Paulo, como instante UTC. */
export function proximoDiaUtil(agora: Date, hora: string): Date {
  const [h, m] = hora.split(":").map(Number);
  const local = new Date(agora.getTime() - FUSO_SP_HORAS * 3600_000);
  const dia = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1));
  while (dia.getUTCDay() === 0 || dia.getUTCDay() === 6) dia.setUTCDate(dia.getUTCDate() + 1);
  return new Date(dia.getTime() + ((h + FUSO_SP_HORAS) * 60 + m) * 60_000);
}

function duracao(minutos: number) {
  const total = Math.max(1, Math.round(minutos));
  const horas = Math.floor(total / 60);
  const resto = total % 60;
  if (!horas) return `${resto} min`;
  return resto ? `${horas}h${String(resto).padStart(2, "0")}` : `${horas}h`;
}

function conducoes(rota: Rota) {
  const n = rota.linhas.length;
  if (!n) return "a pé, sem condução";
  const baldeacoes = n - 1;
  return `${n} ${n === 1 ? "condução" : "conduções"} (${baldeacoes === 0 ? "sem baldeação" : `${baldeacoes} ${baldeacoes === 1 ? "baldeação" : "baldeações"}`})`;
}

/** Principal = a mais rápida; alternativa = a de menos conduções, se gastar até 15 min a mais. */
export function escolherRotas(rotas: Rota[]): { principal: Rota; alternativa: Rota | null } | null {
  const validas = rotas.filter((rota) => Number.isFinite(rota.minutos) && rota.minutos > 0);
  if (!validas.length) return null;
  const [principal] = [...validas].sort((a, b) => a.minutos - b.minutos || a.linhas.length - b.linhas.length);
  const menos = validas
    .filter((rota) => rota.linhas.length < principal.linhas.length && rota.minutos <= principal.minutos + 15)
    .sort((a, b) => a.linhas.length - b.linhas.length || a.minutos - b.minutos)[0] ?? null;
  return { principal, alternativa: menos };
}

export function textoDoDeslocamento(principal: Rota, alternativa: Rota | null, chegada: string): string {
  const linhas = principal.linhas.length ? ` (linhas ${principal.linhas.join(", ")})` : "";
  let texto = `Transporte público, calculado pelo Google Maps para chegar às ${chegada} em dia útil: cerca de ${duracao(principal.minutos)} porta a porta, com ${conducoes(principal)}${linhas}.`;
  if (alternativa) texto += ` Alternativa: cerca de ${duracao(alternativa.minutos)}, com ${conducoes(alternativa)}.`;
  return texto;
}

type PassoDirections = { travel_mode?: string; transit_details?: { line?: { short_name?: string; name?: string } } };
type RespostaDirections = { status?: string; routes?: Array<{ legs?: Array<{ duration?: { value?: number }; steps?: PassoDirections[] }> }> };

async function viaDirections(origem: string, destino: string, chegada: Date, chave: string, fetcher: FetchLike): Promise<Rota[] | "negado" | null> {
  const url = new URL("https://maps.googleapis.com/maps/api/directions/json");
  url.searchParams.set("origin", origem);
  url.searchParams.set("destination", destino);
  url.searchParams.set("mode", "transit");
  url.searchParams.set("alternatives", "true");
  url.searchParams.set("arrival_time", String(Math.floor(chegada.getTime() / 1000)));
  url.searchParams.set("language", "pt-BR");
  url.searchParams.set("region", "br");
  url.searchParams.set("key", chave);
  const resposta = await fetcher(url.toString(), { signal: AbortSignal.timeout(8000) });
  const corpo = await resposta.json().catch(() => null) as RespostaDirections | null;
  if (corpo?.status === "REQUEST_DENIED") return "negado";
  if (corpo?.status !== "OK") return null;
  return (corpo.routes ?? []).map((rota) => {
    const pernas = rota.legs ?? [];
    const segundos = pernas.reduce((soma, perna) => soma + Number(perna.duration?.value ?? 0), 0);
    const linhas = pernas.flatMap((perna) => (perna.steps ?? []).filter((passo) => passo.travel_mode === "TRANSIT")
      .map((passo) => passo.transit_details?.line?.short_name || passo.transit_details?.line?.name || "?"));
    return { minutos: segundos / 60, linhas };
  });
}

type RespostaRoutes = { routes?: Array<{ duration?: string; legs?: Array<{ steps?: Array<{ travelMode?: string; transitDetails?: { transitLine?: { nameShort?: string; name?: string } } }> }> }> };

async function viaRoutes(origem: string, destino: string, chegada: Date, chave: string, fetcher: FetchLike): Promise<Rota[] | null> {
  const resposta = await fetcher("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": chave,
      "X-Goog-FieldMask": "routes.duration,routes.legs.steps.travelMode,routes.legs.steps.transitDetails.transitLine.nameShort,routes.legs.steps.transitDetails.transitLine.name",
    },
    body: JSON.stringify({
      origin: { address: origem },
      destination: { address: destino },
      travelMode: "TRANSIT",
      arrivalTime: chegada.toISOString(),
      computeAlternativeRoutes: true,
      languageCode: "pt-BR",
      regionCode: "br",
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resposta.ok) return null;
  const corpo = await resposta.json().catch(() => null) as RespostaRoutes | null;
  return (corpo?.routes ?? []).map((rota) => ({
    minutos: Number(String(rota.duration ?? "").replace(/s$/, "")) / 60,
    linhas: (rota.legs ?? []).flatMap((perna) => (perna.steps ?? []).filter((passo) => passo.travelMode === "TRANSIT")
      .map((passo) => passo.transitDetails?.transitLine?.nameShort || passo.transitDetails?.transitLine?.name || "?")),
  }));
}

/**
 * Calcula o deslocamento de `origem` (CEP da pessoa, "02756-000, Brasil") até `destino` (endereço da vaga),
 * chegando no horário de entrada da vaga no próximo dia útil.
 */
export async function calcularDeslocamento(input: {
  origem: string;
  destino: string;
  horario?: string | null;
  chave: string;
  agora?: Date;
  fetcher?: FetchLike;
}): Promise<Deslocamento | null> {
  if (!input.chave || !input.origem.trim() || !input.destino.trim()) return null;
  const fetcher = input.fetcher ?? fetch;
  const hora = horaDeEntrada(input.horario);
  const chegada = proximoDiaUtil(input.agora ?? new Date(), hora);
  try {
    let rotas = await viaDirections(input.origem, input.destino, chegada, input.chave, fetcher);
    if (rotas === "negado") rotas = await viaRoutes(input.origem, input.destino, chegada, input.chave, fetcher);
    const escolha = rotas ? escolherRotas(rotas) : null;
    if (!escolha) return null;
    return { ...escolha, chegada: hora, texto: textoDoDeslocamento(escolha.principal, escolha.alternativa, hora) };
  } catch {
    return null;
  }
}
