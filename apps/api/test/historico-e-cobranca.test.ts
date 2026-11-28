import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/db/tenant';
import {
  bearer,
  createCustomer,
  createTestApp,
  createVehicle,
  createWorkOrder,
  signup,
  testDb,
  type TestApp,
  type TestSession,
} from './helpers';

/**
 * A segunda leva do relatório de testes de 27/11: histórico que diz o quê e
 * de quanto para quanto, fiado na entrega e a taxa da maquininha virando
 * despesa.
 */
describe('histórico detalhado, fiado e taxa do cartão', () => {
  let t: TestApp;
  let dono: TestSession;
  let customerId: string;
  let vehicleId: string;

  beforeAll(async () => {
    t = await createTestApp();
    dono = await signup(t.app);
    customerId = (await createCustomer(t.app, dono, { name: 'Marta Lima', whatsapp: '(11) 97777-1111' })).id;
    vehicleId = (await createVehicle(t.app, dono, customerId, { plate: 'HIS1T00' })).id;
  });
  afterAll(async () => {
    await t.app.close();
  });

  const get = (url: string) => t.app.inject({ method: 'GET', url, headers: bearer(dono.accessToken) });
  const post = (url: string, payload: Record<string, unknown> = {}) =>
    t.app.inject({ method: 'POST', url, headers: bearer(dono.accessToken), payload });
  const patch = (url: string, payload: Record<string, unknown>) =>
    t.app.inject({ method: 'PATCH', url, headers: bearer(dono.accessToken), payload });
  type Evento = { type: string; data: Record<string, unknown> };
  const timeline = async (id: string) => (await get(`/api/v1/work-orders/${id}/timeline`)).json().data as Evento[];

  const osComItem = async (precoCents = 20_000) => {
    const os = await createWorkOrder(t.app, dono, {
      customerId,
      vehicleId,
      items: [{ type: 'SERVICE', description: 'Troca de velas', unitPriceCents: precoCents }],
    });
    return os;
  };

  it('a timeline guarda o antes e o depois do item e do desconto', async () => {
    const os = await osComItem();
    const item = os.items[0]!.id;
    expect((await patch(`/api/v1/work-orders/${os.id}/items/${item}`, { unitPriceCents: 25_000 })).statusCode).toBe(200);
    const atual = (await get(`/api/v1/work-orders/${os.number}`)).json();
    const versao = atual.version ?? os.version + 1;
    const desconto = await patch(`/api/v1/work-orders/${os.id}`, { version: versao, discountMode: 'PERCENT', discountValue: 1000 });
    expect(desconto.statusCode, desconto.body).toBe(200);

    const eventos = await timeline(os.id);
    const doItem = eventos.find((e) => e.type === 'ITEMS_CHANGED' && e.data.changed === 'Troca de velas');
    expect(doItem?.data.mudancas).toMatchObject({ unitPriceCents: { from: 20_000, to: 25_000 } });
    const daOs = eventos.find((e) => e.type === 'DETAILS_CHANGED');
    expect(daOs?.data.mudancas).toMatchObject({ discountMode: { from: null, to: 'PERCENT' }, discountValue: { to: 1000 } });
  });

  it('o carro sai fiado: o que falta vence no dia combinado', async () => {
    const os = await osComItem();
    expect((await post(`/api/v1/work-orders/${os.id}/skip-quote`)).statusCode).toBe(200);
    expect((await post(`/api/v1/work-orders/${os.id}/start`)).statusCode).toBe(200);
    expect((await post(`/api/v1/work-orders/${os.id}/complete`)).statusCode).toBe(200);
    const entregue = await post(`/api/v1/work-orders/${os.id}/deliver`, { balanceDueDate: '2099-01-15' });
    expect(entregue.statusCode, entregue.body).toBe(200);

    const { rows } = await withTenant(testDb().db, { organizationId: dono.orgId }, (tx) =>
      tx.execute<{ due_date: string }>(sql`select due_date::text from financial_entries where work_order_id = ${os.id}`),
    );
    expect(rows.map((r) => r.due_date)).toEqual(['2099-01-15']);
  });

  it('pagamento no cartão lança a taxa como despesa paga, e cancelar leva a taxa junto', async () => {
    expect((await patch('/api/v1/organization/settings', { creditFeeBps: 300 })).statusCode).toBe(200);
    const os = await osComItem(10_000);
    expect((await post(`/api/v1/work-orders/${os.id}/skip-quote`)).statusCode).toBe(200);
    const pago = await post(`/api/v1/work-orders/${os.id}/payments`, { method: 'CREDIT_CARD', amountCents: 10_000 });
    expect(pago.statusCode, pago.body).toBe(201);

    const taxas = () =>
      withTenant(testDb().db, { organizationId: dono.orgId }, (tx) =>
        tx.execute<{ amount_cents: string; status: string }>(
          sql`select amount_cents::text, status from financial_entries where direction = 'PAYABLE' and description like 'Taxa da maquininha%OS nº ' || ${os.number}::text`,
        ),
      );
    expect((await taxas()).rows).toEqual([{ amount_cents: '300', status: 'PAID' }]);

    const pagamento = (pago.json() as { data: { id: string }[] }).data[0]!;
    expect((await post(`/api/v1/payments/${pagamento.id}/cancel`, { reason: 'Passou errado' })).statusCode).toBe(200);
    expect((await taxas()).rows).toEqual([{ amount_cents: '300', status: 'CANCELED' }]);
  });

  it('a pergunta do cliente pelo orçamento abre a conversa dele', async () => {
    const os = await osComItem();
    const envio = await post(`/api/v1/work-orders/${os.id}/quotes`, { itemIds: [], message: '' });
    expect(envio.statusCode, envio.body).toBe(201);
    const token = new URL(envio.json().publicUrl).pathname.split('/').pop()!;
    const pergunta = await t.app.inject({
      method: 'POST',
      url: `/api/v1/public/quotes/${token}/questions`,
      payload: { message: 'Dá para trocar só duas velas?' },
    });
    expect(pergunta.statusCode, pergunta.body).toBeLessThan(300);

    const conversas = (await get('/api/v1/messaging/conversations')).json();
    const lista = (conversas.data ?? conversas) as { customerId: string; lastPreview: string | null; unread: number }[];
    const daMarta = lista.find((c) => c.customerId === customerId);
    expect(daMarta?.lastPreview).toContain('Dá para trocar só duas velas?');
    expect(daMarta?.unread).toBeGreaterThan(0);
  });
});
