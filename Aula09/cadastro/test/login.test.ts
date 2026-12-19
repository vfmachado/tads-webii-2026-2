import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { RegisterUser } from '../src/application/commands/RegisterUser.js';
import { RequestLogin } from '../src/application/commands/RequestLogin.js';
import { VerifyLoginCode } from '../src/application/commands/VerifyLoginCode.js';
import { VerifyUser } from '../src/application/commands/VerifyUser.js';
import type { Clock } from '../src/application/ports/Clock.js';
import type { EmailSender } from '../src/application/ports/EmailSender.js';
import type { IdGenerator } from '../src/application/ports/IdGenerator.js';
import type { PasswordHasher } from '../src/application/ports/PasswordHasher.js';
import { GetCurrentUser } from '../src/application/queries/GetCurrentUser.js';
import { ListLoginAttempts } from '../src/application/queries/ListLoginAttempts.js';
import { InMemoryDatabase } from '../src/adapters/memory/InMemoryDatabase.js';
import { InMemoryLoginAttemptQueries } from '../src/adapters/memory/InMemoryLoginAttemptQueries.js';
import { InMemoryLoginAttemptRepository } from '../src/adapters/memory/InMemoryLoginAttemptRepository.js';
import { InMemorySessionStore } from '../src/adapters/memory/InMemorySessionStore.js';
import { InMemoryTwoFactorChallengeStore } from '../src/adapters/memory/InMemoryTwoFactorChallengeStore.js';
import { InMemoryUserRepository } from '../src/adapters/memory/InMemoryUserRepository.js';
import { createAuthRoutes, createMeRoutes } from '../src/adapters/http/authRoutes.js';
import { errorHandler } from '../src/adapters/http/errorHandler.js';
import { createUserRoutes } from '../src/adapters/http/userRoutes.js';
import { ListUsers } from '../src/application/queries/ListUsers.js';
import { InMemoryUserQueries } from '../src/adapters/memory/InMemoryUserQueries.js';
import { InvalidCredentialsError, InvalidLoginCodeError, TooManyLoginAttemptsError } from '../src/domain/errors.js';

const fixedCode = { generate: () => '123456' };
const PASSWORD = 'senha-secreta';

const fakeHasher: PasswordHasher = {
  async hash(plain: string) {
    return `hash:${plain}`;
  },
  async verify(plain: string, passwordHash: string) {
    return passwordHash === `hash:${plain}`;
  },
};

class SpyEmailSender implements EmailSender {
  loginCodes: { email: string; code: string }[] = [];
  async sendVerificationCode(): Promise<void> {}
  async sendLoginCode(to: { email: string }, code: string): Promise<void> {
    this.loginCodes.push({ email: to.email, code });
  }
}

class MutableClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return this.current;
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

function ids(): IdGenerator {
  let n = 0;
  return { generate: () => `id-${++n}` };
}

function setup() {
  const db = new InMemoryDatabase();
  const users = new InMemoryUserRepository(db);
  const email = new SpyEmailSender();
  const clock = new MutableClock(new Date('2026-12-02T12:00:00.000Z'));
  const challenges = new InMemoryTwoFactorChallengeStore(clock);
  const sessions = new InMemorySessionStore(clock);
  const attemptRepository = new InMemoryLoginAttemptRepository(db);
  const idGenerator = ids();
  return {
    email,
    clock,
    register: new RegisterUser(users, email, fixedCode, fakeHasher),
    verifyUser: new VerifyUser(users),
    listUsers: new ListUsers(new InMemoryUserQueries(db)),
    requestLogin: new RequestLogin(users, fakeHasher, fixedCode, idGenerator, challenges, email, attemptRepository, clock, {
      ttlSeconds: 60,
    }),
    verifyLogin: new VerifyLoginCode(challenges, sessions, idGenerator, attemptRepository, clock, {
      maxWrongAttempts: 5,
      sessionTtlSeconds: 1800,
    }),
    me: new GetCurrentUser(sessions),
    attempts: new ListLoginAttempts(new InMemoryLoginAttemptQueries(db)),
  };
}

