import { responseSchema, type Action, type ActionResponse, type Snapshot } from '../shared/contracts.js';

export class GameClient {
  state!: Snapshot;
  busy = false;
  private flight: ActionResponse | null = null;
  private autoCashOut: number | null = null;
  get locked() { return this.busy || this.flight !== null; }
  async connect() { this.state = (await this.post('/api/session', {})).snapshot; }
  private async post(path: string, body: unknown): Promise<ActionResponse> {
    // Mutations are not blindly retried. If a response is lost, reload resumes persisted state.
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12_000) });
    const value: unknown = await response.json();
    if (!response.ok) throw new Error(typeof value === 'object' && value && 'error' in value ? String(value.error) : 'Connection failed. Reload to resume.');
    return responseSchema.parse(value);
  }
  async action(action: Action, defer = false) {
    if (this.busy || this.flight) throw new Error('An action is already pending.');
    this.busy = true;
    try {
      const result = await this.post('/api/action', { requestId: crypto.randomUUID(), revision: this.state.revision, action });
      if (defer) this.flight = result; else this.state = result.snapshot;
      return result;
    } finally { this.busy = false; }
  }
  async startRound(bet: number) { await this.action({ type: 'start', bet }); return true; }
  async revealNextEgg() { await this.action({ type: 'reveal' }); return this.state.reveal; }
  async launchRevealed() { return (await this.action({ type: 'attempt' }, true)).attempt!; }
  resolveEgg() {
    if (!this.flight) return null;
    this.state = this.flight.snapshot; this.flight = null;
    return this.state.lastResult ?? { type: 'catch' as const };
  }
  async cashOut() { await this.action({ type: 'cashout' }); return this.state.lastResult; }
  async returnToIdle() { await this.action({ type: 'idle' }); }
  async resetBalance() { await this.action({ type: 'reset' }); }
  async rotate(clientSeed: string) { await this.action({ type: 'rotate', clientSeed }); }
  potentialReturn() { return this.state.level === 0 ? 0 : Math.round((this.state.bet * this.state.multiplier + Number.EPSILON) * 100) / 100; }
  setAutoCashOut(value: number | null) { this.autoCashOut = value && value > 1 ? value : null; }
  shouldAutoCashOut() { return this.state.phase === 'REVEAL' && this.state.level > 0 && this.autoCashOut !== null && this.state.multiplier >= this.autoCashOut; }
}
