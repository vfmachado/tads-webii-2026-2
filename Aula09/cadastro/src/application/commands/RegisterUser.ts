import { User } from '../../domain/User.js';
import { EmailAlreadyRegisteredError, InvalidUserDataError } from '../../domain/errors.js';
import type { CodeGenerator } from '../ports/CodeGenerator.js';
import type { EmailSender } from '../ports/EmailSender.js';
import type { PasswordHasher } from '../ports/PasswordHasher.js';
import type { UserRepository } from '../ports/UserRepository.js';

/**
 * HEXAGONAL: o contrato de entrada do caso de uso. Ele é definido AQUI,
 * dentro do hexágono, em TypeScript puro — sem Zod. Quem tem que se
 * adaptar a ele é o adaptador HTTP (`adapters/http/schemas.ts`).
 */
export interface RegisterUserInput {
  name: string;
  email: string;
  password: string;
}

/**
 * HEXAGONAL + CQRS: COMMAND (caso de uso de escrita). Orquestra o cadastro:
 * gera o código, cria a entidade, envia o e-mail e salva — tudo por meio
 * de interfaces. Ele não sabe se o e-mail vai para o console ou para um
 * servidor SMTP; quem decide isso é a composition root (`src/index.ts`).
 */
export class RegisterUser {
  constructor(
    private readonly users: UserRepository,
    private readonly emailSender: EmailSender,
    private readonly codeGenerator: CodeGenerator,
    private readonly hasher: PasswordHasher,
  ) {}

  async execute(input: RegisterUserInput): Promise<{ name: string; email: string; verified: boolean }> {
    if (input.password.length < 8) {
      throw new InvalidUserDataError('A senha deve ter pelo menos 8 caracteres');
    }

    const code = this.codeGenerator.generate();
    const passwordHash = await this.hasher.hash(input.password);

    // dominio - regra de negocio. A senha em texto não entra na entidade.
    const user = User.create(input.name, input.email, code, passwordHash);

    // operacao do use case
    if (await this.users.findByEmail(user.email)) {
      throw new EmailAlreadyRegisteredError(user.email);
    }

    // Envia ANTES de salvar: se o envio falhar, nada é persistido e o
    // usuário pode simplesmente tentar se cadastrar de novo.
    await this.emailSender.sendVerificationCode(user, code);
    await this.users.save(user);

    return { name: user.name, email: user.email, verified: user.verified };
  }
}
