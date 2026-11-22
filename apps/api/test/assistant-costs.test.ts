import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/db/tenant';
import type { AssistantModel } from '../src/modules/assistant/assistant.service';
import { bearer, createTestApp, signup, testDb, type TestApp, type TestSession } from './helpers';

/**
 * Tela de custo do assistente por oficina (D94), na área da plataforma.
 *
 * Os números são conferidos à mão: o modelo falso diz que cada chamada gastou
 * 1.000 tokens de entrada e 100 de saída. No Opus 5.5 (US$ 4 e US$ 20 por
 * milhão) isso é 6.000 milionésimos de dólar por pergunta.
 */
describe('custo do assistente por oficina (plataforma)', () => {
  let t: TestApp;
  let plataforma: TestSession;
  let oficinaA: TestSession;
  let oficinaB: TestSession;
  let falhar = false;

  const modelo: AssistantModel = async () => {
    if (falhar) throw new Error('a IA caiu');
    return {
      id: 'msg_teste',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1_000, output_tokens: 100, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 },
    } as unknown as BetaMessage;
  };

  const perguntar = (s: TestSession) =>
    t.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: bearer(s.accessToken),
      payload: { messages: [{ role: 'user', content: 'oi' }] },
    });

  const custos = (s: TestSession, mes?: string) =>
    t.app.inject({
      method: 'GET',
      url: `/api/v1/platform/assistant-costs${mes ? `?month=${mes}` : ''}`,
      headers: bearer(s.accessToken),
    });

  const orgId = async (s: TestSession) =>
    ((await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(s.accessToken) })).json() as {
      organization: { id: string };
    }).organization.id;

  beforeAll(async () => {
    t = await createTestApp({}, { assistantModel: modelo });
    plataforma = await signup(t.app);
    await testDb().db.execute(sql`update users set is_platform_admin = true where id = ${plataforma.userId}`);
    oficinaA = await signup(t.app);
    oficinaB = await signup(t.app);

    // A: duas perguntas certas e uma que falhou
    expect((await perguntar(oficinaA)).statusCode).toBe(200);
    expect((await perguntar(oficinaA)).statusCode).toBe(200);
    falhar = true;
    expect((await perguntar(oficinaA)).statusCode).toBe(500);
    falhar = false;

    // B: uma pergunta e um pacote pago
    expect((await perguntar(oficinaB)).statusCode).toBe(200);
    const doc = await t.app.inject({
      method: 'PATCH',
      url: '/api/v1/organization',
      headers: bearer(oficinaB.accessToken),
      payload: { document: '11.222.333/0001-81' },
    });
    expect(doc.statusCode, doc.body).toBe(200);
    const pacote = (await t.app.inject({ method: 'POST', url: '/api/v1/assistant/packs', headers: bearer(oficinaB.accessToken) })).json();
    const idB = await orgId(oficinaB);
    const ref = await withTenant(testDb().db, { organizationId: idB }, async (tx) => {
      const { rows } = await tx.execute<{ provider_charge_id: string }>(
        sql`select provider_charge_id from assistant_packs where id = ${pacote.id}`,
      );
      return rows[0]!.provider_charge_id;
    });
    const pago = await t.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/payments/simulador',
      payload: { event: 'PAYMENT_RECEIVED', providerChargeId: ref, externalId: `evt-${randomUUID()}`, amountCents: 9_900 },
    });
    expect(pago.json().handled).toBe(true);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('soma por oficina: perguntas, falhas, tokens, custo em dólar e em real, e pacote pago', async () => {
    const res = await custos(plataforma);
    expect(res.statusCode, res.body).toBe(200);
    const visao = res.json();
    expect(visao.usdBrl).toBe(5.5);
    expect(visao.included).toBe(600);

    const [idA, idB] = [await orgId(oficinaA), await orgId(oficinaB)];
    const linhaA = visao.rows.find((r: { organizationId: string }) => r.organizationId === idA);
    const linhaB = visao.rows.find((r: { organizationId: string }) => r.organizationId === idB);

    // A: 2 certas + 1 falha (a falha não conta e não gastou token: o modelo nem respondeu)
    // custo por pergunta: 1.000×4 + 100×20 + 200×0,2 (cache) = 6.040 milionésimos de dólar
    expect(linhaA).toMatchObject({
      questionsPlan: 2,
      questionsPack: 0,
      failed: 1,
      calls: 2,
      inputTokens: 2_000,
      outputTokens: 200,
      cacheReadTokens: 400,
      costMicroUsd: 12_080,
      // US$ 0,01208 × 5,5 = R$ 0,066 → 7 centavos
      costBrlCents: 7,
      uncosted: 0,
      packsPaid: 0,
      packRevenueCents: 0,
    });
    expect(linhaB).toMatchObject({ questionsPlan: 1, costMicroUsd: 6_040, packsPaid: 1, packRevenueCents: 9_900 });
    // quem gastou mais vem primeiro (outros testes rodam no mesmo banco: a lista é de TODAS as oficinas)
    const posicao = (id: string) => visao.rows.findIndex((r: { organizationId: string }) => r.organizationId === id);
    expect(posicao(idA)).toBeLessThan(posicao(idB));
    const custosEmOrdem = visao.rows.map((r: { costMicroUsd: number }) => r.costMicroUsd);
    expect(custosEmOrdem).toEqual([...custosEmOrdem].sort((x, y) => y - x));

    // o total é a soma das linhas, e o real sai do total em dólar (não da soma dos arredondamentos)
    const soma = (campo: string) => visao.rows.reduce((t: number, r: Record<string, number>) => t + r[campo]!, 0);
    for (const campo of ['questionsPlan', 'questionsPack', 'failed', 'costMicroUsd', 'packRevenueCents', 'packsPaid']) {
      expect(visao.totals[campo], campo).toBe(soma(campo));
    }
    expect(visao.totals.costBrlCents).toBe(Math.round((visao.totals.costMicroUsd * 5.5) / 10_000));
    const opus = visao.models.find((m: { model: string }) => m.model === 'claude-opus-5-5');
    expect(opus.questions).toBeGreaterThanOrEqual(3);
    // a plataforma não usou o assistente e não aparece
    expect(visao.rows.find((r: { organizationId: string }) => r.organizationId === plataforma.orgId)).toBeUndefined();
  });

  it('outro mês não mistura', async () => {
    const res = await custos(plataforma, '2020-01');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ month: '2020-01', rows: [], totals: { costMicroUsd: 0 } });
    expect((await custos(plataforma, '2026-13')).statusCode, 'mês inválido').toBe(400);
  });

  it('dono de oficina não vê o custo das outras', async () => {
    expect((await custos(oficinaA)).statusCode).toBe(403);
  });
});
