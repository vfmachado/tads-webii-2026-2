export const LOGIN_ATTEMPT_STATUSES = [
  'INVALID_CREDENTIALS',
  'CODE_SENT',
  'INVALID_CODE',
  'EXPIRED',
  'BLOCKED',
  'SUCCESS',
] as const;

export type LoginAttemptStatus = (typeof LOGIN_ATTEMPT_STATUSES)[number];

export interface LoginAttemptRecord {
  email: string;
  status: LoginAttemptStatus;
  occurredAt: Date;
}

/** CQRS: porta de ESCRITA do histórico. Commands registram; não devolvem a lista. */
export interface LoginAttemptRepository {
  record(attempt: LoginAttemptRecord): Promise<void>;
}
