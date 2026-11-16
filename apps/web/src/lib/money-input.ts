import { formatBRLInput, parseBRL } from '@oficinaos/shared';

/**
 * Campo de dinheiro: a pessoa digita livre ("150", "89,9", "1.500,00") e o
 * valor só é arrumado ao SAIR do campo. Reformatar a cada tecla travava o
 * campo: depois do "1" virar "1,00", a próxima tecla dava "1,005", que não é
 * um valor válido, e o campo voltava para "0,00" — não dava para digitar nada.
 * Texto que não é valor fica como está, para o salvar avisar.
 */
export function arrumarBRL(texto: string): string {
  if (!texto.trim()) return texto;
  const centavos = parseBRL(texto);
  return centavos === null ? texto : formatBRLInput(centavos);
}
