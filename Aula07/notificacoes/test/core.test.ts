import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contact, DomainError, exceedsRateLimit, Notification } from '../src/domain.ts';
import type { Clock, Delivery } from '../src/ports.ts';
import { CreateContact, RetryNotification, SendNotification } from '../src/useCases.ts';
import { coreChannelPolicies, EtherealEmailSender, StaticChannelCatalog, whatsappPolicy } from '../src/adapters/channels.ts';
import { InMemoryContactRepository, InMemoryNotificationRepository } from '../src/adapters/persistence.ts';
import { compose, type AppConfig } from '../src/compose.ts';
import { runCli } from '../src/cli.ts';

const channels = ['fake', 'sms', 'email', 'whatsapp'];

describe('domínio', () => {
  it('apara o nome e recusa contato inválido', () => {
    const draft = Contact.draftFrom({ name: '  Ana  ', email: 'ana@ifrs.edu.br', phone: '+5551999998888', optOut: ['sms'] }, channels);
    assert.equal(draft.name, 'Ana');
    assert.throws(() => Contact.draftFrom({ name: 'A', email: 'a@b.co' }, channels), DomainError);
    assert.throws(() => Contact.draftFrom({ name: 'Ana', email: 'a@b.co', optOut: ['pombo'] }, channels), /optOut deve ser uma lista com/);
    assert.equal(exceedsRateLimit(0, 6), true);
    assert.equal(exceedsRateLimit(4, 1), false);
    const sent = Notification.rehydrate({
      id: 1, contactId: 1, channel: 'sms', subject: null, message: 'oi', status: 'SENT',
      attempts: 1, lastError: null, providerId: null, createdAt: new Date(), sentAt: new Date(),
    });
    assert.throws(() => sent.assertCanRetry(), /já foi enviada/);
  });
});

describe('casos de uso', () => {
  function harness() {
    let current = new Date('2026-01-01T12:00:00.000Z');
    const clock: Clock & { advance(ms: number): void } = {
      now: () => new Date(current),
      advance(ms: number) { current = new Date(current.getTime() + ms); },
    };
    const contacts = new InMemoryContactRepository();
    const notifications = new InMemoryNotificationRepository();
    const catalog = new StaticChannelCatalog([...coreChannelPolicies(), whatsappPolicy]);
    let failure: Error | null = null;
    const transport = {
      async deliver(input: Delivery) {
        if (failure) throw failure;
        return { providerId: `${input.channel}-fixo` };
      },
    };
    return {
      clock,
      notifications,
      failWith(error: Error | null) { failure = error; },
      create: new CreateContact(contacts, catalog, clock),
      send: new SendNotification(contacts, notifications, catalog, transport, clock),
      retry: new RetryNotification(contacts, notifications, catalog, transport, clock),
      contacts,
    };
  }

  it('recusa canal desconhecido antes de buscar o contato e deduplica a entrega', async () => {
    const app = harness();
    await assert.rejects(() => app.send.execute({ contactId: 999, channels: ['pombo'], message: 'oi' }), /canal desconhecido: pombo/);
    const contact = await app.create.execute({ name: 'Bia', email: 'bia@ifrs.edu.br' });
    const sent = await app.send.execute({ contactId: contact.id, channels: ['fake', 'fake'], message: 'uma' });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.providerId, 'fake-fixo');
  });

  it('grava a recusa no envio e só relança no retry', async () => {
    const app = harness();
    const contact = await app.create.execute({ name: 'Eva', email: 'eva@ifrs.edu.br', phone: '+5551988887777', optOut: ['sms'] });
    const blocked = await app.send.execute({ contactId: contact.id, channels: ['sms'], message: 'nao' });
    assert.equal(blocked[0]?.attempts, 0);
    await assert.rejects(() => app.retry.execute(blocked[0]!.id), (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.kind, 'unprocessable');
      return true;
    });
    assert.equal((await app.notifications.findById(blocked[0]!.id))?.attempts, 0);
  });

  it('entrega no retry o SMS longo e libera o limite quando o relógio anda', async () => {
    const app = harness();
    const contact = await app.create.execute({ name: 'Lia', email: 'lia@ifrs.edu.br', phone: '+5551977776666' });
    const longSms = await app.send.execute({ contactId: contact.id, channels: ['sms'], message: 'x'.repeat(161) });
    const retried = await app.retry.execute(longSms[0]!.id);
    assert.equal(retried.outcome, 'sent');
    assert.equal(retried.notification.attempts, 1);

    for (let i = 0; i < 4; i += 1) {
      await app.send.execute({ contactId: contact.id, channels: ['fake'], message: `n${i}` });
    }
    await assert.rejects(() => app.send.execute({ contactId: contact.id, channels: ['fake'], message: 'mais' }), DomainError);
    app.clock.advance(60_001);
    const again = await app.send.execute({ contactId: contact.id, channels: ['fake'], message: 'depois' });
    assert.equal(again[0]?.status, 'SENT');
  });

  it('devolve a falha do provedor sem lançar', async () => {
    const app = harness();
    const contact = await app.create.execute({ name: 'Mia', phone: '+5551933332222' });
    app.failWith(new Error('operadora de SMS indisponível'));
    const sent = await app.send.execute({ contactId: contact.id, channels: ['sms'], message: 'falha' });
    assert.equal(sent[0]?.attempts, 1);
    const second = await app.retry.execute(sent[0]!.id);
    assert.equal(second.outcome, 'provider_failed');
    assert.equal(second.notification.attempts, 2);
  });
});

