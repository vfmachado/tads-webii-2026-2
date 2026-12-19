/**
 * HEXAGONAL: porta de saída para hash de senha.
 *
 * O caso de uso pede "gere o hash" e "esta senha confere com este hash?".
 * Quem usa bcrypt fica no adaptador — o núcleo não importa `bcryptjs`.
 */
export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(plain: string, passwordHash: string): Promise<boolean>;
}
