import type { SessionData } from './SessionStore.js';

/**
 * CQRS: porta de LEITURA da sessão. Devolve o DTO de `GET /me`
 * e não altera estado. Sessão inexistente ou expirada vira `undefined`.
 */
export interface SessionQueries {
  findByToken(token: string): Promise<SessionData | undefined>;
}
