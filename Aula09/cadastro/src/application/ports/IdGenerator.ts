/**
 * HEXAGONAL: porta de saída para identificadores imprevisíveis
 * (`challengeId` e token de sessão). Aleatoriedade fica fora do núcleo,
 * no mesmo espírito do `CodeGenerator`.
 */
export interface IdGenerator {
  generate(): string;
}
