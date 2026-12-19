import { Contact } from './domain.js';
import { DomainError } from './domain.js';
import { exceedsRateLimit, RATE_WINDOW_MS, type Notification } from './domain.js';
import type { ChannelAssessment, ChannelCatalog } from './ports.js';
import type { Clock, ContactRepository, MessageTransport, NotificationFilter, NotificationRepository } from './ports.js';
import type { FakeInbox, FakeMessage } from './ports.js';

export function channelRejection(contact: Contact, input: Omit<ChannelAssessment, 'contact'>, catalog: ChannelCatalog): string | null {
  if (contact.refuses(input.channel)) return `contato optou por não receber ${input.channel}`;
  return catalog.assess({ ...input, contact: { email: contact.email, phone: contact.phone } });
}

function subjectOf(subject: unknown): string | null {
  return typeof subject === 'string' ? subject : null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'erro interno';
}

export class CreateContact {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly catalog: ChannelCatalog,
    private readonly clock: Clock,
  ) {}

  execute(input: { name?: unknown; email?: unknown; phone?: unknown; optOut?: unknown }): Promise<Contact> {
    const draft = Contact.draftFrom({
      name: input.name,
      email: input.email,
      phone: input.phone,
      optOut: input.optOut,
    }, this.catalog.knownChannels());
    return this.contacts.create({ ...draft, createdAt: this.clock.now() });
  }
}

export class ListContacts {
  constructor(private readonly contacts: ContactRepository) {}
  execute(): Promise<Contact[]> {
    return this.contacts.list();
  }
}

export class GetContact {
  constructor(private readonly contacts: ContactRepository) {}
  async execute(id: number): Promise<Contact> {
    const contact = await this.contacts.findById(id);
    if (!contact) throw new DomainError('contato não encontrado', 'not_found');
    return contact;
  }
}

export interface SendInput {
  contactId: unknown;
  channels: unknown;
  message: unknown;
  subject?: unknown;
}

export class SendNotification {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly notifications: NotificationRepository,
    private readonly catalog: ChannelCatalog,
    private readonly transport: MessageTransport,
    private readonly clock: Clock,
  ) {}

  async execute(input: SendInput): Promise<Notification[]> {
    if (!input.contactId || !Array.isArray(input.channels) || input.channels.length === 0 || typeof input.message !== 'string' || input.message.length === 0) {
      throw new DomainError('contactId, channels (lista) e message são obrigatórios', 'validation');
    }
    for (const channel of input.channels) {
      if (typeof channel !== 'string' || !this.catalog.isKnown(channel)) {
        throw new DomainError(`canal desconhecido: ${String(channel)}`, 'validation');
      }
    }

    const contact = await this.contacts.findById(Number(input.contactId));
    if (!contact) throw new DomainError('contato não encontrado', 'not_found');

    const since = new Date(this.clock.now().getTime() - RATE_WINDOW_MS);
    const recent = await this.notifications.countRecent(contact.id, since);
    if (exceedsRateLimit(recent, input.channels.length)) {
      throw new DomainError('limite de 5 notificações por minuto para este contato', 'rate_limit');
    }

    const message = input.message;
    const subject = subjectOf(input.subject);
    const results: Notification[] = [];
    for (const channel of new Set(input.channels as string[])) {
      const validationError = channelRejection(contact, { channel, mode: 'send', message, subject }, this.catalog);
      let notification = await this.notifications.create({
        contactId: contact.id,
        channel,
        subject,
        message,
        status: validationError ? 'FAILED' : 'PENDING',
        attempts: 0,
        lastError: validationError,
        createdAt: this.clock.now(),
      });
      if (!validationError) {
        try {
          const delivered = await this.transport.deliver({ channel, contact, message, subject });
          notification = await this.notifications.update(notification.id, {
            status: 'SENT',
            attempts: 1,
            providerId: delivered.providerId,
            sentAt: this.clock.now(),
          });
        } catch (error) {
          notification = await this.notifications.update(notification.id, {
            status: 'FAILED',
            attempts: 1,
            lastError: errorText(error),
          });
        }
      }
      results.push(notification);
    }
    return results;
  }
}

export class ListNotifications {
  constructor(private readonly notifications: NotificationRepository) {}
  execute(filter: NotificationFilter): Promise<Notification[]> {
    return this.notifications.list(filter);
  }
}

export class GetNotification {
  constructor(
    private readonly notifications: NotificationRepository,
    private readonly contacts: ContactRepository,
  ) {}

  async execute(id: number): Promise<{ notification: Notification; contact: Contact }> {
    const notification = await this.notifications.findById(id);
    if (!notification) throw new DomainError('notificação não encontrada', 'not_found');
    const contact = await this.contacts.findById(notification.contactId);
    if (!contact) throw new DomainError('contato não encontrado', 'not_found');
    return { notification, contact };
  }
}

export type RetryResult =
  | { outcome: 'sent'; notification: Notification }
  | { outcome: 'provider_failed'; notification: Notification };

export class RetryNotification {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly notifications: NotificationRepository,
    private readonly catalog: ChannelCatalog,
    private readonly transport: MessageTransport,
    private readonly clock: Clock,
  ) {}

  async execute(id: number): Promise<RetryResult> {
    const notification = await this.notifications.findById(id);
    if (!notification) throw new DomainError('notificação não encontrada', 'not_found');
    notification.assertCanRetry();
    const contact = await this.contacts.findById(notification.contactId);
    if (!contact) throw new DomainError('contato não encontrado', 'not_found');

    const validationError = channelRejection(contact, {
      channel: notification.channel,
      mode: 'retry',
      message: notification.message,
      subject: notification.subject,
    }, this.catalog);
    if (validationError) throw new DomainError(validationError, 'unprocessable');

    try {
      const delivered = await this.transport.deliver({
        channel: notification.channel,
        contact,
        message: notification.message,
        subject: notification.subject,
      });
      const updated = await this.notifications.update(notification.id, {
        status: 'SENT',
        attempts: notification.attempts + 1,
        providerId: delivered.providerId,
        sentAt: this.clock.now(),
        lastError: null,
      });
      return { outcome: 'sent', notification: updated };
    } catch (error) {
      const updated = await this.notifications.update(notification.id, {
        status: 'FAILED',
        attempts: notification.attempts + 1,
        lastError: errorText(error),
      });
      return { outcome: 'provider_failed', notification: updated };
    }
  }
}

export class ListFakeInbox {
  constructor(private readonly inbox: FakeInbox) {}
  execute(contactId: number): FakeMessage[] {
    return this.inbox.listByContact(contactId);
  }
}

export interface Application {
  createContact: CreateContact;
  listContacts: ListContacts;
  getContact: GetContact;
  sendNotification: SendNotification;
  listNotifications: ListNotifications;
  getNotification: GetNotification;
  retryNotification: RetryNotification;
  listFakeInbox: ListFakeInbox;
}
