/**
 * Duas verificações simultâneas do mesmo código contra o Redis real.
 * O `GETDEL` entrega o valor para uma só: a outra não recebe token.
 *
 * Pré-requisito: `docker compose up -d` (Redis em localhost:6379).
 * Uso: `npx tsx scripts/race-2fa.ts`
 *
 * A URL fica fixa de propósito: quem lê `process.env` é só `src/index.ts`.
 */
import { randomUUID } from 'node:crypto';
import { VerifyLoginCode } from '../src/application/commands/VerifyLoginCode.js';
import { InMemoryDatabase } from '../src/adapters/memory/InMemoryDatabase.js';
import { InMemoryLoginAttemptRepository } from '../src/adapters/memory/InMemoryLoginAttemptRepository.js';
import { RandomIdGenerator } from '../src/adapters/id/RandomIdGenerator.js';
import { connectRedis } from '../src/adapters/redis/redisClient.js';
import { RedisSessionStore } from '../src/adapters/redis/RedisSessionStore.js';
import { RedisTwoFactorChallengeStore } from '../src/adapters/redis/RedisTwoFactorChallengeStore.js';
import { SystemClock } from '../src/adapters/time/SystemClock.js';

const redisUrl = 'redis://localhost:6379';
const code = '123456';
const challengeId = `race-${randomUUID()}`;

const redis = await connectRedis(redisUrl);
const challenges = new RedisTwoFactorChallengeStore(redis);
const sessions = new RedisSessionStore(redis);
const verify = new VerifyLoginCode(
  challenges,
  sessions,
  new RandomIdGenerator(),
  new InMemoryLoginAttemptRepository(new InMemoryDatabase()),
  new SystemClock(),
  { maxWrongAttempts: 5, sessionTtlSeconds: 1800 },
);

await challenges.save({
  id: challengeId,
  email: 'ana@ifrs.edu.br',
  name: 'Ana',
  code,
  ttlSeconds: 60,
});

const results = await Promise.allSettled([
  verify.execute({ challengeId, code }),
  verify.execute({ challengeId, code }),
]);

const tokens = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value.token] : []));
for (const result of results) {
  if (result.status === 'fulfilled') {
    console.log(`token: ${result.value.token}`);
  } else {
    const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
    console.log(`rejeitada: ${message}`);
  }
}

await redis.quit();

if (tokens.length !== 1) {
  console.error(`Esperado exatamente 1 token, recebeu ${tokens.length}.`);
  process.exit(1);
}

console.log('Só uma verificação simultânea recebeu token.');
