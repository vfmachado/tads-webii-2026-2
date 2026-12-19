/**
 * HEXAGONAL: erros de domínio. São classes comuns de JavaScript — nada de
 * status HTTP aqui. Quem decide que `EmailAlreadyRegisteredError` vira
 * 409 é o adaptador HTTP (`adapters/http/errorHandler.ts`).
 */
export class InvalidUserDataError extends Error {}

export class EmailAlreadyRegisteredError extends Error {
  constructor(email: string) {
    super(`O e-mail "${email}" já está cadastrado`);
  }
}

export class UserNotFoundError extends Error {
  constructor(email: string) {
    super(`Usuário "${email}" não encontrado`);
  }
}

export class InvalidVerificationCodeError extends Error {
  constructor() {
    super('Código de verificação inválido');
  }
}

export class UserAlreadyVerifiedError extends Error {
  constructor() {
    super('Usuário já verificado');
  }
}

/** Mesma mensagem para e-mail inexistente, senha errada e conta não verificada. */
export class InvalidCredentialsError extends Error {
  constructor() {
    super('E-mail ou senha inválidos');
  }
}

/**
 * Desafio inexistente, expirado, já usado ou código errado.
 * O cliente não precisa saber qual dos casos aconteceu.
 */
export class InvalidLoginCodeError extends Error {
  constructor() {
    super('Código inválido ou expirado');
  }
}

export class TooManyLoginAttemptsError extends Error {
  constructor() {
    super('Muitas tentativas. Solicite um novo código');
  }
}
