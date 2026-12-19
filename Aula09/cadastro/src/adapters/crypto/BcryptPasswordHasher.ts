import bcrypt from 'bcryptjs';
import type { PasswordHasher } from '../../application/ports/PasswordHasher.js';

/**
 * HEXAGONAL: único arquivo que importa `bcryptjs`.
 * O custo 10 é o padrão da biblioteca: lento o bastante para atrapalhar
 * força bruta, rápido o bastante para um login de aula.
 */
const ROUNDS = 10;

export class BcryptPasswordHasher implements PasswordHasher {
  hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, ROUNDS);
  }

  verify(plain: string, passwordHash: string): Promise<boolean> {
    return bcrypt.compare(plain, passwordHash);
  }
}
