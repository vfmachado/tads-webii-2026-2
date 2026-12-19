import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Clock, Delivery, FakeInbox } from '../ports.js';
import type { ChannelAssessment, ChannelCatalog, MessageTransport } from '../ports.js';

export interface ChannelPolicy {
  readonly name: string;
  assess(input: ChannelAssessment): string | null;
}

export const fakePolicy: ChannelPolicy = { name: 'fake', assess: () => null };

export const smsPolicy: ChannelPolicy = {
  name: 'sms',
  assess({ mode, contact, message }) {
    if (!contact.phone) return 'contato não possui telefone';
    if (mode === 'send' && message.length > 160) return 'mensagem de SMS não pode passar de 160 caracteres';
    return null;
  },
};

export const emailPolicy: ChannelPolicy = {
  name: 'email',
  assess({ mode, contact, subject }) {
    if (!contact.email) return 'contato não possui email';
    if (mode === 'send' && !subject) return 'email exige subject';
    return null;
  },
};

export const whatsappPolicy: ChannelPolicy = {
  name: 'whatsapp',
  assess({ contact }) {
    if (!contact.phone) return 'contato não possui telefone';
    return null;
  },
};

export function coreChannelPolicies(): ChannelPolicy[] {
  return [fakePolicy, smsPolicy, emailPolicy];
}

export class StaticChannelCatalog implements ChannelCatalog {
  constructor(private readonly policies: readonly ChannelPolicy[]) {}

  isKnown(channel: string): boolean {
    return this.policies.some((policy) => policy.name === channel);
  }

  knownChannels(): readonly string[] {
    return this.policies.map((policy) => policy.name);
  }

  assess(input: ChannelAssessment): string | null {
    return this.policies.find((policy) => policy.name === input.channel)?.assess(input) ?? null;
  }
}

export interface ChannelSender {
  deliver(input: Delivery): Promise<{ providerId: string }>;
}

export class RoutingTransport implements MessageTransport {
  constructor(private readonly senders: ReadonlyMap<string, ChannelSender>) {}

  deliver(input: Delivery): Promise<{ providerId: string }> {
    const sender = this.senders.get(input.channel);
    if (!sender) throw new Error(`canal sem transporte: ${input.channel}`);
    return sender.deliver(input);
  }
}

export interface IdGenerator {
  uuid(): string;
}

export const systemIds: IdGenerator = { uuid: () => crypto.randomUUID() };

export class FakeSender {
  constructor(private readonly inbox: FakeInbox, private readonly ids: IdGenerator, private readonly clock: Clock) {}

  async deliver(input: Delivery): Promise<{ providerId: string }> {
    const providerId = `fake-${this.ids.uuid()}`;
    this.inbox.append({
      id: providerId,
      contactId: input.contact.id,
      subject: input.subject,
      message: input.message,
      receivedAt: this.clock.now(),
    });
    return { providerId };
  }
}

export class ConsoleSmsSender {
  constructor(private readonly options: {
    failureRate: number;
    delayMs: number;
    random: () => number;
    sleep: (ms: number) => Promise<void>;
    ids: IdGenerator;
  }) {}

  async deliver(input: Delivery): Promise<{ providerId: string }> {
    await this.options.sleep(this.options.delayMs);
    if (this.options.random() < this.options.failureRate) throw new Error('operadora de SMS indisponível');
    const providerId = `sms-${this.options.ids.uuid().slice(0, 8)}`;
    console.log(`[SMS] para ${input.contact.phone}: ${input.message}`);
    return { providerId };
  }
}

export class ConsoleEmailSender {
  constructor(private readonly ids: IdGenerator, private readonly sleep: (ms: number) => Promise<void>, private readonly delayMs: number) {}

  async deliver(input: Delivery): Promise<{ providerId: string }> {
    await this.sleep(this.delayMs);
    const providerId = `<${this.ids.uuid()}@notificacoes.local>`;
    console.log(`[EMAIL] From: no-reply@notificacoes.local\n        To: ${input.contact.name} <${input.contact.email}>\n        Subject: ${input.subject}\n\n        ${input.message}`);
    return { providerId };
  }
}

export class ConsoleWhatsappSender {
  constructor(private readonly ids: IdGenerator) {}

  async deliver(input: Delivery): Promise<{ providerId: string }> {
    const providerId = `whatsapp-${this.ids.uuid().slice(0, 8)}`;
    console.log(`[WHATSAPP] para ${input.contact.phone}: ${input.message}`);
    return { providerId };
  }
}

export interface OutboundMail {
  from: string;
  to?: string;
  subject: string;
  text: string;
}

export interface Mailer {
  sendMail(message: OutboundMail): Promise<{ messageId: string }>;
}

export class EtherealEmailSender {
  constructor(private readonly mailer: Mailer) {}

  async deliver(input: Delivery): Promise<{ providerId: string }> {
    const info = await this.mailer.sendMail({
      from: 'no-reply@notificacoes.local',
      to: input.contact.email ? `${input.contact.name} <${input.contact.email}>` : undefined,
      subject: input.subject ?? '',
      text: input.message,
    });
    return { providerId: info.messageId };
  }
}

export async function createEtherealEmailSender(): Promise<EtherealEmailSender> {
  const account = await nodemailer.createTestAccount();
  const transporter = nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    auth: { user: account.user, pass: account.pass },
  });
  return new EtherealEmailSender({
    async sendMail(message) {
      const info = await transporter.sendMail(message);
      const preview = nodemailer.getTestMessageUrl(info);
      if (preview) console.log(`[EMAIL] ethereal preview: ${preview}`);
      return { messageId: info.messageId };
    },
  });
}
