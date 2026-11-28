import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, codigoNoPasso, conferirCodigo, novoSegredo } from '../src/core/totp';

describe('código do app autenticador (TOTP)', () => {
  it('bate com o vetor de teste do RFC 6238 (SHA-1)', () => {
    // segredo "12345678901234567890", T = 59 s → 94287082 (8 dígitos); com 6 dígitos, 287082
    const segredo = base32Encode(Buffer.from('12345678901234567890'));
    expect(codigoNoPasso(segredo, Math.floor(59 / 30))).toBe('287082');
    expect(codigoNoPasso(segredo, Math.floor(1111111109 / 30))).toBe('081804');
  });

  it('aceita o passo vizinho (relógio atrasado) e recusa o resto', () => {
    const segredo = novoSegredo();
    const agora = 1_800_000_000_000;
    const passo = Math.floor(agora / 30_000);
    expect(conferirCodigo(segredo, codigoNoPasso(segredo, passo), agora)).toBe(true);
    expect(conferirCodigo(segredo, codigoNoPasso(segredo, passo - 1), agora)).toBe(true);
    expect(conferirCodigo(segredo, codigoNoPasso(segredo, passo - 3), agora)).toBe(false);
    expect(conferirCodigo(segredo, 'abc123', agora)).toBe(false);
  });

  it('base32 vai e volta', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 255, 128, 7]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });
});
