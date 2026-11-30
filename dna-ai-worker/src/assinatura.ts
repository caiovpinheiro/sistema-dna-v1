import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const JANELA_SEGUNDOS = 60;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;
const TIMESTAMP = /^\d{1,12}$/;
const MAX_NONCES = 200_000;

/** Monta a assinatura do contrato: base64url(HMAC-SHA256(segredo, "v1\n" + ts + "\n" + nonce + "\n" + sha256hex(corpo))). */
export function assinar(segredo: string, timestamp: string, nonce: string, corpo: Buffer | string): string {
  const hashCorpo = createHash("sha256").update(corpo).digest("hex");
  return createHmac("sha256", segredo).update(`v1\n${timestamp}\n${nonce}\n${hashCorpo}`).digest("base64url");
}

/**
 * Verifica a assinatura HMAC do monólito e impede replay com um cache de nonces em memória.
 * O nonce só entra no cache depois que a assinatura confere (um atacante não consegue "queimar" nonces alheios).
 */
export class VerificadorAssinatura {
  private readonly nonces = new Map<string, number>();
  private ultimaLimpeza = 0;

  constructor(private readonly segredo: string, private readonly agora: () => number = Date.now) {}

  verificar(headers: Record<string, unknown>, corpo: Buffer): { ok: true } | { ok: false; motivo: string } {
    const ts = headers["x-dna-ai-timestamp"];
    const nonce = headers["x-dna-ai-nonce"];
    const assinatura = headers["x-dna-ai-signature"];
    if (typeof ts !== "string" || !TIMESTAMP.test(ts)) return { ok: false, motivo: "timestamp_ausente" };
    if (typeof nonce !== "string" || !NONCE.test(nonce)) return { ok: false, motivo: "nonce_invalido" };
    if (typeof assinatura !== "string" || assinatura.length > 100) return { ok: false, motivo: "assinatura_ausente" };
    const agoraMs = this.agora();
    if (Math.abs(agoraMs / 1000 - Number(ts)) > JANELA_SEGUNDOS) return { ok: false, motivo: "timestamp_fora_da_janela" };

    const esperada = Buffer.from(assinar(this.segredo, ts, nonce, corpo), "base64url");
    const recebida = Buffer.from(assinatura, "base64url");
    // Comparação em tempo constante (tamanhos diferentes já reprovam sem comparar conteúdo).
    if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return { ok: false, motivo: "assinatura_divergente" };

    this.limpar(agoraMs);
    if (this.nonces.has(nonce)) return { ok: false, motivo: "nonce_repetido" };
    if (this.nonces.size >= MAX_NONCES) return { ok: false, motivo: "cache_de_nonces_cheio" };
    // Validade = janela dos dois lados + folga: depois disso o timestamp já reprovaria sozinho.
    this.nonces.set(nonce, agoraMs + (2 * JANELA_SEGUNDOS + 5) * 1000);
    return { ok: true };
  }

  private limpar(agoraMs: number) {
    if (agoraMs - this.ultimaLimpeza < 5_000 && this.nonces.size < MAX_NONCES) return;
    this.ultimaLimpeza = agoraMs;
    for (const [n, expira] of this.nonces) if (expira <= agoraMs) this.nonces.delete(n);
  }
}
