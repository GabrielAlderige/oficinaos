/**
 * Máscaras enquanto a pessoa digita (relatório de testes, 27/11). O formato
 * aparecia só na listagem, depois de salvar, e ninguém sabia se tinha digitado
 * um dígito a mais. Aqui é só apresentação: a API continua limpando e
 * validando o que chega, então colar "11987654321" ou "(11) 98765-4321" dá no
 * mesmo.
 */

/** (11) 98765-4321 / (11) 3456-7890, montado dígito a dígito. */
export function maskPhoneTyping(value: string): string {
  // número internacional: quem digita "+" sabe o que está fazendo
  if (value.trim().startsWith('+')) return value;
  const d = value.replace(/\D/g, '').slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  // celular tem 9 dígitos depois do DDD; fixo, 8
  const corte = resto.length > 8 ? 5 : 4;
  if (resto.length <= corte) return `(${ddd}) ${resto}`;
  return `(${ddd}) ${resto.slice(0, corte)}-${resto.slice(corte)}`;
}

/**
 * CPF até 11 dígitos, CNPJ a partir do 12º. O CNPJ pode ter letras desde 2026
 * (CNPJ alfanumérico), então letras são aceitas e vão para maiúsculas.
 */
export function maskDocumentTyping(value: string): string {
  const c = value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 14);
  if (!c) return '';
  const temLetra = /[A-Z]/.test(c);
  if (c.length <= 11 && !temLetra) {
    const partes = [c.slice(0, 3), c.slice(3, 6), c.slice(6, 9)].filter(Boolean);
    const dv = c.slice(9, 11);
    return partes.join('.') + (dv ? `-${dv}` : '');
  }
  let saida = c.slice(0, 2);
  if (c.length > 2) saida += `.${c.slice(2, 5)}`;
  if (c.length > 5) saida += `.${c.slice(5, 8)}`;
  if (c.length > 8) saida += `/${c.slice(8, 12)}`;
  if (c.length > 12) saida += `-${c.slice(12, 14)}`;
  return saida;
}
