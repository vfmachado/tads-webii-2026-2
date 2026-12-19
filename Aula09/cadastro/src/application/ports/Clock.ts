/**
 * HEXAGONAL: porta de saída para o relógio.
 *
 * O prazo de 60 segundos é regra do caso de uso, mas o tempo real
 * atrapalha o teste. Com esta interface, o teste injeta um relógio
 * que anda só quando o teste manda.
 */
export interface Clock {
  now(): Date;
}
