import type { SessionData } from '../ports/SessionStore.js';
import type { SessionQueries } from '../ports/SessionQueries.js';

/**
 * HEXAGONAL + CQRS: QUERY de `GET /me`. Lê a sessão e devolve um DTO.
 * Não passa pelo domínio e não altera estado.
 */
export class GetCurrentUser {
  constructor(private readonly sessions: SessionQueries) {}

  execute(token: string): Promise<SessionData | undefined> {
    return this.sessions.findByToken(token);
  }
}
