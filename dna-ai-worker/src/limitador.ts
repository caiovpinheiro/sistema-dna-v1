/** Limite global de gerações simultâneas, com uma fila pequena de espera (com prazo). */
export class Limitador {
  private ativosAgora = 0;
  private readonly fila: Array<{ entrar: (ok: boolean) => void }> = [];

  constructor(readonly max: number, private readonly filaMax: number, private readonly esperaMs: number) {}

  get ativos() { return this.ativosAgora; }

  /** true = vaga obtida (chame `liberar` depois); false = cheio (fila lotada, prazo esgotado ou cliente desistiu). */
  adquirir(sinal?: AbortSignal): Promise<boolean> {
    if (this.ativosAgora < this.max) { this.ativosAgora++; return Promise.resolve(true); }
    if (this.fila.length >= this.filaMax || sinal?.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const item = {
        entrar: (ok: boolean) => {
          clearTimeout(timer);
          sinal?.removeEventListener("abort", desistir);
          resolve(ok);
        },
      };
      const sair = () => { const i = this.fila.indexOf(item); if (i >= 0) this.fila.splice(i, 1); item.entrar(false); };
      const desistir = () => sair();
      const timer = setTimeout(sair, this.esperaMs);
      timer.unref?.();
      sinal?.addEventListener("abort", desistir, { once: true });
      this.fila.push(item);
    });
  }

  liberar() {
    const proximo = this.fila.shift();
    // A vaga passa direto para quem espera (o contador de ativos não muda).
    if (proximo) proximo.entrar(true);
    else this.ativosAgora = Math.max(0, this.ativosAgora - 1);
  }
}
