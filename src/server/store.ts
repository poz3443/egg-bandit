import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { ActionRequest, ActionResponse } from '../shared/contracts.js';
import { applyAction, GameError, hashSeed, newSession, publicSnapshot, type PrivateSession } from './engine.js';

export class SessionStore {
  private db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS actions (
        session_id TEXT NOT NULL, request_id TEXT NOT NULL, request TEXT NOT NULL, response TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(session_id, request_id));`);
  }
  create() {
    const token = randomBytes(32).toString('hex'), session = newSession();
    this.db.prepare('INSERT INTO sessions VALUES (?, ?)').run(hashSeed(token), JSON.stringify(session));
    return { token, snapshot: publicSnapshot(session) };
  }
  private load(token: string): PrivateSession {
    const row = this.db.prepare('SELECT state FROM sessions WHERE id = ?').get(hashSeed(token));
    if (!row) throw new GameError('Session expired. Reload to start a demo session.', 401);
    return JSON.parse(row.state as string) as PrivateSession;
  }
  snapshot(token: string) { return publicSnapshot(this.load(token)); }
  act(token: string, request: ActionRequest): ActionResponse {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const id = hashSeed(token), serialized = JSON.stringify(request);
      const existing = this.db.prepare('SELECT request, response FROM actions WHERE session_id = ? AND request_id = ?').get(id, request.requestId);
      let response: ActionResponse;
      if (existing) {
        if (existing.request !== serialized) throw new GameError('Request ID was already used for another action.');
        response = JSON.parse(existing.response as string) as ActionResponse;
      } else {
        const session = this.load(token);
        if (session.snapshot.revision !== request.revision) throw new GameError('The game changed in another tab. Reload to resume.');
        response = applyAction(session, request.action);
        this.db.prepare('UPDATE sessions SET state = ? WHERE id = ?').run(JSON.stringify(session), id);
        this.db.prepare('INSERT INTO actions (session_id, request_id, request, response) VALUES (?, ?, ?, ?)')
          .run(id, request.requestId, serialized, JSON.stringify(response));
      }
      this.db.exec('COMMIT');
      return response;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close() { this.db.close(); }
}