async function registerVerified(ctx: ReturnType<typeof setup>, email = 'ana@ifrs.edu.br'): Promise<void> {
  await ctx.register.execute({ name: 'Ana', email, password: PASSWORD });
  await ctx.verifyUser.execute({ email, code: '123456' });
}

test('login com credenciais corretas envia o código e devolve challengeId', async () => {
  const ctx = setup();
  await registerVerified(ctx);

  const result = await ctx.requestLogin.execute({ email: 'Ana@ifrs.edu.br', password: PASSWORD });

  assert.deepEqual(result, { challengeId: 'id-1', expiresIn: 60 });
  assert.deepEqual(ctx.email.loginCodes, [{ email: 'ana@ifrs.edu.br', code: '123456' }]);
  const history = await ctx.attempts.execute({ page: 1, pageSize: 10 });
  assert.equal(history.items[0]?.status, 'CODE_SENT');
  assert.equal(JSON.stringify(history).includes('123456'), false);
  assert.equal(JSON.stringify(history).includes(PASSWORD), false);
});

test('e-mail inexistente, senha errada e conta não verificada devolvem a mesma resposta', async () => {
  const ctx = setup();
  await ctx.register.execute({ name: 'Ana', email: 'ana@ifrs.edu.br', password: PASSWORD });

  const missing = await rejection(ctx.requestLogin.execute({ email: 'ninguem@ifrs.edu.br', password: PASSWORD }));
  const wrong = await rejection(ctx.requestLogin.execute({ email: 'ana@ifrs.edu.br', password: 'outra-senha' }));
  const unverified = await rejection(ctx.requestLogin.execute({ email: 'ana@ifrs.edu.br', password: PASSWORD }));

  assert.ok(missing instanceof InvalidCredentialsError);
  assert.ok(wrong instanceof InvalidCredentialsError);
  assert.ok(unverified instanceof InvalidCredentialsError);
  assert.equal(missing.message, wrong.message);
  assert.equal(wrong.message, unverified.message);
  assert.equal(ctx.email.loginCodes.length, 0);
});

test('código correto devolve token e GET /me resolve o usuário', async () => {
  const ctx = setup();
  await registerVerified(ctx);
  const { challengeId } = await ctx.requestLogin.execute({ email: 'ana@ifrs.edu.br', password: PASSWORD });

  const session = await ctx.verifyLogin.execute({ challengeId, code: '123456' });

  assert.deepEqual(session, { token: 'id-2', expiresIn: 1800 });
  assert.deepEqual(await ctx.me.execute(session.token), { name: 'Ana', email: 'ana@ifrs.edu.br' });
  assert.equal(await ctx.me.execute('token-inexistente'), undefined);
});

test('código usado depois de 60 segundos é rejeitado com relógio falso', async () => {
  const ctx = setup();
  await registerVerified(ctx);
  const { challengeId } = await ctx.requestLogin.execute({ email: 'ana@ifrs.edu.br', password: PASSWORD });
  ctx.clock.advance(61_000);

  await assert.rejects(ctx.verifyLogin.execute({ challengeId, code: '123456' }), InvalidLoginCodeError);
  const history = await ctx.attempts.execute({ email: 'ana@ifrs.edu.br', status: 'EXPIRED', page: 1, pageSize: 10 });
  assert.equal(history.total, 1);
});

test('o mesmo código não funciona duas vezes', async () => {
  const ctx = setup();
  await registerVerified(ctx);
  const { challengeId } = await ctx.requestLogin.execute({ email: 'ana@ifrs.edu.br', password: PASSWORD });

  await ctx.verifyLogin.execute({ challengeId, code: '123456' });
  await assert.rejects(ctx.verifyLogin.execute({ challengeId, code: '123456' }), InvalidLoginCodeError);
});

