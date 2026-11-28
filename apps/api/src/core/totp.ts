import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Código de 6 dígitos do app autenticador (TOTP, RFC 6238), o mesmo do Google
 * Authenticator, Microsoft Authenticator e 1Password. Feito à mão, com o
 * `crypto` do Node: são 30 linhas, e uma dependência a menos para auditar.
 */

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASSO_SEGUNDOS = 30;
const DIGITOS = 6;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const byte of buffer) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += ALFABETO[(valor << (5 - bits)) & 31];
  return saida;
}

export function base32Decode(texto: string): Buffer {
  const limpo = texto.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const letra of limpo) {
    valor = (valor << 5) | ALFABETO.indexOf(letra);
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Segredo novo: 20 bytes (160 bits), como o RFC recomenda para SHA-1. */
export function novoSegredo(): string {
  return base32Encode(randomBytes(20));
}

export function codigoNoPasso(segredo: string, passo: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const hmac = createHmac('sha1', base32Decode(segredo)).update(contador).digest();
  const deslocamento = hmac[hmac.length - 1]! & 0x0f;
  const numero = (hmac.readUInt32BE(deslocamento) & 0x7fffffff) % 10 ** DIGITOS;
  return String(numero).padStart(DIGITOS, '0');
}

/**
 * Confere o código aceitando um passo antes e um depois (±30 s): relógio de
 * celular atrasado não pode trancar ninguém do lado de fora.
 */
export function conferirCodigo(segredo: string, codigo: string, agora = Date.now()): boolean {
  const digitado = codigo.replace(/\s/g, '');
  if (!/^\d{6}$/.test(digitado)) return false;
  const passo = Math.floor(agora / 1000 / PASSO_SEGUNDOS);
  for (const desvio of [-1, 0, 1]) {
    const esperado = codigoNoPasso(segredo, passo + desvio);
    if (timingSafeEqual(Buffer.from(esperado), Buffer.from(digitado))) return true;
  }
  return false;
}

/** O link que o app lê pelo QR: `otpauth://totp/OficinaOS:email?secret=…&issuer=OficinaOS`. */
export function linkDoApp(segredo: string, email: string): string {
  const rotulo = encodeURIComponent(`OficinaOS:${email}`);
  return `otpauth://totp/${rotulo}?secret=${segredo}&issuer=OficinaOS&algorithm=SHA1&digits=${DIGITOS}&period=${PASSO_SEGUNDOS}`;
}

/** Códigos de recuperação: para quando o celular some. Formato `abcd-efgh`. */
export function novosCodigosDeRecuperacao(quantos = 8): string[] {
  return Array.from({ length: quantos }, () => {
    const bruto = base32Encode(randomBytes(5)).toLowerCase().slice(0, 8);
    return `${bruto.slice(0, 4)}-${bruto.slice(4)}`;
  });
}

export const normalizarRecuperacao = (codigo: string) => codigo.toLowerCase().replace(/[^a-z2-7]/g, '');