describe('etapa 9', () => {
  const memory: AppConfig = {
    port: 0,
    repository: 'memory',
    smsFailureRate: 0,
    smsDelayMs: 0,
    emailDelayMs: 0,
    emailTransport: 'console',
  };

  let server: Server;
  let base: string;

  before(async () => {
    const { http } = await compose(memory);
    server = http.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    base = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('sobe sem banco e entrega whatsapp', async () => {
    const contact = await fetch(`${base}/contacts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ana', phone: '+5551999998888' }),
    });
    const created = await contact.json() as { id: number };
    const sent = await fetch(`${base}/notifications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contactId: created.id, channels: ['whatsapp'], message: 'oi' }),
    });
    const body = await sent.json() as Array<{ status: string; providerId: string }>;
    assert.equal(sent.status, 201);
    assert.equal(body[0].status, 'SENT');
    assert.match(body[0].providerId, /^whatsapp-[0-9a-f]{8}$/i);
  });

  it('o CLI reusa o caso de uso', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const databaseUrl = `file:${path.join(mkdtempSync(path.join(tmpdir(), 'notif-cli-')), 'test.db').replace(/\\/g, '/')}`;
    execFileSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: root,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
    const config: AppConfig = { ...memory, repository: 'prisma', databaseUrl };
    const seeded = await compose(config);
    const contact = await seeded.application.createContact.execute({ name: 'Beto', email: 'beto@ifrs.edu.br' });
    await seeded.shutdown();
    const code = await runCli(['node', 'cli', '--contactId', String(contact.id), '--channel', 'fake', '--message', 'via cli'], config);
    assert.equal(code, 0);
  });

  it('o Ethereal só adapta o correio, sem rede', async () => {
    const sender = new EtherealEmailSender({
      async sendMail(message) {
        assert.equal(message.to, 'Ana <ana@ifrs.edu.br>');
        return { messageId: '<ethereal@mail.test>' };
      },
    });
    const result = await sender.deliver({
      channel: 'email',
      contact: { id: 1, name: 'Ana', email: 'ana@ifrs.edu.br', phone: null },
      message: 'ola',
      subject: 'Oi',
    });
    assert.equal(result.providerId, '<ethereal@mail.test>');
  });
});
