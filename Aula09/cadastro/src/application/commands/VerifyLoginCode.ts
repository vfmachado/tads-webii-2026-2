import { InvalidLoginCodeError, TooManyLoginAttemptsError } from '../../domain/errors.js';
import type { Clock } from '../ports/Clock.js';
import type { IdGenerator } from '../ports/IdGenerator.js';
import type { LoginAttemptRepository } from '../ports/LoginAttemptRepository.js';
import type { SessionStore } from '../ports/SessionStore.js';
import type { TwoFactorChallengeStore } from '../ports/TwoFactorChallengeStore.js';

export interface VerifyLoginCodeInput {
  challengeId: string;
  code: string;
}

/**
 * HEXAGONAL + CQRS: COMMAND da segunda etapa. O consumo do código é
 * atômico na porta (`GETDEL` no Redis). Acertou: cria a sessão.
 * Errou demais: invalida o desafio. A resposta de falha não distingue
 * código errado, expirado, inexistente ou já usado.
 */
export class VerifyLoginCode {
  constructor(
    private readonly challenges: TwoFactorChallengeStore,
    private readonly sessions: SessionStore,
    private readonly ids: IdGenerator,
    private readonly attempts: LoginAttemptRepository,
    private readonly clock: Clock,
    private readonly options: { maxWrongAttempts: number; sessionTtlSeconds: number },
  ) {}

  async execute(input: VerifyLoginCodeInput): Promise<{ token: string; expiresIn: number }> {
    const outcome = await this.challenges.verify(input.challengeId, input.code, this.options.maxWrongAttempts);
    const occurredAt = this.clock.now();

    switch (outcome.result) {
      case 'success': {
        const token = this.ids.generate();
        await this.sessions.save(token, { name: outcome.name, email: outcome.email }, this.options.sessionTtlSeconds);
        await this.attempts.record({ email: outcome.email, status: 'SUCCESS', occurredAt });
        return { token, expiresIn: this.options.sessionTtlSeconds };
      }
      case 'invalid':
        await this.attempts.record({ email: outcome.email, status: 'INVALID_CODE', occurredAt });
        throw new InvalidLoginCodeError();
      case 'expired':
        await this.attempts.record({ email: outcome.email, status: 'EXPIRED', occurredAt });
        throw new InvalidLoginCodeError();
      case 'blocked':
        await this.attempts.record({ email: outcome.email, status: 'BLOCKED', occurredAt });
        throw new TooManyLoginAttemptsError();
      case 'missing':
        throw new InvalidLoginCodeError();
    }
  }
}
