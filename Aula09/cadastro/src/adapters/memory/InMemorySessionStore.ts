import type { Clock } from '../../application/ports/Clock.js';
import type { SessionQueries } from '../../application/ports/SessionQueries.js';
import type { SessionData, SessionStore } from '../../application/ports/SessionStore.js';

type StoredSession = SessionData & { expiresAt: number };

/** Escrita e leitura da sessão em memória. Os testes usam o mesmo `Clock` do desafio. */
export class InMemorySessionStore implements SessionStore, SessionQueries {
  private readonly sessions = new Map<string, StoredSession>();

  constructor(private readonly clock: Clock) {}

  async save(token: string, user: SessionData, ttlSeconds: number): Promise<void> {
    this.sessions.set(token, {
      name: user.name,
      email: user.email,
      expiresAt: this.clock.now().getTime() + ttlSeconds * 1000,
    });
  }

  async findByToken(token: string): Promise<SessionData | undefined> {
    const session = this.sessions.get(token);
    if (!session) {
      return undefined;
    }
    if (this.clock.now().getTime() >= session.expiresAt) {
      return undefined;
    }
    return { name: session.name, email: session.email };
  }
}
