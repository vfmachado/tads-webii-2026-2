/**
 * HEXAGONAL: porta de saída do desafio de login.
 *
 * Diferente do cache da Aula 10 (um decorator transparente), guardar e
 * consumir o código é uma decisão do caso de uso — como o `Lock`.
 * O adaptador Redis esconde `SET EX`, `GETDEL` e `INCR` atrás destes métodos.
 */
export interface TwoFactorChallenge {
  id: string;
  email: string;
  name: string;
  code: string;
  ttlSeconds: number;
}

export type ChallengeVerification =
  | { result: 'success'; email: string; name: string }
  | { result: 'invalid'; email: string }
  | { result: 'blocked'; email: string }
  | { result: 'expired'; email: string }
  | { result: 'missing' };

export interface TwoFactorChallengeStore {
  save(challenge: TwoFactorChallenge): Promise<void>;
  /**
   * Confere o código. Se estiver certo, consome o desafio (uso único).
   * Cada erro incrementa um contador; ao passar de `maxWrongAttempts`,
   * o desafio é invalidado (`blocked`).
   */
  verify(id: string, code: string, maxWrongAttempts: number): Promise<ChallengeVerification>;
}
