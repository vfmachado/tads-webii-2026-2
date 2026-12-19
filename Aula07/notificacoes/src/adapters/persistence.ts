import { PrismaClient, type Prisma } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { Contact } from '../domain.js';
import { Notification, type NotificationProps, type NotificationStatus } from '../domain.js';
import type { Clock, ContactRepository, FakeInbox, FakeMessage, NewContact } from '../ports.js';
import type { NewNotification, NotificationFilter, NotificationPatch, NotificationRepository } from '../ports.js';

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

export class InMemoryFakeInbox implements FakeInbox {
  private readonly messages: FakeMessage[] = [];
  append(message: FakeMessage): void {
    this.messages.push(message);
  }
  listByContact(contactId: number): FakeMessage[] {
    return this.messages.filter((message) => message.contactId === contactId);
  }
}

export class InMemoryContactRepository implements ContactRepository {
  private readonly items: Contact[] = [];
  private nextId = 1;

  async create(input: NewContact): Promise<Contact> {
    const contact = Contact.rehydrate({ id: this.nextId++, ...input });
    this.items.push(contact);
    return contact;
  }

  async list(): Promise<Contact[]> {
    return [...this.items].sort((a, b) => a.id - b.id);
  }

  async findById(id: number): Promise<Contact | null> {
    return this.items.find((contact) => contact.id === id) ?? null;
  }
}

export class InMemoryNotificationRepository implements NotificationRepository {
  private readonly items: Notification[] = [];
  private nextId = 1;

  async create(input: NewNotification): Promise<Notification> {
    const notification = Notification.rehydrate({
      id: this.nextId++,
      contactId: input.contactId,
      channel: input.channel,
      subject: input.subject,
      message: input.message,
      status: input.status,
      attempts: input.attempts,
      lastError: input.lastError,
      providerId: null,
      createdAt: input.createdAt,
      sentAt: null,
    });
    this.items.push(notification);
    return notification;
  }

  async update(id: number, patch: NotificationPatch): Promise<Notification> {
    const index = this.items.findIndex((item) => item.id === id);
    const current = this.items[index];
    if (!current) throw new Error('notificação inexistente');
    const next = { ...current.toProps() };
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.attempts !== undefined) next.attempts = patch.attempts;
    if (patch.lastError !== undefined) next.lastError = patch.lastError;
    if (patch.providerId !== undefined) next.providerId = patch.providerId;
    if (patch.sentAt !== undefined) next.sentAt = patch.sentAt;
    const updated = Notification.rehydrate(next);
    this.items[index] = updated;
    return updated;
  }

  async list(filter: NotificationFilter): Promise<Notification[]> {
    return this.items
      .filter((item) => {
        if (filter.status !== undefined && item.status !== filter.status) return false;
        if (filter.channel !== undefined && item.channel !== filter.channel) return false;
        if (filter.contactId !== undefined && item.contactId !== filter.contactId) return false;
        return true;
      })
      .sort((a, b) => b.id - a.id);
  }

  async findById(id: number): Promise<Notification | null> {
    return this.items.find((item) => item.id === id) ?? null;
  }

  async countRecent(contactId: number, since: Date): Promise<number> {
    return this.items.filter((item) => item.contactId === contactId && item.createdAt.getTime() >= since.getTime()).length;
  }
}

export interface PrismaPersistence {
  contacts: ContactRepository;
  notifications: NotificationRepository;
  disconnect: () => Promise<void>;
}

export function createPrismaPersistence(databaseUrl: string): PrismaPersistence {
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl }) });
  return {
    contacts: new PrismaContactRepository(prisma),
    notifications: new PrismaNotificationRepository(prisma),
    disconnect: () => prisma.$disconnect(),
  };
}

class PrismaContactRepository implements ContactRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: NewContact): Promise<Contact> {
    const row = await this.prisma.contact.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone,
        optOut: input.optOut.join(','),
        createdAt: input.createdAt,
      },
    });
    return toContact(row);
  }

  async list(): Promise<Contact[]> {
    const rows = await this.prisma.contact.findMany({ orderBy: { id: 'asc' } });
    return rows.map(toContact);
  }

  async findById(id: number): Promise<Contact | null> {
    if (!Number.isInteger(id)) return null;
    const row = await this.prisma.contact.findUnique({ where: { id } });
    return row ? toContact(row) : null;
  }
}

class PrismaNotificationRepository implements NotificationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: NewNotification): Promise<Notification> {
    const row = await this.prisma.notification.create({
      data: {
        contactId: input.contactId,
        channel: input.channel,
        subject: input.subject,
        message: input.message,
        status: input.status,
        attempts: input.attempts,
        lastError: input.lastError,
        createdAt: input.createdAt,
      },
    });
    return toNotification(row);
  }

  async update(id: number, patch: NotificationPatch): Promise<Notification> {
    const data: Prisma.NotificationUpdateInput = {};
    if (patch.status !== undefined) data.status = patch.status;
    if (patch.attempts !== undefined) data.attempts = patch.attempts;
    if (patch.lastError !== undefined) data.lastError = patch.lastError;
    if (patch.providerId !== undefined) data.providerId = patch.providerId;
    if (patch.sentAt !== undefined) data.sentAt = patch.sentAt;
    const row = await this.prisma.notification.update({ where: { id }, data });
    return toNotification(row);
  }

  async list(filter: NotificationFilter): Promise<Notification[]> {
    const where: Prisma.NotificationWhereInput = {};
    if (filter.status !== undefined) where.status = filter.status;
    if (filter.channel !== undefined) where.channel = filter.channel;
    if (filter.contactId !== undefined) where.contactId = filter.contactId;
    const rows = await this.prisma.notification.findMany({ where, orderBy: { id: 'desc' } });
    return rows.map(toNotification);
  }

  async findById(id: number): Promise<Notification | null> {
    if (!Number.isInteger(id)) return null;
    const row = await this.prisma.notification.findUnique({ where: { id } });
    return row ? toNotification(row) : null;
  }

  async countRecent(contactId: number, since: Date): Promise<number> {
    return this.prisma.notification.count({ where: { contactId, createdAt: { gte: since } } });
  }
}

function toContact(row: { id: number; name: string; email: string | null; phone: string | null; optOut: string; createdAt: Date }): Contact {
  return Contact.rehydrate({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    optOut: row.optOut ? row.optOut.split(',') : [],
    createdAt: row.createdAt,
  });
}

function toNotification(row: {
  id: number;
  contactId: number;
  channel: string;
  subject: string | null;
  message: string;
  status: string;
  attempts: number;
  lastError: string | null;
  providerId: string | null;
  createdAt: Date;
  sentAt: Date | null;
}): Notification {
  const props: NotificationProps = {
    id: row.id,
    contactId: row.contactId,
    channel: row.channel,
    subject: row.subject,
    message: row.message,
    status: row.status as NotificationStatus,
    attempts: row.attempts,
    lastError: row.lastError,
    providerId: row.providerId,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
  };
  return Notification.rehydrate(props);
}
