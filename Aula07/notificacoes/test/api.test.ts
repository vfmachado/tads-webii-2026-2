import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const databaseUrl = `file:${path.join(mkdtempSync(path.join(tmpdir(), 'notif-')), 'test.db').replace(/\\/g, '/')}`;

process.env.DATABASE_URL = databaseUrl;
process.env.SMS_FAILURE_RATE = '0';
process.env.EMAIL_TRANSPORT = 'console';
process.env.REPOSITORY = 'prisma';

execFileSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
  cwd: root,
  env: process.env,
  stdio: 'pipe',
});

const { createApp } = await import('../src/index.ts');

async function listen(app: Express) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { server, base: `http://127.0.0.1:${port}` };
}

async function close(server: Server) {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
}

async function api(base: string, method: string, pathname: string, body?: unknown) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> & unknown[] : null };
}

describe('API', { timeout: 60_000 }, () => {
  let server: Server;
  let base: string;

  before(async () => {
    ({ server, base } = await listen(await createApp()));
  });

  after(async () => {
    await close(server);
  });

  it('valida contato', async () => {
    assert.deepEqual((await api(base, 'POST', '/contacts', {})).body, { error: 'name é obrigatório (mínimo 2 caracteres)' });
    assert.equal((await api(base, 'POST', '/contacts', { name: 'Ana', email: 'nao' })).status, 400);
    assert.equal((await api(base, 'POST', '/contacts', { name: 'Ana' })).body.error, 'informe ao menos email ou phone');

    const optOut = await api(base, 'POST', '/contacts', { name: 'Ana', email: 'ana@ifrs.edu.br', optOut: ['pombo'] });
    assert.equal(optOut.status, 400);
    assert.match(String(optOut.body.error), /optOut deve ser uma lista com:/);
    assert.match(String(optOut.body.error), /fake/);
    assert.match(String(optOut.body.error), /sms/);
    assert.match(String(optOut.body.error), /email/);
  });

  it('cria contato com nome aparado e optOut em array', async () => {
    const created = await api(base, 'POST', '/contacts', {
      name: '  Ana  ',
      email: 'ana@ifrs.edu.br',
      phone: '+5551999998888',
      optOut: ['sms'],
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Ana');
    assert.deepEqual(created.body.optOut, ['sms']);

    const missing = await api(base, 'GET', '/contacts/999999');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'contato não encontrado');
  });

  it('recusa canal desconhecido antes do contato e exige os campos do envio', async () => {
    const missing = await api(base, 'POST', '/notifications', { contactId: 1, channels: [] });
    assert.equal(missing.body.error, 'contactId, channels (lista) e message são obrigatórios');

    const unknown = await api(base, 'POST', '/notifications', { contactId: 999999, channels: ['pombo'], message: 'oi' });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error, 'canal desconhecido: pombo');

    const absent = await api(base, 'POST', '/notifications', { contactId: 999999, channels: ['fake'], message: 'oi' });
    assert.equal(absent.status, 404);
  });

  it('envia fake e e-mail, deduplica e guarda a inbox', async () => {
    const contact = await api(base, 'POST', '/contacts', { name: 'Caio', email: 'caio@ifrs.edu.br', phone: '+5551988887777' });
    const sent = await api(base, 'POST', '/notifications', {
      contactId: contact.body.id,
      channels: ['fake', 'fake', 'email'],
      subject: 'Matrícula',
      message: 'Sua matrícula foi confirmada',
    });
    assert.equal(sent.status, 201);
    const rows = sent.body as unknown as Array<Record<string, unknown>>;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].status, 'SENT');
    assert.match(String(rows[0].providerId), /^fake-[0-9a-f-]{36}$/i);
    assert.match(String(rows[1].providerId), /^<[0-9a-f-]{36}@notificacoes\.local>$/i);

    const inbox = await api(base, 'GET', `/fake-inbox/${contact.body.id}`);
    assert.equal((inbox.body as unknown[]).length, 1);
  });

  it('grava recusa de canal como FAILED com attempts 0 e responde 201', async () => {
    const contact = await api(base, 'POST', '/contacts', { name: 'Beto', email: 'beto@ifrs.edu.br', optOut: ['sms'] });
    const sent = await api(base, 'POST', '/notifications', { contactId: contact.body.id, channels: ['sms'], message: 'oi' });
    assert.equal(sent.status, 201);
    const row = (sent.body as unknown as Array<Record<string, unknown>>)[0];
    assert.equal(row.status, 'FAILED');
    assert.equal(row.attempts, 0);
    assert.equal(row.lastError, 'contato optou por não receber sms');
    assert.equal(row.providerId, null);
  });

  it('aplica o limite usando o tamanho da lista antes de deduplicar', async () => {
    const contact = await api(base, 'POST', '/contacts', { name: 'Heitor', email: 'h@ifrs.edu.br' });
    const blocked = await api(base, 'POST', '/notifications', {
      contactId: contact.body.id,
      channels: ['fake', 'fake', 'fake', 'fake', 'fake', 'fake'],
      message: 'lote',
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'limite de 5 notificações por minuto para este contato');
  });

  it('devolve o contato embutido com optOut em string e filtra status em maiúsculas', async () => {
    const contact = await api(base, 'POST', '/contacts', { name: 'Gil', email: 'gil@ifrs.edu.br', optOut: ['sms'] });
    const failed = await api(base, 'POST', '/notifications', {
      contactId: contact.body.id,
      channels: ['email'],
      message: 'sem assunto',
    });
    const row = (failed.body as unknown as Array<Record<string, unknown>>)[0];
    assert.equal(row.lastError, 'email exige subject');

    const byStatus = await api(base, 'GET', '/notifications?status=failed');
    assert.ok((byStatus.body as Array<{ id: number }>).some((item) => item.id === row.id));

    const detail = await api(base, 'GET', `/notifications/${row.id}`);
    assert.equal((detail.body.contact as { optOut: string }).optOut, 'sms');

    const again = await api(base, 'POST', `/notifications/${row.id}/retry`);
    assert.equal(again.status, 200);
    assert.equal(again.body.status, 'SENT');
    assert.equal(again.body.attempts, 1);
  });

  it('não reenvia o que já foi enviado e não grava o 422', async () => {
    const contact = await api(base, 'POST', '/contacts', { name: 'Ivo', email: 'ivo@ifrs.edu.br', phone: '+5551977776666' });
    const sent = await api(base, 'POST', '/notifications', { contactId: contact.body.id, channels: ['fake'], message: 'ok' });
    const row = (sent.body as unknown as Array<{ id: number }>)[0];
    const retry = await api(base, 'POST', `/notifications/${row.id}/retry`);
    assert.equal(retry.status, 409);
    assert.equal(retry.body.error, 'notificação já foi enviada');

    const longSms = await api(base, 'POST', '/notifications', {
      contactId: contact.body.id,
      channels: ['sms'],
      message: 'y'.repeat(161),
    });
    const failed = (longSms.body as unknown as Array<Record<string, unknown>>)[0];
    assert.equal(failed.lastError, 'mensagem de SMS não pode passar de 160 caracteres');
    const delivered = await api(base, 'POST', `/notifications/${failed.id}/retry`);
    assert.equal(delivered.status, 200);
    assert.equal(delivered.body.status, 'SENT');

    const opted = await api(base, 'POST', '/contacts', { name: 'Kim', email: 'kim@ifrs.edu.br', optOut: ['sms'] });
    const blocked = await api(base, 'POST', '/notifications', { contactId: opted.body.id, channels: ['sms'], message: 'nao' });
    const id = (blocked.body as unknown as Array<{ id: number }>)[0].id;
    const refused = await api(base, 'POST', `/notifications/${id}/retry`);
    assert.equal(refused.status, 422);
    assert.equal(refused.body.error, 'contato optou por não receber sms');
    const detail = await api(base, 'GET', `/notifications/${id}`);
    assert.equal(detail.body.attempts, 0);
  });
});

