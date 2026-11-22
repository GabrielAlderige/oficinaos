import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { dayKey } from '@oficinaos/shared';
import { readTimezone } from '../src/core/org-settings';
import { assistantUsage } from '../src/db/schema';
import { withTenant } from '../src/db/tenant';
import type { AssistantModel } from '../src/modules/assistant/assistant.service';
import { addMember, bearer, createTestApp, signup, testDb, type TestApp, type TestSession } from './helpers';

/**
 * Franquia do assistente com IA: 600 perguntas no mês incluídas no Nitro e,
 * depois, pacote pré-pago. O que precisa ficar provado:
 * - cada pergunta grava tokens e custo real;
 * - pergunta que falha não conta;
 * - acabou a franquia: 402 ANTES de chamar a IA (nenhum centavo gasto);
 * - o sino avisa em 80% uma vez só;
 * - o pacote só vale com o aviso de PAGO do gateway, e o reenvio não dobra.
 */
describe('franquia do assistente com IA', () => {
  let t: TestApp;
  let dono: TestSession;
  let chamadas = 0;

  /** O modelo falso responde sempre "ok", dizendo quantos tokens gastou. */
  const modeloQueResponde: AssistantModel = async (_params: MessageCreateParamsNonStreaming) => {
    chamadas += 1;
    return {
      id: 'msg_teste',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1_000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    } as unknown as BetaMessage;
  };

  async function subir(model: AssistantModel = modeloQueResponde) {
    chamadas = 0;
    t = await createTestApp({}, { assistantModel: model });
    dono = await signup(t.app);
  }

  afterEach(async () => {
    await t?.app.close();
  });

  const perguntar = (s: TestSession = dono) =>
    t.app.inject({
      method: 'POST',
      url: '/api/v1/assistant/chat',
      headers: bearer(s.accessToken),
      payload: { messages: [{ role: 'user', content: 'oi' }] },
    });

  const status = async () =>
    (await t.app.inject({ method: 'GET', url: '/api/v1/assistant/status', headers: bearer(dono.accessToken) })).json();

  const orgId = async () =>
    ((await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(dono.accessToken) })).json() as {
      organization: { id: string };
    }).organization.id;

  /** Simula perguntas já feitas no mês, sem chamar a IA 600 vezes. */
  async function jaUsou(quantas: number, source: 'PLAN' | 'PACK' = 'PLAN') {
    const organizationId = await orgId();
    await withTenant(testDb().db, { organizationId }, async (tx) => {
      const mes = dayKey(new Date(), await readTimezone(tx, organizationId)).slice(0, 7);
      await tx.insert(assistantUsage).values(
        Array.from({ length: quantas }, () => ({ organizationId, month: mes, source, status: 'DONE' as const, model: 'claude-opus-5-5' })),
      );
    });
  }

  async function linhasDeUso() {
    const organizationId = await orgId();
    return withTenant(testDb().db, { organizationId }, (tx) =>
      tx.select().from(assistantUsage).where(sql`${assistantUsage.organizationId} = ${organizationId}`),
    );
  }

  it('cada pergunta grava os tokens e o custo real, e conta na franquia', async () => {
    await subir();
    expect((await status()).month).toMatchObject({ included: 600, usedFromPlan: 0, remaining: 600, level: 'OK' });

    expect((await perguntar()).statusCode).toBe(200);

    const [linha] = await linhasDeUso();
    // Opus 5.5: 1.000 × US$ 4 + 100 × US$ 20 por milhão = 6.000 milionésimos de dólar
    expect(linha).toMatchObject({ status: 'DONE', source: 'PLAN', calls: 1, inputTokens: 1_000, outputTokens: 100, costMicroUsd: 6_000 });
    expect((await status()).month).toMatchObject({ usedFromPlan: 1, remaining: 599 });
  });

  it('pergunta que falha devolve a vaga', async () => {
    await subir(async () => {
      throw new Error('a IA caiu');
    });
    expect((await perguntar()).statusCode).toBe(500);
    const [linha] = await linhasDeUso();
    expect(linha?.status).toBe('FAILED');
    expect((await status()).month.usedFromPlan, 'não conta na franquia').toBe(0);
  });

  it('acabou a franquia: 402 antes de chamar a IA', async () => {
    await subir();
    await jaUsou(600);
    const res = await perguntar();
    expect(res.statusCode).toBe(402);
    expect(res.json().code).toBe('ASSISTANT_QUOTA_EXHAUSTED');
    expect(chamadas, 'nenhuma chamada paga à IA').toBe(0);
    expect((await status()).month).toMatchObject({ remaining: 0, level: 'EXHAUSTED' });
  });

  it('em 80% o sino toca uma vez só, e o dono recebe e-mail', async () => {
    await subir();
    const mecanico = await addMember(t.app, dono, 'MECHANIC', 'Zé');
    await jaUsou(479);

    expect((await perguntar()).statusCode).toBe(200); // a 480ª cruza os 80%
    expect((await perguntar()).statusCode).toBe(200); // a 481ª não avisa de novo

    const sino = async (s: TestSession) =>
      (
        (await t.app.inject({ method: 'GET', url: '/api/v1/notifications', headers: bearer(s.accessToken) })).json() as {
          data: { type: string; title: string }[];
        }
      ).data.filter((n) => n.type.startsWith('ASSISTANT_'));
    const doDono = await sino(dono);
    expect(doDono).toHaveLength(1);
    expect(doDono[0]).toMatchObject({ type: 'ASSISTANT_QUOTA_WARNING', title: 'Assistente: restam 120 perguntas no mês' });
    expect(await sino(mecanico), 'quem não cuida do plano não recebe').toHaveLength(0);

    const emails = t.email.sent.filter((e) => e.subject.includes('assistente'));
    expect(emails).toHaveLength(1);
    expect(emails[0]!.text).toContain('pacote de 300 perguntas');
  });

  it('pacote: Pix pendente, libera só com o aviso de pago, reenvio não dobra, e a pergunta sai do pacote', async () => {
    await subir();
    const mecanico = await addMember(t.app, dono, 'MECHANIC', 'Zé');
    const comprar = (s: TestSession = dono) =>
      t.app.inject({ method: 'POST', url: '/api/v1/assistant/packs', headers: bearer(s.accessToken) });

    // sem CPF/CNPJ o gateway não cobra: a mensagem diz onde preencher
    expect((await comprar()).statusCode).toBe(422);
    const doc = await t.app.inject({
      method: 'PATCH',
      url: '/api/v1/organization',
      headers: bearer(dono.accessToken),
      payload: { document: '11.222.333/0001-81' },
    });
    expect(doc.statusCode, doc.body).toBe(200);

    expect((await comprar(mecanico)).statusCode, 'mecânico não compra').toBe(403);

    const primeira = await comprar();
    expect(primeira.statusCode, primeira.body).toBe(201);
    const pacote = primeira.json();
    expect(pacote).toMatchObject({ questions: 300, priceCents: 9_900, status: 'PENDING', simulated: true });
    expect(pacote.pixPayload).toBeTruthy();
    expect((await comprar()).json().id, 'clique duplo devolve o mesmo pacote').toBe(pacote.id);

    await jaUsou(600);
    expect((await status()).month.packBalance, 'pendente não vale').toBe(0);
    expect((await perguntar()).statusCode).toBe(402);

    const organizationId = await orgId();
    const ref = await withTenant(testDb().db, { organizationId }, async (tx) => {
      const { rows } = await tx.execute<{ provider_charge_id: string }>(
        sql`select provider_charge_id from assistant_packs where id = ${pacote.id}`,
      );
      return rows[0]!.provider_charge_id;
    });
    const avisar = () =>
      t.app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/payments/simulador',
        payload: { event: 'PAYMENT_RECEIVED', providerChargeId: ref, externalId: `evt-${ref}`, amountCents: 9_900 },
      });
    expect((await avisar()).json()).toEqual({ handled: true, reason: 'pacote do assistente liberado' });
    expect((await avisar()).json().reason, 'reenvio do gateway').toBe('aviso repetido');

    expect((await status()).month).toMatchObject({ packBalance: 300, remaining: 300, level: 'ON_PACK' });
    expect((await status()).pendingPack).toBeNull();

    expect((await perguntar()).statusCode).toBe(200);
    const deste = (await linhasDeUso()).filter((l) => l.calls > 0);
    expect(deste.map((l) => l.source)).toEqual(['PACK']);
    expect((await status()).month.packBalance).toBe(299);
  });

  it('Pix vencido sai da tela e comprar de novo gera outro; clique duplo durante a geração não duplica', async () => {
    await subir();
    const doc = await t.app.inject({
      method: 'PATCH',
      url: '/api/v1/organization',
      headers: bearer(dono.accessToken),
      payload: { document: '11.222.333/0001-81' },
    });
    expect(doc.statusCode, doc.body).toBe(200);
    const comprar = () => t.app.inject({ method: 'POST', url: '/api/v1/assistant/packs', headers: bearer(dono.accessToken) });
    const organizationId = await orgId();
    const noBanco = (consulta: ReturnType<typeof sql>) =>
      withTenant(testDb().db, { organizationId }, async (tx) => (await tx.execute<Record<string, unknown>>(consulta)).rows);

    const primeiro = (await comprar()).json();
    // quatro dias depois, sem ninguém pagar e sem aviso do gateway
    await noBanco(sql`update assistant_packs set created_at = now() - interval '4 days' where id = ${primeiro.id}`);
    expect((await status()).pendingPack, 'Pix vencido não aparece').toBeNull();

    const segundo = await comprar();
    expect(segundo.statusCode, segundo.body).toBe(201);
    expect(segundo.json().id, 'gera uma cobrança nova').not.toBe(primeiro.id);
    const situacoes = await noBanco(sql`select id, status from assistant_packs order by created_at`);
    expect(situacoes.map((l) => l.status)).toEqual(['EXPIRED', 'PENDING']);
    expect((await status()).pendingPack.id).toBe(segundo.json().id);

    // um pacote ainda sem cobrança, criado agora: é o primeiro clique falando com o gateway
    await noBanco(sql`update assistant_packs set status = 'CANCELED' where status = 'PENDING'`);
    await noBanco(
      sql`insert into assistant_packs (id, organization_id, questions, price_cents, provider) values (gen_random_uuid(), ${organizationId}, 300, 9900, 'simulador')`,
    );
    const duplo = await comprar();
    expect(duplo.statusCode, 'o segundo clique espera, não gera outra cobrança').toBe(409);
  });
});
