import type { Contact, ContactDraft } from './domain.js';
import type { Notification, NotificationStatus } from './domain.js';

export interface Clock {
  now(): Date;
}

export interface FakeMessage {
  id: string;
  contactId: number;
  subject: string | null;
  message: string;
  receivedAt: Date;
}

export interface FakeInbox {
  append(message: FakeMessage): void;
  listByContact(contactId: number): FakeMessage[];
}

export interface ChannelAssessment {
  channel: string;
  mode: 'send' | 'retry';
  contact: { email: string | null; phone: string | null };
  message: string;
  subject: string | null;
}

export interface ChannelCatalog {
  isKnown(channel: string): boolean;
  knownChannels(): readonly string[];
  assess(input: ChannelAssessment): string | null;
}

export interface Delivery {
  channel: string;
  contact: { id: number; name: string; email: string | null; phone: string | null };
  message: string;
  subject: string | null;
}

export interface MessageTransport {
  deliver(input: Delivery): Promise<{ providerId: string }>;
}

export interface NewContact extends ContactDraft {
  createdAt: Date;
}

export interface ContactRepository {
  create(contact: NewContact): Promise<Contact>;
  list(): Promise<Contact[]>;
  findById(id: number): Promise<Contact | null>;
}

export interface NewNotification {
  contactId: number;
  channel: string;
  subject: string | null;
  message: string;
  status: NotificationStatus;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
}

export interface NotificationPatch {
  status?: NotificationStatus;
  attempts?: number;
  lastError?: string | null;
  providerId?: string | null;
  sentAt?: Date | null;
}

export interface NotificationFilter {
  status?: string;
  channel?: string;
  contactId?: number;
}

export interface NotificationRepository {
  create(notification: NewNotification): Promise<Notification>;
  update(id: number, patch: NotificationPatch): Promise<Notification>;
  list(filter: NotificationFilter): Promise<Notification[]>;
  findById(id: number): Promise<Notification | null>;
  countRecent(contactId: number, since: Date): Promise<number>;
}
