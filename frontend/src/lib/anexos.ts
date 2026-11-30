/**
 * Imagens anexadas no DNA AI (contrato em docs/dna-ai/contrato.md, seção 4): limites, validação no navegador,
 * imagens de uma colagem (Ctrl+V) e leitura em base64 para o corpo `imagens: [{ mime, dados }]`.
 * Funções puras: os testes importam este arquivo com `tsx` direto do `src`, então nada de alias `@/` aqui.
 */

export type LimitesAnexos = { max_imagens: number; max_mb: number; tipos: string[] };
export type ImagemEnvio = { mime: string; dados: string };

/** Valores do contrato, usados quando `GET /estado` não traz `anexos` (ou traz algo malformado). */
export const LIMITES_PADRAO: LimitesAnexos = {
  max_imagens: 4,
  max_mb: 4,
  tipos: ["image/png", "image/jpeg", "image/webp", "image/gif"],
};

const NOMES_TIPOS: Record<string, string> = { "image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WebP", "image/gif": "GIF" };

const positivo = (v: unknown, padrao: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : padrao);

/** Normaliza `estado.anexos`: cada campo ausente ou inválido cai no padrão do contrato. */
export function limitesAnexos(bruto: unknown): LimitesAnexos {
  const d = bruto && typeof bruto === "object" ? (bruto as Record<string, unknown>) : {};
  const tipos = Array.isArray(d.tipos) ? d.tipos.filter((t): t is string => typeof t === "string" && t.startsWith("image/")) : [];
  return {
    max_imagens: Math.floor(positivo(d.max_imagens, LIMITES_PADRAO.max_imagens)),
    max_mb: positivo(d.max_mb, LIMITES_PADRAO.max_mb),
    tipos: tipos.length ? tipos : LIMITES_PADRAO.tipos,
  };
}

/** "PNG, JPEG, WebP ou GIF". */
export function nomesDosTipos(tipos: readonly string[]): string {
  const nomes = tipos.map((t) => NOMES_TIPOS[t] ?? t.replace(/^image\//, "").toUpperCase());
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} ou ${nomes[nomes.length - 1]}` : nomes.join("");
}

/** "350 KB", "1,2 MB". */
export function formatarTamanho(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

type ArquivoBasico = { name: string; type: string; size: number };

/**
 * Separa os arquivos que podem entrar na mensagem (tipo aceito, até `max_mb`, sem passar de `max_imagens`
 * contando as `jaAnexadas`) e devolve um aviso para cada problema. Os aceitos mantêm a ordem de chegada.
 */
export function validarImagens<T extends ArquivoBasico>(novos: readonly T[], jaAnexadas: number, limites: LimitesAnexos): { aceitas: T[]; erros: string[] } {
  const aceitas: T[] = [];
  const erros: string[] = [];
  const maxBytes = limites.max_mb * 1024 * 1024;
  let sobraram = 0;
  for (const arquivo of novos) {
    const nome = arquivo.name ? `“${arquivo.name}”` : "A imagem";
    if (!limites.tipos.includes(arquivo.type)) {
      erros.push(`${nome} não é uma imagem aceita (${nomesDosTipos(limites.tipos)}).`);
    } else if (arquivo.size > maxBytes) {
      erros.push(`${nome} tem ${formatarTamanho(arquivo.size)}; o limite é ${String(limites.max_mb).replace(".", ",")} MB por imagem.`);
    } else if (jaAnexadas + aceitas.length >= limites.max_imagens) {
      sobraram++;
    } else {
      aceitas.push(arquivo);
    }
  }
  if (sobraram) {
    const max = limites.max_imagens;
    erros.push(`Cada mensagem aceita até ${max} ${max === 1 ? "imagem" : "imagens"}; ${sobraram === 1 ? "1 ficou de fora" : `${sobraram} ficaram de fora`}.`);
  }
  return { aceitas, erros };
}

/** Item de `ClipboardEvent.clipboardData.items` (só o que interessa aqui). */
export type ItemColagem<F> = { kind: string; type: string; getAsFile: () => F | null };

/**
 * Imagens de uma colagem (Ctrl+V). Se a área de transferência também tiver texto puro (ex.: células do Excel,
 * que vêm como texto e como imagem), o texto vence: devolve lista vazia e a colagem segue normal no campo.
 */
export function imagensDaColagem<F>(itens: ArrayLike<ItemColagem<F>> | null | undefined): F[] {
  if (!itens) return [];
  const lista = Array.from(itens);
  if (lista.some((i) => i.kind === "string" && i.type === "text/plain")) return [];
  const arquivos: F[] = [];
  for (const item of lista) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const arquivo = item.getAsFile();
    if (arquivo) arquivos.push(arquivo);
  }
  return arquivos;
}

/** Algum arquivo sendo arrastado? (para destacar a área do campo só quando faz sentido soltar). */
export const arrastandoArquivos = (tipos: readonly string[] | ArrayLike<string> | null | undefined) => !!tipos && Array.from(tipos).includes("Files");

/**
 * Bytes → base64 puro, sem o prefixo `data:<mime>;base64,` (é o que o contrato pede em `dados`).
 * Em blocos: spread de milhões de argumentos estoura a pilha.
 */
export function bytesParaBase64(bytes: Uint8Array): string {
  let binario = "";
  const passo = 0x8000;
  for (let i = 0; i < bytes.length; i += passo) binario += String.fromCharCode(...bytes.subarray(i, i + passo));
  return btoa(binario);
}

/** Lê os arquivos já validados no formato do corpo da mensagem: `[{ mime, dados }]`, base64 sem prefixo. */
export async function lerImagens(arquivos: readonly Blob[]): Promise<ImagemEnvio[]> {
  return Promise.all(arquivos.map(async (a) => ({ mime: a.type, dados: bytesParaBase64(new Uint8Array(await a.arrayBuffer())) })));
}