test('a 6ª tentativa errada bloqueia o desafio', async () => {
  const ctx = setup();
  await registerVerified(ctx);
  const { challengeId } = await ctx.requestLogin.execute({ email: 'ana@ifrs.edu.br', password: PASSWORD });

  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(ctx.verifyLogin.execute({ challengeId, code: '000000' }), InvalidLoginCodeError);
  }
  await assert.rejects(ctx.verifyLogin.execute({ challengeId, code: '000000' }), TooManyLoginAttemptsError);
  await assert.rejects(ctx.verifyLogin.execute({ challengeId, code: '123456' }), InvalidLoginCodeError);

  const blocked = await ctx.attempts.execute({ status: 'BLOCKED', page: 1, pageSize: 10 });
  assert.equal(blocked.total, 1);
  assert.equal(JSON.stringify(blocked).includes('000000'), false);
});

test('formato inválido responde 400 e não chama o caso de uso', async () => {
  const called = { login: false, verify: false, attempts: false };
  const requestLogin = {
    async execute() {
      called.login = true;
      return { challengeId: 'x', expiresIn: 60 };
    },
  } as unknown as RequestLogin;
  const verifyLoginCode = {
    async execute() {
      called.verify = true;
      return { token: 't', expiresIn: 1800 };
    },
  } as unknown as VerifyLoginCode;
  const listLoginAttempts = {
    async execute() {
      called.attempts = true;
      return { items: [], total: 0, page: 1, pageSize: 10 };
    },
  } as unknown as ListLoginAttempts;

  const app = express();
  app.use(express.json());
  app.use('/auth', createAuthRoutes({ requestLogin, verifyLoginCode, listLoginAttempts }));
  app.use(errorHandler);
  const { server, port } = await listen(app);

  try {
    const login = await fetch(`http://127.0.0.1:${port}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nao-e-email', password: 'senha1234' }),
    });
    const verify = await fetch(`http://127.0.0.1:${port}/auth/2fa/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: 'abc', code: 'abcdef' }),
    });
    const attempts = await fetch(`http://127.0.0.1:${port}/auth/attempts?pageSize=1000`);

    assert.equal(login.status, 400);
    assert.equal(verify.status, 400);
    assert.equal(attempts.status, 400);
    assert.deepEqual(called, { login: false, verify: false, attempts: false });
  } finally {
    await close(server);
  }
});

test('GET /me pela rota devolve o usuário com o token e 401 sem ele', async () => {
  const ctx = setup();
  await registerVerified(ctx);
  const app = express();
  app.use(express.json());
  app.use('/users', createUserRoutes({ registerUser: ctx.register, verifyUser: ctx.verifyUser, listUsers: ctx.listUsers }));
  app.use('/auth', createAuthRoutes({
    requestLogin: ctx.requestLogin,
    verifyLoginCode: ctx.verifyLogin,
    listLoginAttempts: ctx.attempts,
  }));
  app.use('/me', createMeRoutes(ctx.me));
  app.use(errorHandler);
  const { server, port } = await listen(app);

  try {
    const base = `http://127.0.0.1:${port}`;
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ana@ifrs.edu.br', password: PASSWORD }),
    });
    assert.equal(login.status, 200);
    const loginBody = (await login.json()) as { challengeId: string };
    assert.equal(JSON.stringify(loginBody).includes('123456'), false);
    const { challengeId } = loginBody;

    const verified = await fetch(`${base}/auth/2fa/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId, code: '123456' }),
    });
    assert.equal(verified.status, 200);
    const { token } = (await verified.json()) as { token: string };

    const me = await fetch(`${base}/me`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), { name: 'Ana', email: 'ana@ifrs.edu.br' });

    const anonymous = await fetch(`${base}/me`);
    assert.equal(anonymous.status, 401);

    const wrongPassword = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ninguem@ifrs.edu.br', password: 'outra-senha-123' }),
    });
    const badPassword = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ana@ifrs.edu.br', password: 'outra-senha-123' }),
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal(badPassword.status, 401);
    assert.deepEqual(await wrongPassword.json(), await badPassword.json());
  } finally {
    await close(server);
  }
});

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof Error);
    return err;
  }
  throw new Error('a operação deveria ter falhado');
}

function listen(app: express.Express): Promise<{ server: Server; port: number }> {
  const server = app.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => {
    const address = server.address() as AddressInfo;
    return { server, port: address.port };
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}
