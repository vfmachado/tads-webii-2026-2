import type {
  ListLoginAttemptsFilter,
  LoginAttemptQueries,
  LoginAttemptSummary,
} from '../ports/LoginAttemptQueries.js';
import type { Page } from '../ports/UserQueries.js';

export type ListLoginAttemptsInput = ListLoginAttemptsFilter;

/**
 * HEXAGONAL + CQRS: QUERY do histórico. Não grava tentativa e não
 * importa o domínio. Senha e código não fazem parte do DTO.
 */
export class ListLoginAttempts {
  constructor(private readonly queries: LoginAttemptQueries) {}

  execute(input: ListLoginAttemptsInput): Promise<Page<LoginAttemptSummary>> {
    return this.queries.list({
      ...input,
      email: input.email?.trim().toLowerCase(),
    });
  }
}
