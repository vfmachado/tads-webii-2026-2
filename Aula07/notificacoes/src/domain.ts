export type ErrorKind = 'validation' | 'not_found' | 'conflict' | 'unprocessable' | 'rate_limit';

export class DomainError extends Error {
  readonly kind: ErrorKind;

  constructor(message: string, kind: ErrorKind) {
    super(message);
    this.name = 'DomainError';
    this.kind = kind;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+\d{10,15}$/;

export interface ContactProps {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  optOut: string[];
  createdAt: Date;
}

export interface ContactDraft {
  name: string;
  email: string | null;
  phone: string | null;
  optOut: string[];
}

export class Contact {
  private constructor(private readonly props: ContactProps) {}

  static draftFrom(
    input: { name: unknown; email: unknown; phone: unknown; optOut: unknown },
    knownChannels: readonly string[],
  ): ContactDraft {
    const { name, email, phone, optOut } = input;
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      throw new DomainError('name é obrigatório (mínimo 2 caracteres)', 'validation');
    }
    if (email && !EMAIL.test(String(email))) {
      throw new DomainError('email inválido', 'validation');
    }
    if (phone && !PHONE.test(String(phone))) {
      throw new DomainError('phone deve estar no formato E.164 (ex.: +5551999998888)', 'validation');
    }
    if (!email && !phone) {
      throw new DomainError('informe ao menos email ou phone', 'validation');
    }
    if (optOut && (!Array.isArray(optOut) || optOut.some((channel) => typeof channel !== 'string' || !knownChannels.includes(channel)))) {
      throw new DomainError(`optOut deve ser uma lista com: ${knownChannels.join(', ')}`, 'validation');
    }
    return {
      name: name.trim(),
      email: typeof email === 'string' ? email : null,
      phone: typeof phone === 'string' ? phone : null,
      optOut: Array.isArray(optOut) ? optOut.filter((channel): channel is string => typeof channel === 'string') : [],
    };
  }

  static rehydrate(props: ContactProps): Contact {
    return new Contact({ ...props, optOut: [...props.optOut] });
  }

  get id(): number { return this.props.id; }
  get name(): string { return this.props.name; }
  get email(): string | null { return this.props.email; }
  get phone(): string | null { return this.props.phone; }
  get optOut(): readonly string[] { return this.props.optOut; }
  get createdAt(): Date { return this.props.createdAt; }

  refuses(channel: string): boolean {
    return this.props.optOut.includes(channel);
  }
}

export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED';

export const MAX_ATTEMPTS = 3;
export const RATE_LIMIT = 5;
export const RATE_WINDOW_MS = 60_000;

export interface NotificationProps {
  id: number;
  contactId: number;
  channel: string;
  subject: string | null;
  message: string;
  status: NotificationStatus;
  attempts: number;
  lastError: string | null;
  providerId: string | null;
  createdAt: Date;
  sentAt: Date | null;
}

export function exceedsRateLimit(recent: number, requested: number): boolean {
  return recent + requested > RATE_LIMIT;
}

export class Notification {
  private constructor(private readonly props: NotificationProps) {}

  static rehydrate(props: NotificationProps): Notification {
    return new Notification({ ...props });
  }

  toProps(): NotificationProps {
    return { ...this.props };
  }

  get id(): number { return this.props.id; }
  get contactId(): number { return this.props.contactId; }
  get channel(): string { return this.props.channel; }
  get subject(): string | null { return this.props.subject; }
  get message(): string { return this.props.message; }
  get status(): NotificationStatus { return this.props.status; }
  get attempts(): number { return this.props.attempts; }
  get lastError(): string | null { return this.props.lastError; }
  get providerId(): string | null { return this.props.providerId; }
  get createdAt(): Date { return this.props.createdAt; }
  get sentAt(): Date | null { return this.props.sentAt; }

  assertCanRetry(): void {
    if (this.status === 'SENT') throw new DomainError('notificação já foi enviada', 'conflict');
    if (this.attempts >= MAX_ATTEMPTS) throw new DomainError('número máximo de tentativas (3) atingido', 'conflict');
  }
}
