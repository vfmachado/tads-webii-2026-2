import 'dotenv/config';
import express from 'express';
import { z } from 'zod';
import type { EmailSender } from './application/ports/EmailSender.js';
import { RegisterUser } from './application/commands/RegisterUser.js';
import { RequestLogin } from './application/commands/RequestLogin.js';
import { VerifyLoginCode } from './application/commands/VerifyLoginCode.js';
import { VerifyUser } from './application/commands/VerifyUser.js';
import { GetCurrentUser } from './application/queries/GetCurrentUser.js';
import { ListLoginAttempts } from './application/queries/ListLoginAttempts.js';
import { ListUsers } from './application/queries/ListUsers.js';
import { RandomCodeGenerator } from './adapters/code/RandomCodeGenerator.js';
import { BcryptPasswordHasher } from './adapters/crypto/BcryptPasswordHasher.js';
import { ConsoleEmailSender } from './adapters/email/ConsoleEmailSender.js';
import { NodemailerEmailSender } from './adapters/email/NodemailerEmailSender.js';
import { createAuthRoutes, createMeRoutes } from './adapters/http/authRoutes.js';
import { errorHandler } from './adapters/http/errorHandler.js';
import { createUserRoutes } from './adapters/http/userRoutes.js';
import { RandomIdGenerator } from './adapters/id/RandomIdGenerator.js';
import { InMemoryDatabase } from './adapters/memory/InMemoryDatabase.js';
import { InMemoryLoginAttemptQueries } from './adapters/memory/InMemoryLoginAttemptQueries.js';
import { InMemoryLoginAttemptRepository } from './adapters/memory/InMemoryLoginAttemptRepository.js';
import { InMemoryUserQueries } from './adapters/memory/InMemoryUserQueries.js';
import { InMemoryUserRepository } from './adapters/memory/InMemoryUserRepository.js';
import { connectRedis } from './adapters/redis/redisClient.js';
import { RedisSessionStore } from './adapters/redis/RedisSessionStore.js';
import { RedisTwoFactorChallengeStore } from './adapters/redis/RedisTwoFactorChallengeStore.js';
import { SystemClock } from './adapters/time/SystemClock.js';
import { loadConfig, type AppConfig } from './config.js';

/**
 * HEXAGONAL: COMPOSITION ROOT. É o único arquivo que:
 *   1. lê `process.env` (validado pelo Zod em `config.ts`);
 *   2. conhece os adaptadores concretos (incluindo o cliente do Redis);
 *   3. conecta adaptadores -> portas -> casos de uso -> HTTP.
 *
 * A escolha da estratégia de e-mail acontece em `createEmailSender()`:
 * trocar `EMAIL_STRATEGY` no `.env` muda o comportamento da aplicação
 * sem alterar uma linha do domínio nem dos casos de uso.
 */

// Mensagens de validação do Zod em português (vale para toda a aplicação).
z.config(z.locales.pt());

const config = loadConfig(process.env);

function createEmailSender(email: AppConfig['email']): EmailSender {
  if (email.strategy === 'nodemailer') {
    return new NodemailerEmailSender(email.smtp);
  }
  return new ConsoleEmailSender();
}

async function main(): Promise<void> {
  const redis = await connectRedis(config.redisUrl);

  // --- adaptadores secundários ---
  // CQRS: escrita e leitura têm portas e adaptadores próprios, mas
  // compartilham o mesmo armazenamento. Desafio e sessão ficam no Redis;
  // usuários e histórico ficam no banco em memória.
  const db = new InMemoryDatabase();
  const userRepository = new InMemoryUserRepository(db);
  const userQueries = new InMemoryUserQueries(db);
  const emailSender = createEmailSender(config.email);
  const codeGenerator = new RandomCodeGenerator();
  const hasher = new BcryptPasswordHasher();
  const clock = new SystemClock();
  const ids = new RandomIdGenerator();
  const challenges = new RedisTwoFactorChallengeStore(redis);
  const sessions = new RedisSessionStore(redis);
  const loginAttempts = new InMemoryLoginAttemptRepository(db);
  const loginAttemptQueries = new InMemoryLoginAttemptQueries(db);

  // --- commands (escrita) e queries (leitura): recebem só interfaces ---
  const registerUser = new RegisterUser(userRepository, emailSender, codeGenerator, hasher);
  const verifyUser = new VerifyUser(userRepository);
  const listUsers = new ListUsers(userQueries);
  const requestLogin = new RequestLogin(
    userRepository,
    hasher,
    codeGenerator,
    ids,
    challenges,
    emailSender,
    loginAttempts,
    clock,
    { ttlSeconds: config.twoFactorTtlSeconds },
  );
  const verifyLoginCode = new VerifyLoginCode(challenges, sessions, ids, loginAttempts, clock, {
    maxWrongAttempts: config.maxCodeAttempts,
    sessionTtlSeconds: config.sessionTtlSeconds,
  });
  const getCurrentUser = new GetCurrentUser(sessions);
  const listLoginAttempts = new ListLoginAttempts(loginAttemptQueries);

  // --- adaptador primário HTTP ---
  const app = express();
  app.use(express.json());
  app.use('/users', createUserRoutes({ registerUser, verifyUser, listUsers }));
  app.use('/auth', createAuthRoutes({ requestLogin, verifyLoginCode, listLoginAttempts }));
  app.use('/me', createMeRoutes(getCurrentUser));
  app.use(errorHandler);

  app.listen(config.port, () => {
    console.log(`Cadastro rodando em http://localhost:${config.port} (e-mail: ${emailSender.constructor.name})`);
  });
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