describe('SMS sempre falha', { timeout: 60_000 }, () => {
  let server: Server;
  let base: string;

  before(async () => {
    process.env.SMS_FAILURE_RATE = '1';
    ({ server, base } = await listen(await createApp()));
  });

  after(async () => {
    await close(server);
  });

  it('mantém 201 no envio, responde 502 no retry e trava na terceira tentativa', async () => {
    const contact = await api(base, 'POST', '/contacts', { name: 'Mia', phone: '+5551933332222' });
    const sent = await api(base, 'POST', '/notifications', { contactId: contact.body.id, channels: ['sms'], message: 'falha' });
    const row = (sent.body as unknown as Array<Record<string, unknown>>)[0];
    assert.equal(sent.status, 201);
    assert.equal(row.status, 'FAILED');
    assert.equal(row.attempts, 1);
    assert.equal(row.lastError, 'operadora de SMS indisponível');

    const second = await api(base, 'POST', `/notifications/${row.id}/retry`);
    assert.equal(second.status, 502);
    assert.equal(second.body.attempts, 2);
    assert.equal(second.body.error, undefined);

    const third = await api(base, 'POST', `/notifications/${row.id}/retry`);
    assert.equal(third.body.attempts, 3);

    const fourth = await api(base, 'POST', `/notifications/${row.id}/retry`);
    assert.equal(fourth.status, 409);
    assert.equal(fourth.body.error, 'número máximo de tentativas (3) atingido');
  });
});
