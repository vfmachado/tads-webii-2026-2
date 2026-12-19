import 'dotenv/config';
import type { Clock } from './ports.js';
import type { Application } from './useCases.js';
import { CreateContact, GetContact, GetNotification, ListContacts, ListFakeInbox, ListNotifications, RetryNotification, SendNotification } from './useCases.js';
import { ConsoleEmailSender, ConsoleSmsSender, ConsoleWhatsappSender, coreChannelPolicies, createEtherealEmailSender, FakeSender, RoutingTransport, StaticChannelCatalog, systemIds, whatsappPolicy, type ChannelSender, type IdGenerator } from './adapters/channels.js';
import { createHttpApp } from './adapters/http.js';
import { createPrismaPersistence, InMemoryContactRepository, InMemoryFakeInbox, InMemoryNotificationRepository, SystemClock } from './adapters/persistence.js';

export type RepositoryKind = 'prisma' | 'memory';
export type EmailTransportName = 'console' | 'ethereal';

export interface AppConfig {
  port: number;
  repository: RepositoryKind;
  databaseUrl?: string;
  smsFailureRate: number;
  smsDelayMs: number;
  emailDelayMs: number;
  emailTransport: EmailTransportName;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const repository: RepositoryKind = env.REPOSITORY === 'memory' ? 'memory' : 'prisma';
  if (repository === 'prisma' && !env.DATABASE_URL) throw new Error('DATABASE_URL não definida');
  return {
    port: env.PORT ? Number(env.PORT) : 3007,
    repository,
    databaseUrl: env.DATABASE_URL || undefined,
    smsFailureRate: env.SMS_FAILURE_RATE ? Number(env.SMS_FAILURE_RATE) : 0.2,
    smsDelayMs: env.SMS_DELAY_MS ? Number(env.SMS_DELAY_MS) : 150,
    emailDelayMs: env.EMAIL_DELAY_MS ? Number(env.EMAIL_DELAY_MS) : 300,
    emailTransport: env.EMAIL_TRANSPORT === 'ethereal' ? 'ethereal' : 'console',
  };
}

export interface Composition {
  config: AppConfig;
  application: Application;
  http: ReturnType<typeof createHttpApp>;
  shutdown: () => Promise<void>;
}

export async function compose(config: AppConfig, clock: Clock = new SystemClock(), random: () => number = Math.random, ids: IdGenerator = systemIds): Promise<Composition> {
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const inbox = new InMemoryFakeInbox();
  const persistence = config.repository === 'memory'
    ? { contacts: new InMemoryContactRepository(), notifications: new InMemoryNotificationRepository(), disconnect: async () => {} }
    : createPrismaPersistence(config.databaseUrl ?? '');

  const catalog = new StaticChannelCatalog([...coreChannelPolicies(), whatsappPolicy]);
  const emailSender: ChannelSender = config.emailTransport === 'ethereal'
    ? await createEtherealEmailSender()
    : new ConsoleEmailSender(ids, sleep, config.emailDelayMs);
  const transport = new RoutingTransport(new Map<string, ChannelSender>([
    ['fake', new FakeSender(inbox, ids, clock)],
    ['sms', new ConsoleSmsSender({ failureRate: config.smsFailureRate, delayMs: config.smsDelayMs, random, sleep, ids })],
    ['email', emailSender],
    ['whatsapp', new ConsoleWhatsappSender(ids)],
  ]));

  const application: Application = {
    createContact: new CreateContact(persistence.contacts, catalog, clock),
    listContacts: new ListContacts(persistence.contacts),
    getContact: new GetContact(persistence.contacts),
    sendNotification: new SendNotification(persistence.contacts, persistence.notifications, catalog, transport, clock),
    listNotifications: new ListNotifications(persistence.notifications),
    getNotification: new GetNotification(persistence.notifications, persistence.contacts),
    retryNotification: new RetryNotification(persistence.contacts, persistence.notifications, catalog, transport, clock),
    listFakeInbox: new ListFakeInbox(inbox),
  };

  return { config, application, http: createHttpApp(application), shutdown: persistence.disconnect };
}
