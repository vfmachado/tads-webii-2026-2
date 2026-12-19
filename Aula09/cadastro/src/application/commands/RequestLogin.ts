import { InvalidCredentialsError } from '../../domain/errors.js';
import type { Clock } from '../ports/Clock.js';
import type { CodeGenerator } from '../ports/CodeGenerator.js';
import type { EmailSender } from '../ports/EmailSender.js';
import type { IdGenerator } from '../ports/IdGenerator.js';
import type { LoginAttemptRepository } from '../ports/LoginAttemptRepository.js';
import type { PasswordHasher } from '../ports/PasswordHasher.js';
import type { TwoFactorChallengeStore } from '../ports/TwoFactorChallengeStore.js';
import type { UserRepository } from '../ports/UserRepository.js';

/**
 * Hash bcrypt de uma senha que não pertence a ninguém.
 * Quando o e-mail não existe, ainda assim rodamos `verify` contra ele,
 * para o tempo de resposta não denunciar se a conta está cadastrada.
 */
const DUMMY_PASSWORD_HASH = '$2b$10$BcfRdUCZ.NdXR5p2DlKiU.3eed3jRmZxFNaYRSAXbz4iaQJEYuOhG';

export interface RequestLoginInput {
  email: string;
  password: string;
}

/**
 * HEXAGONAL + CQRS: COMMAND da primeira etapa do login.
 * Credencial errada, e-mail inexistente e conta não verificada produzem
 * o mesmo erro. O código de 6 dígitos sai pela porta de notificação e
 * não volta na resposta.
 */
export class RequestLogin {
  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly codes: CodeGenerator,
    private readonly ids: IdGenerator,
    private readonly challenges: TwoFactorChallengeStore,
    private readonly emailSender: EmailSender,
    private readonly attempts: LoginAttemptRepository,
    private readonly clock: Clock,
    private readonly options: { ttlSeconds: number },
  ) {}

  async execute(input: RequestLoginInput): Promise<{ challengeId: string; expiresIn: number }> {
    const email = input.email.trim().toLowerCase();
    const user = await this.users.findByEmail(email);
    const passwordOk = await this.hasher.verify(input.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

    if (!user || !passwordOk || !user.verified) {
      await this.attempts.record({
        email,
        status: 'INVALID_CREDENTIALS',
        occurredAt: this.clock.now(),
      });
      throw new InvalidCredentialsError();
    }

    const code = this.codes.generate();
    const challengeId = this.ids.generate();
    await this.challenges.save({
      id: challengeId,
      email: user.email,
      name: user.name,
      code,
      ttlSeconds: this.options.ttlSeconds,
    });
    await this.emailSender.sendLoginCode(user, code);
    await this.attempts.record({
      email: user.email,
      status: 'CODE_SENT',
      occurredAt: this.clock.now(),
    });

    return { challengeId, expiresIn: this.options.ttlSeconds };
  }
}
