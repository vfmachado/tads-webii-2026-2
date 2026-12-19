import type {
  ChallengeVerification,
  TwoFactorChallenge,
  TwoFactorChallengeStore,
} from '../../application/ports/TwoFactorChallengeStore.js';
import type { RedisClient } from './redisClient.js';

type StoredChallenge = {
  email: string;
  name: string;
  code: string;
};

/**
 * HEXAGONAL: adaptador Redis do desafio.
 *
 * `SET` com `EX` faz o código sumir sozinho aos 60s. O acerto usa `GETDEL`:
 * as duas verificações simultâneas não podem as duas receber o valor.
 * O erro usa `INCR` numa chave com o mesmo prazo do desafio. Não há
 * `try/catch` que deixe entrar sem o Redis — se ele cair, o erro sobe.
 */
export class RedisTwoFactorChallengeStore implements TwoFactorChallengeStore {
  constructor(private readonly redis: RedisClient) {}

  async save(challenge: TwoFactorChallenge): Promise<void> {
    const payload: StoredChallenge = {
      email: challenge.email,
      name: challenge.name,
      code: challenge.code,
    };
    await this.redis.set(this.challengeKey(challenge.id), JSON.stringify(payload), {
      expiration: { type: 'EX', value: challenge.ttlSeconds },
    });
  }

  async verify(id: string, code: string, maxWrongAttempts: number): Promise<ChallengeVerification> {
    const key = this.challengeKey(id);
    const raw = await this.redis.get(key);
    if (!raw) {
      return { result: 'missing' };
    }
    const current = parseChallenge(raw);
    if (current.code !== code) {
      const attemptsKey = this.attemptsKey(id);
      const count = await this.redis.incr(attemptsKey);
      if (count === 1) {
        const ttl = await this.redis.ttl(key);
        if (ttl > 0) {
          await this.redis.expire(attemptsKey, ttl);
        }
      }
      if (count > maxWrongAttempts) {
        await this.redis.del(key);
        await this.redis.del(attemptsKey);
        return { result: 'blocked', email: current.email };
      }
      return { result: 'invalid', email: current.email };
    }

    const consumed = await this.redis.getDel(key);
    if (!consumed) {
      return { result: 'missing' };
    }
    const winner = parseChallenge(consumed);
    if (winner.code !== code) {
      return { result: 'missing' };
    }
    await this.redis.del(this.attemptsKey(id));
    return { result: 'success', email: winner.email, name: winner.name };
  }

  private challengeKey(id: string): string {
    return `2fa:${id}`;
  }

  private attemptsKey(id: string): string {
    return `2fa:${id}:attempts`;
  }
}

function parseChallenge(raw: string): StoredChallenge {
  const data: unknown = JSON.parse(raw);
  if (!isStoredChallenge(data)) {
    throw new Error('Desafio de login ilegível');
  }
  return data;
}

function isStoredChallenge(data: unknown): data is StoredChallenge {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return typeof record.email === 'string' && typeof record.name === 'string' && typeof record.code === 'string';
}
