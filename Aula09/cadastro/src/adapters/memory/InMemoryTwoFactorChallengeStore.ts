import type { Clock } from '../../application/ports/Clock.js';
import type {
  ChallengeVerification,
  TwoFactorChallenge,
  TwoFactorChallengeStore,
} from '../../application/ports/TwoFactorChallengeStore.js';

type StoredChallenge = {
  email: string;
  name: string;
  code: string;
  expiresAt: number;
  wrongAttempts: number;
};

/**
 * Adaptador em memória do desafio, para os testes. O prazo usa o `Clock`
 * injetado (relógio falso), não `setTimeout`. A conferência e o consumo
 * acontecem sem `await` no meio, para duas chamadas no mesmo processo
 * não enxergarem o código duas vezes.
 */
export class InMemoryTwoFactorChallengeStore implements TwoFactorChallengeStore {
  private readonly challenges = new Map<string, StoredChallenge>();

  constructor(private readonly clock: Clock) {}

  async save(challenge: TwoFactorChallenge): Promise<void> {
    this.challenges.set(challenge.id, {
      email: challenge.email,
      name: challenge.name,
      code: challenge.code,
      expiresAt: this.clock.now().getTime() + challenge.ttlSeconds * 1000,
      wrongAttempts: 0,
    });
  }

  async verify(id: string, code: string, maxWrongAttempts: number): Promise<ChallengeVerification> {
    const current = this.challenges.get(id);
    if (!current) {
      return { result: 'missing' };
    }
    if (this.clock.now().getTime() >= current.expiresAt) {
      this.challenges.delete(id);
      return { result: 'expired', email: current.email };
    }
    if (current.code !== code) {
      current.wrongAttempts += 1;
      if (current.wrongAttempts > maxWrongAttempts) {
        this.challenges.delete(id);
        return { result: 'blocked', email: current.email };
      }
      return { result: 'invalid', email: current.email };
    }
    this.challenges.delete(id);
    return { result: 'success', email: current.email, name: current.name };
  }
}
