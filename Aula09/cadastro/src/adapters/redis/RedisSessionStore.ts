import type { SessionQueries } from '../../application/ports/SessionQueries.js';
import type { SessionData, SessionStore } from '../../application/ports/SessionStore.js';
import type { RedisClient } from './redisClient.js';

/** Sessão `session:<token>` com TTL. O prazo é do Redis; leitura não renova a chave. */
export class RedisSessionStore implements SessionStore, SessionQueries {
  constructor(private readonly redis: RedisClient) {}

  async save(token: string, user: SessionData, ttlSeconds: number): Promise<void> {
    await this.redis.set(this.key(token), JSON.stringify({ name: user.name, email: user.email }), {
      expiration: { type: 'EX', value: ttlSeconds },
    });
  }

  async findByToken(token: string): Promise<SessionData | undefined> {
    const raw = await this.redis.get(this.key(token));
    if (!raw) {
      return undefined;
    }
    const data: unknown = JSON.parse(raw);
    if (!isSession(data)) {
      throw new Error('Sessão ilegível');
    }
    return { name: data.name, email: data.email };
  }

  private key(token: string): string {
    return `session:${token}`;
  }
}

function isSession(data: unknown): data is SessionData {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return typeof record.name === 'string' && typeof record.email === 'string';
}
