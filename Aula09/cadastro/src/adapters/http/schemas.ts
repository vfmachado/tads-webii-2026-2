import { z } from 'zod';
import type { RegisterUserInput } from '../../application/commands/RegisterUser.js';
import type { RequestLoginInput } from '../../application/commands/RequestLogin.js';
import type { VerifyLoginCodeInput } from '../../application/commands/VerifyLoginCode.js';
import type { VerifyUserInput } from '../../application/commands/VerifyUser.js';
import { LOGIN_ATTEMPT_STATUSES } from '../../application/ports/LoginAttemptRepository.js';
import type { ListLoginAttemptsInput } from '../../application/queries/ListLoginAttempts.js';
import type { ListUsersInput } from '../../application/queries/ListUsers.js';

/**
 * HEXAGONAL: schemas de REQUISIÇÃO do adaptador primário HTTP.
 *
 * O Zod mora aqui, na borda do hexágono, porque o problema que ele
 * resolve é de borda: o `req.body` chega como `unknown` (qualquer JSON
 * que o cliente quiser mandar) e precisa virar um objeto com o formato
 * que o caso de uso espera.
 *
 * O que fica aqui é FORMATO (tipo, campo obrigatório, tamanho máximo,
 * cara de e-mail, 6 dígitos). Regras de NEGÓCIO (nome com pelo menos 2
 * letras, código correto, e-mail não repetido) continuam no domínio e
 * nos casos de uso.
 *
 * O `satisfies z.ZodType<...>` faz o compilador conferir que o schema
 * produz exatamente o contrato definido pelo caso de uso. Se alguém
 * adicionar um campo ao `RegisterUserInput`, este arquivo deixa de
 * compilar — o adaptador se adapta ao núcleo, nunca o contrário.
 */
export const registerUserSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  // 8 caracteres: senha mais curta é fraca demais para o custo do bcrypt valer a pena.
  // 72: o bcrypt ignora o que passa disso, então o teto é formato, não regra de negócio.
  password: z
    .string()
    .min(8, 'A senha deve ter pelo menos 8 caracteres')
    .max(72, 'A senha deve ter no máximo 72 caracteres'),
}) satisfies z.ZodType<RegisterUserInput>;

export const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(72),
}) satisfies z.ZodType<RequestLoginInput>;

/** "6 dígitos" é formato: o caso de uso compara o código, não conta os caracteres. */
export const verifyLoginCodeSchema = z.object({
  challengeId: z.string().trim().min(1).max(100),
  code: z.string().regex(/^\d{6}$/, 'O código deve ter 6 dígitos'),
}) satisfies z.ZodType<VerifyLoginCodeInput>;

export const verifyUserSchema = z.object({
  email: z.email(),
  code: z.string().regex(/^\d{6}$/, 'O código deve ter 6 dígitos'),
}) satisfies z.ZodType<VerifyUserInput>;

/**
 * CQRS: schema da QUERY STRING de `GET /users`. Tudo em `req.query` chega
 * como texto, por isso `z.coerce.number()` e `z.stringbool()`:
 *   GET /users?verified=true&page=2&pageSize=5
 * O limite de `pageSize` protege o servidor de um `pageSize=1000000`.
 */
export const listUsersQuerySchema = z.object({
  verified: z.stringbool().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
}) satisfies z.ZodType<ListUsersInput>;

const optionalEmail = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined))
  .pipe(z.email().optional());

const optionalStatus = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined))
  .pipe(z.enum(LOGIN_ATTEMPT_STATUSES).optional());

export const listLoginAttemptsQuerySchema = z.object({
  email: optionalEmail,
  status: optionalStatus,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
}) satisfies z.ZodType<ListLoginAttemptsInput>;
