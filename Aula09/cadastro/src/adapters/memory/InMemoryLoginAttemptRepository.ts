import type { LoginAttemptRecord, LoginAttemptRepository } from '../../application/ports/LoginAttemptRepository.js';
import type { InMemoryDatabase } from './InMemoryDatabase.js';

export class InMemoryLoginAttemptRepository implements LoginAttemptRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async record(attempt: LoginAttemptRecord): Promise<void> {
    this.db.loginAttempts.push(attempt);
  }
}
