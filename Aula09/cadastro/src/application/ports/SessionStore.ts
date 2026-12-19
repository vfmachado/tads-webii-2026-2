export interface SessionData {
  name: string;
  email: string;
}

/** CQRS: porta de ESCRITA da sessão. Quem cria a sessão é o command de verificação. */
export interface SessionStore {
  save(token: string, user: SessionData, ttlSeconds: number): Promise<void>;
}
