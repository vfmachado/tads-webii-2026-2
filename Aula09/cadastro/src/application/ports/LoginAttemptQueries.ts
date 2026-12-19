import type { Page } from './UserQueries.js';
import type { LoginAttemptStatus } from './LoginAttemptRepository.js';

export interface LoginAttemptSummary {
  email: string;
  status: LoginAttemptStatus;
  occurredAt: string;
}

export interface ListLoginAttemptsFilter {
  email?: string;
  status?: LoginAttemptStatus;
  page: number;
  pageSize: number;
}

/** CQRS: porta de LEITURA do histórico. Não grava e não devolve senha nem código. */
export interface LoginAttemptQueries {
  list(filter: ListLoginAttemptsFilter): Promise<Page<LoginAttemptSummary>>;
}
