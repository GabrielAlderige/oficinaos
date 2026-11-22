import { describe, expect, it } from 'vitest';
import { assistantQuota } from './assistant';

/** A franquia do assistente: as bordas são onde a cobrança erra. */
describe('franquia do assistente', () => {
  const conta = (usedFromPlan: number, packBalance = 0) => assistantQuota({ included: 600, usedFromPlan, packBalance });

  it('começo do mês: tudo da franquia, sem aviso', () => {
    expect(conta(0)).toMatchObject({ remaining: 600, level: 'OK', nextSource: 'PLAN' });
  });

  it('avisa a partir de 80% (480 de 600), e não antes', () => {
    expect(conta(479).level).toBe('OK');
    expect(conta(480)).toMatchObject({ level: 'WARNING', remaining: 120 });
  });

  it('com pacote guardado, 80% não assusta ninguém', () => {
    expect(conta(500, 300).level).toBe('OK');
  });

  it('a última pergunta da franquia ainda sai do plano', () => {
    expect(conta(599)).toMatchObject({ remaining: 1, nextSource: 'PLAN', level: 'WARNING' });
  });

  it('franquia acabou e sem pacote: acabou', () => {
    expect(conta(600)).toMatchObject({ remaining: 0, level: 'EXHAUSTED', nextSource: null });
  });

  it('franquia acabou com pacote: sai do pacote', () => {
    expect(conta(600, 300)).toMatchObject({ remaining: 300, level: 'ON_PACK', nextSource: 'PACK' });
  });

  it('número fora da curva (uso acima da franquia, saldo negativo) não vira franquia negativa', () => {
    expect(conta(650, -2)).toMatchObject({ usedFromPlan: 600, packBalance: 0, remaining: 0, level: 'EXHAUSTED' });
  });
});
