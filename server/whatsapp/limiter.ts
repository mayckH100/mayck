/**
 * 2.5.0 — fila de envio do WhatsApp por QR Code com proteção contra bloqueio do número:
 *  - UMA mensagem por vez, com espera ALEATÓRIA entre uma e outra (padrão 3 a 8 s; a primeira depois de um
 *    tempo parado sai na hora, porque a espera conta a partir do envio anterior);
 *  - no máximo N mensagens por hora (janela deslizante de 60 min; N configurável no Master, padrão 60).
 *    Atingido o limite, o envio é RECUSADO na hora (RateLimitError) — quem chamou cai no e-mail / pula —
 *    em vez de ficar uma hora na fila;
 *  - prioridade: códigos de confirmação (alguém esperando na tela) passam na frente dos alertas.
 * Relógio, espera e sorteio são injetáveis (testes sem esperar de verdade).
 */
export class RateLimitError extends Error {
  constructor(public maxPerHour: number) {
    super(`Limite de ${maxPerHour} mensagens por hora do WhatsApp atingido. Tente mais tarde.`);
  }
}

export type Priority = 'alta' | 'normal';
interface Job { run: () => Promise<unknown>; resolve: (v: any) => void; reject: (e: unknown) => void; priority: Priority }

export interface LimiterOptions {
  minDelayMs: () => number;
  maxDelayMs: () => number;
  maxPerHour: () => number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const HOUR = 3600_000;

export class SendLimiter {
  private queue: Job[] = [];
  private sentAt: number[] = [];
  private nextAllowedAt = 0;
  private running = false;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private random: () => number;

  constructor(private o: LimiterOptions) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = o.random ?? Math.random;
  }

  /** Espera sorteada entre o mínimo e o máximo (inclusive). */
  nextDelay(): number {
    const min = Math.max(0, this.o.minDelayMs());
    const max = Math.max(min, this.o.maxDelayMs());
    return Math.round(min + this.random() * (max - min));
  }

  private prune() {
    const cut = this.now() - HOUR;
    while (this.sentAt.length && this.sentAt[0] <= cut) this.sentAt.shift();
  }

  stats() {
    this.prune();
    return { sentLastHour: this.sentAt.length, maxPerHour: this.o.maxPerHour(), queued: this.queue.length };
  }

  /** Ainda cabe uma mensagem nesta hora (contando as que já estão na fila)? */
  hasBudget(): boolean {
    this.prune();
    return this.sentAt.length + this.queue.length < this.o.maxPerHour();
  }

  schedule<T>(run: () => Promise<T>, priority: Priority = 'normal'): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job: Job = { run, resolve, reject, priority };
      if (priority === 'alta') {
        const i = this.queue.findIndex((j) => j.priority !== 'alta');
        if (i === -1) this.queue.push(job); else this.queue.splice(i, 0, job);
      } else this.queue.push(job);
      void this.pump();
    });
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const wait = this.nextAllowedAt - this.now();
        if (wait > 0) await this.sleep(wait);
        const job = this.queue.shift()!;
        this.prune();
        const max = this.o.maxPerHour();
        if (this.sentAt.length >= max) { job.reject(new RateLimitError(max)); continue; }
        this.sentAt.push(this.now());
        try { job.resolve(await job.run()); } catch (e) { job.reject(e); }
        this.nextAllowedAt = this.now() + this.nextDelay();
      }
    } finally {
      this.running = false;
    }
  }

  /** Somente testes. */
  resetForTests() { this.queue = []; this.sentAt = []; this.nextAllowedAt = 0; }
}
