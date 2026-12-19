import express, { type NextFunction, type Request, type Response } from 'express';
import type { Contact, Notification } from '../domain.js';
import { DomainError, type ErrorKind } from '../domain.js';
import type { FakeMessage } from '../ports.js';
import type { Application } from '../useCases.js';

const STATUS: Record<ErrorKind, number> = {
  validation: 400,
  not_found: 404,
  conflict: 409,
  unprocessable: 422,
  rate_limit: 429,
};

export function createHttpApp(application: Application) {
  const app = express();
  app.use(express.json());

  app.post('/contacts', adapt(async (req, res) => {
    const contact = await application.createContact.execute(bodyOf(req));
    res.status(201).json(presentContact(contact));
  }));

  app.get('/contacts', adapt(async (_req, res) => {
    const contacts = await application.listContacts.execute();
    res.json(contacts.map(presentContact));
  }));

  app.get('/contacts/:id', adapt(async (req, res) => {
    res.json(presentContact(await application.getContact.execute(pathId(req.params.id))));
  }));

  app.post('/notifications', adapt(async (req, res) => {
    const body = bodyOf(req);
    const notifications = await application.sendNotification.execute({
      contactId: body.contactId,
      channels: body.channels,
      message: body.message,
      subject: body.subject,
    });
    res.status(201).json(notifications.map(presentNotification));
  }));

  app.get('/notifications', adapt(async (req, res) => {
    const status = queryText(req.query.status);
    const channel = queryText(req.query.channel);
    const contactId = queryText(req.query.contactId);
    const notifications = await application.listNotifications.execute({
      status: status?.toUpperCase(),
      channel,
      contactId: contactId === undefined ? undefined : Number(contactId),
    });
    res.json(notifications.map(presentNotification));
  }));

  app.get('/notifications/:id', adapt(async (req, res) => {
    const detail = await application.getNotification.execute(pathId(req.params.id));
    res.json(presentNotificationDetail(detail.notification, detail.contact));
  }));

  app.post('/notifications/:id/retry', adapt(async (req, res) => {
    const result = await application.retryNotification.execute(pathId(req.params.id));
    const payload = presentNotification(result.notification);
    if (result.outcome === 'provider_failed') {
      res.status(502).json(payload);
      return;
    }
    res.json(payload);
  }));

  app.get('/fake-inbox/:contactId', adapt(async (req, res) => {
    res.json(application.listFakeInbox.execute(pathId(req.params.contactId)).map(presentFakeMessage));
  }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(STATUS[err.kind]).json({ error: err.message });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'erro interno' });
  });

  return app;
}

function adapt(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

function bodyOf(req: Request): Record<string, unknown> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body as Record<string, unknown>;
  return {};
}

function pathId(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  return Number(raw);
}

function queryText(value: unknown): string | undefined {
  if (!value) return undefined;
  return String(Array.isArray(value) ? value[0] : value);
}

function presentContact(contact: Contact) {
  return {
    id: contact.id,
    name: contact.name,
    email: contact.email,
    phone: contact.phone,
    optOut: [...contact.optOut],
    createdAt: contact.createdAt,
  };
}

function presentNotification(notification: Notification) {
  return {
    id: notification.id,
    channel: notification.channel,
    subject: notification.subject,
    message: notification.message,
    status: notification.status,
    attempts: notification.attempts,
    lastError: notification.lastError,
    providerId: notification.providerId,
    createdAt: notification.createdAt,
    sentAt: notification.sentAt,
    contactId: notification.contactId,
  };
}

function presentNotificationDetail(notification: Notification, contact: Contact) {
  return {
    ...presentNotification(notification),
    contact: {
      id: contact.id,
      name: contact.name,
      email: contact.email,
      phone: contact.phone,
      optOut: contact.optOut.join(','),
      createdAt: contact.createdAt,
    },
  };
}

function presentFakeMessage(message: FakeMessage) {
  return {
    id: message.id,
    contactId: message.contactId,
    subject: message.subject,
    message: message.message,
    receivedAt: message.receivedAt,
  };
}
