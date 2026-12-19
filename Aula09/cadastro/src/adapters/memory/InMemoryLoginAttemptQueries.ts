import type {
  ListLoginAttemptsFilter,
  LoginAttemptQueries,
  LoginAttemptSummary,
} from '../../application/ports/LoginAttemptQueries.js';
import type { Page } from '../../application/ports/UserQueries.js';
import type { InMemoryDatabase } from './InMemoryDatabase.js';

export class InMemoryLoginAttemptQueries implements LoginAttemptQueries {
  constructor(private readonly db: InMemoryDatabase) {}

  async list(filter: ListLoginAttemptsFilter): Promise<Page<LoginAttemptSummary>> {
    const email = filter.email?.toLowerCase();
    const matching = this.db.loginAttempts.filter((attempt) => {
      if (email && attempt.email !== email) return false;
      if (filter.status && attempt.status !== filter.status) return false;
      return true;
    });
    const ordered = matching.slice().reverse();
    const start = (filter.page - 1) * filter.pageSize;
    const items = ordered.slice(start, start + filter.pageSize).map((attempt) => ({
      email: attempt.email,
      status: attempt.status,
      occurredAt: attempt.occurredAt.toISOString(),
    }));
    return { items, total: matching.length, page: filter.page, pageSize: filter.pageSize };
  }
}
