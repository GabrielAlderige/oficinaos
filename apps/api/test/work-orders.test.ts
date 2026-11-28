import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/db/tenant';
import {
  addMember,
  bearer,
  createCustomer,
  createPart,
  createTestApp,
  createVehicle,
  createWorkOrder,
  signup,
  testDb,
  type TestApp,
  type TestSession,
  type TestWorkOrder,
} from './helpers';

describe('ordem de serviço', () => {
  let t: TestApp;
  let owner: TestSession;
  let customerId: string;
  let vehicleId: string;
  let serviceId: string;
  let partId: string;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await signup(t.app);
    const customer = await createCustomer(t.app, owner, { name: 'João Pereira', whatsapp: '(11) 98765-4321' });
    customerId = customer.id;
    vehicleId = (await createVehicle(t.app, owner, customerId, { plate: 'ABC1C34' })).id;

    const service = await t.app.inject({
      method: 'POST',
      url: '/api/v1/services',
      headers: bearer(owner.accessToken),
      payload: { name: 'Troca de óleo', priceCents: 12000, estimatedMinutes: 30 },
    });
    serviceId = service.json().id;
    partId = (await createPart(t.app, owner, { name: 'Filtro de óleo', salePriceCents: 3500, initialQuantity: 10, initialUnitCostCents: 2000 })).id;
  });
  afterAll(async () => {
    await t.app.close();
  });

  const get = (url: string, s: TestSession = owner) => t.app.inject({ method: 'GET', url, headers: bearer(s.accessToken) });
  const post = (url: string, payload: Record<string, unknown>, s: TestSession = owner) =>
    t.app.inject({ method: 'POST', url, headers: bearer(s.accessToken), payload });
  const patch = (url: string, payload: Record<string, unknown>, s: TestSession = owner) =>
    t.app.inject({ method: 'PATCH', url, headers: bearer(s.accessToken), payload });
  const base = () => ({ customerId, vehicleId });

  describe('abertura', () => {
    it('numera por oficina, em sequência, e começa aberta', async () => {
      const s = await signup(t.app);
      const c = await createCustomer(t.app, s);
      const v = await createVehicle(t.app, s, c.id);
      const first = await createWorkOrder(t.app, s, { customerId: c.id, vehicleId: v.id, complaint: 'Barulho ao frear' });
      const second = await createWorkOrder(t.app, s, { customerId: c.id, vehicleId: v.id });
      expect(first.number).toBe(1);
      expect(second.number).toBe(2);
      expect(first).toMatchObject({ status: 'OPEN', paymentStatus: 'UNPAID', complaint: 'Barulho ao frear' });
      // a oficina nova começa do 1: a numeração é por oficina
      expect((await createWorkOrder(t.app, owner, base())).number).toBeGreaterThan(0);
    });

    it('veículo de outro cliente é recusado', async () => {
      const outro = await createCustomer(t.app, owner, { name: 'Maria' });
      const res = await post('/api/v1/work-orders', { customerId: outro.id, vehicleId });
      expect(res.statusCode).toBe(400);
      expect(res.json().errors[0]).toMatchObject({ path: 'body.vehicleId' });
    });

    it('duas pessoas abrindo ao mesmo tempo não repetem número', async () => {
      const s = await signup(t.app);
      const c = await createCustomer(t.app, s);
      const v = await createVehicle(t.app, s, c.id);
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          t.app.inject({ method: 'POST', url: '/api/v1/work-orders', headers: bearer(s.accessToken), payload: { customerId: c.id, vehicleId: v.id } }),
        ),
      );
      expect(results.every((r) => r.statusCode === 201)).toBe(true);
      const numbers = results.map((r) => r.json().number as number).sort((a, b) => a - b);
      expect(numbers).toEqual([1, 2, 3, 4, 5, 6]);
    });
  });

  describe('itens e totais', () => {
    it('puxa preço, código e marca do catálogo e soma separando peça de serviço', async () => {
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [
          { type: 'SERVICE', serviceId },
          { type: 'PART', partId, quantity: 2 },
        ],
      });
      expect(os.items).toHaveLength(2);
      expect(os.items[0]).toMatchObject({ description: 'Troca de óleo', totalCents: 12000 });
      expect(os.items[1]).toMatchObject({ description: 'Filtro de óleo', totalCents: 7000 });
      expect(os.totals).toMatchObject({
        servicesSubtotalCents: 12000,
        partsSubtotalCents: 7000,
        subtotalCents: 19000,
        discountCents: 0,
        totalCents: 19000,
      });
    });

    it('item avulso exige preço; com preço, entra', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      const sem = await post(`/api/v1/work-orders/${os.id}/items`, { type: 'SERVICE', description: 'Lavagem do motor' });
      expect(sem.statusCode).toBe(400);
      expect(sem.json().errors[0].path).toBe('body.unitPriceCents');

      const com = await post(`/api/v1/work-orders/${os.id}/items`, {
        type: 'SERVICE',
        description: 'Lavagem do motor',
        unitPriceCents: 8000,
      });
      expect(com.statusCode).toBe(201);
      expect(com.json().totals.totalCents).toBe(8000);
    });

    it('quantidade fracionada e desconto de linha entram na conta', async () => {
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [{ type: 'PART', partId, quantity: 4.5, unitPriceCents: 4200, discountCents: 900 }],
      });
      // 4,5 × R$ 42,00 = R$ 189,00 − R$ 9,00 = R$ 180,00
      expect(os.items[0]!.totalCents).toBe(18000);
      expect(os.totals.totalCents).toBe(18000);
    });

    it('remover item recalcula o total', async () => {
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [{ type: 'SERVICE', serviceId }, { type: 'PART', partId }],
      });
      const res = await t.app.inject({
        method: 'DELETE',
        url: `/api/v1/work-orders/${os.id}/items/${os.items[1]!.id}`,
        headers: bearer(owner.accessToken),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().totals).toMatchObject({ partsSubtotalCents: 0, totalCents: 12000 });
    });

    it('a API ignora total enviado pelo front e recalcula', async () => {
      const os = await createWorkOrder(t.app, owner, { ...base(), items: [{ type: 'SERVICE', serviceId }] });
      const res = await patch(`/api/v1/work-orders/${os.id}/items/${os.items[0]!.id}`, {
        quantity: 3,
        totalCents: 1,
        unitPriceCents: 10000,
      });
      expect(res.json().totals.totalCents).toBe(30000);
      // o total da LINHA também é recalculado e regravado: a OS impressa bate com a soma
      expect(res.json().items[0].totalCents).toBe(30000);
    });
  });

  /**
   * Executar sem orçamento (E34).
   *
   * A oficina real faz serviço pequeno no combinado de boca, e sem esta saída
   * a OS ficava PRESA em "aguardando orçamento". O que precisa ficar provado é
   * que pular NÃO é só mudar a etiqueta: sem aprovar os itens, a OS chegaria
   * ao fim com total aprovado zero, sem baixa de estoque e sem conta a receber.
   */
  describe('executar sem orçamento', () => {
    it('destrava a OS, aprova os itens e reserva a peça', async () => {
      const peca = await createPart(t.app, owner, { name: 'Correia', salePriceCents: 8_000, initialQuantity: 5 });
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [{ type: 'SERVICE', serviceId, unitPriceCents: 20_000 }, { type: 'PART', partId: peca.id, quantity: 2 }],
      });

      // o buraco: sem orçamento não havia caminho nenhum para a execução
      const direto = await post(`/api/v1/work-orders/${os.id}/start`, {});
      expect(direto.statusCode, 'executar direto continua proibido').toBe(409);

      const pulado = await post(`/api/v1/work-orders/${os.id}/skip-quote`, {});
      expect(pulado.statusCode, pulado.body).toBe(200);
      const depois = pulado.json();
      expect(depois.status).toBe('APPROVED');
      expect(depois.approvedAt, 'ficou a data de quando foi liberado').not.toBeNull();
      expect(
        depois.items.every((item: { approvalStatus: string }) => item.approvalStatus === 'APPROVED'),
        'o combinado de boca vale como aprovação dos itens',
      ).toBe(true);
      expect(depois.totals.approvedTotalCents, 'e o total aprovado deixa de ser zero').toBe(36_000);
      expect(depois.items[1].reservedQuantity, 'a peça fica reservada, como em qualquer aprovação').toBe(2);

      // e o caminho segue normal até o fim
      expect((await post(`/api/v1/work-orders/${os.id}/start`, {})).statusCode).toBe(200);
      const finalizada = await post(`/api/v1/work-orders/${os.id}/complete`, {});
      expect(finalizada.statusCode, finalizada.body).toBe(200);
      expect(finalizada.json().totals.totalCents).toBe(36_000);
    });

    it('fica na timeline quem liberou sem orçamento', async () => {
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [{ type: 'SERVICE', serviceId, unitPriceCents: 10_000 }],
      });
      await post(`/api/v1/work-orders/${os.id}/skip-quote`, {});

      const timeline = await get(`/api/v1/work-orders/${os.id}/timeline`);
      const evento = (timeline.json().data as { type: string; data?: { to?: string } }[]).find(
        (linha) => linha.data?.to === 'APPROVED',
      );
      expect(evento, 'a decisão de liberar sem orçamento não pode ser invisível').toBeDefined();
    });

    it('depois de aprovada não há o que pular', async () => {
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [{ type: 'SERVICE', serviceId, unitPriceCents: 10_000 }],
      });
      await post(`/api/v1/work-orders/${os.id}/skip-quote`, {});
      const denovo = await post(`/api/v1/work-orders/${os.id}/skip-quote`, {});
      expect(denovo.statusCode).toBe(409);
    });
  });

  describe('desconto', () => {
    const withSubtotal = async (s: TestSession = owner): Promise<TestWorkOrder> =>
      createWorkOrder(t.app, s, { ...base(), items: [{ type: 'SERVICE', serviceId, unitPriceCents: 100000 }] });

    it('percentual e valor; desconto maior que o total é recusado, não zera a OS', async () => {
      const os = await withSubtotal();
      const percent = await patch(`/api/v1/work-orders/${os.id}`, { version: os.version, discountMode: 'PERCENT', discountValue: 1000 });
      expect(percent.json().totals).toMatchObject({ discountCents: 10000, totalCents: 90000 });

      // "150%" e R$ 5.000 numa OS de R$ 1.000 eram aceitos e a OS ia a zero sem aviso
      const exagerado = await patch(`/api/v1/work-orders/${os.id}`, {
        version: percent.json().version,
        discountMode: 'AMOUNT',
        discountValue: 500000,
      });
      expect(exagerado.statusCode).toBe(400);
      expect(exagerado.body).toContain('passa do total');
      const centoECinquenta = await patch(`/api/v1/work-orders/${os.id}`, {
        version: percent.json().version,
        discountMode: 'PERCENT',
        discountValue: 15000,
      });
      expect(centoECinquenta.statusCode).toBe(400);
      expect(centoECinquenta.body).toContain('100%');
    });

    it('desconto do item maior que o próprio item é recusado', async () => {
      const os = await withSubtotal();
      const itemId = os.items[0]!.id;
      const res = await patch(`/api/v1/work-orders/${os.id}/items/${itemId}`, { discountCents: 100001 });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('passa do valor do item');
      expect((await patch(`/api/v1/work-orders/${os.id}/items/${itemId}`, { discountCents: 100000 })).statusCode).toBe(200);
    });

    it('o desconto sobrevive a qualquer outra edição da OS', async () => {
      const os = await withSubtotal();
      const comDesconto = await patch(`/api/v1/work-orders/${os.id}`, {
        version: os.version,
        discountMode: 'AMOUNT',
        discountValue: 10000,
      });
      expect(comDesconto.json().totals).toMatchObject({ discountCents: 10000, totalCents: 90000 });

      // mexer em QUALQUER outro campo recalculava o total sem o desconto — que
      // continuava gravado. A tela mostrava "−R$ 100" e a OS cobrava os R$ 100
      const outraCoisa = await patch(`/api/v1/work-orders/${os.id}`, {
        version: comDesconto.json().version,
        diagnosis: 'Pastilha gasta',
      });
      expect(outraCoisa.json().discountMode, 'o desconto continua guardado').toBe('AMOUNT');
      expect(outraCoisa.json().totals, 'e continua valendo na conta').toMatchObject({
        discountCents: 10000,
        totalCents: 90000,
      });

      // e o mesmo vale para o acréscimo
      const comAcrescimo = await patch(`/api/v1/work-orders/${os.id}`, {
        version: outraCoisa.json().version,
        surchargeCents: 5000,
      });
      expect(comAcrescimo.json().totals).toMatchObject({ totalCents: 95000 });
      const depois = await patch(`/api/v1/work-orders/${os.id}`, {
        version: comAcrescimo.json().version,
        internalNotes: 'cliente avisado',
      });
      expect(depois.json().totals, 'acréscimo também não pode evaporar').toMatchObject({ totalCents: 95000 });
    });

    it('atendente não passa do limite da oficina; gerente não tem limite', async () => {
      const attendant = await addMember(t.app, owner, 'ATTENDANT');
      const os = await withSubtotal();
      const acima = await patch(`/api/v1/work-orders/${os.id}`, { version: os.version, discountMode: 'AMOUNT', discountValue: 15000 }, attendant);
      expect(acima.statusCode).toBe(403);
      expect(acima.json()).toMatchObject({ code: 'DISCOUNT_ABOVE_LIMIT', errors: [{ path: 'body.discountValue' }] });

      const noLimite = await patch(`/api/v1/work-orders/${os.id}`, { version: os.version, discountMode: 'AMOUNT', discountValue: 10000 }, attendant);
      expect(noLimite.statusCode, noLimite.body).toBe(200);

      const manager = await addMember(t.app, owner, 'MANAGER');
      const gerente = await patch(
        `/api/v1/work-orders/${os.id}`,
        { version: noLimite.json().version, discountMode: 'PERCENT', discountValue: 5000 },
        manager,
      );
      expect(gerente.json().totals).toMatchObject({ discountCents: 50000, totalCents: 50000 });
    });
  });

  describe('edição concorrente', () => {
    it('versão velha é recusada com 409, e a nova passa', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      const primeira = await patch(`/api/v1/work-orders/${os.id}`, { version: os.version, diagnosis: 'Pastilha gasta' });
      expect(primeira.statusCode).toBe(200);

      const velha = await patch(`/api/v1/work-orders/${os.id}`, { version: os.version, diagnosis: 'Outro diagnóstico' });
      expect(velha.statusCode).toBe(409);
      expect(velha.json().code).toBe('WORK_ORDER_VERSION_CONFLICT');

      const nova = await patch(`/api/v1/work-orders/${os.id}`, { version: primeira.json().version, diagnosis: 'Pastilha e disco' });
      expect(nova.json().diagnosis).toBe('Pastilha e disco');
    });
  });

  describe('máquina de estados', () => {
    it('diagnóstico anda na ordem e a ação fora de hora dá 409', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      expect((await post(`/api/v1/work-orders/${os.id}/complete`, {})).statusCode).toBe(409);

      const diag = await post(`/api/v1/work-orders/${os.id}/start-diagnosis`, {});
      expect(diag.json().status).toBe('DIAGNOSING');
      const fim = await post(`/api/v1/work-orders/${os.id}/finish-diagnosis`, {});
      expect(fim.json().status).toBe('AWAITING_QUOTE');

      const denovo = await post(`/api/v1/work-orders/${os.id}/start-diagnosis`, {});
      expect(denovo.statusCode).toBe(409);
      expect(denovo.json().code).toBe('INVALID_TRANSITION');
    });

    it('cancelar exige motivo, registra e fecha a OS para mudanças', async () => {
      const os = await createWorkOrder(t.app, owner, { ...base(), items: [{ type: 'SERVICE', serviceId }] });
      const semMotivo = await post(`/api/v1/work-orders/${os.id}/cancel`, {});
      expect(semMotivo.statusCode).toBe(400);

      const cancelada = await post(`/api/v1/work-orders/${os.id}/cancel`, { reason: 'Cliente desistiu do serviço' });
      expect(cancelada.json()).toMatchObject({ status: 'CANCELED', cancelReason: 'Cliente desistiu do serviço' });

      const depois = await post(`/api/v1/work-orders/${os.id}/items`, { type: 'SERVICE', serviceId });
      expect(depois.statusCode).toBe(409);
      expect(depois.json().code).toBe('WORK_ORDER_NOT_EDITABLE');
    });

    it('mecânico mexe no diagnóstico, mas não entrega nem cancela', async () => {
      const mechanic = await addMember(t.app, owner, 'MECHANIC');
      const os = await createWorkOrder(t.app, owner, base());
      expect((await post(`/api/v1/work-orders/${os.id}/start-diagnosis`, {}, mechanic)).statusCode).toBe(200);
      expect((await post(`/api/v1/work-orders/${os.id}/deliver`, {}, mechanic)).statusCode).toBe(403);
      expect((await post(`/api/v1/work-orders/${os.id}/cancel`, { reason: 'qualquer motivo' }, mechanic)).statusCode).toBe(403);
    });
  });

  describe('timeline e check-in', () => {
    it('a timeline conta o que aconteceu, na ordem inversa', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      await post(`/api/v1/work-orders/${os.id}/start-diagnosis`, {});
      await post(`/api/v1/work-orders/${os.id}/notes`, { text: 'Cliente autorizou por telefone' });

      const events = (await get(`/api/v1/work-orders/${os.id}/timeline`)).json().data as { type: string; actorName: string | null; data: Record<string, unknown> }[];
      expect(events.map((e) => e.type)).toEqual(['NOTE', 'STATUS_CHANGED', 'CREATED']);
      expect(events[0]).toMatchObject({ actorName: 'Dono Teste', data: { text: 'Cliente autorizou por telefone' } });
      expect(events[1]!.data).toMatchObject({ from: 'OPEN', to: 'DIAGNOSING' });
    });

    it('check-in guarda checklist, avaria, combustível e atualiza o km da OS', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      const res = await post(`/api/v1/work-orders/${os.id}/inspections`, {
        type: 'CHECK_IN',
        odometerKm: 82000,
        fuelLevel: 4,
        checklist: [
          { key: 'tires', label: 'Pneus e estepe', state: 'ISSUE', note: 'Dianteiros gastos' },
          { key: 'lights', label: 'Faróis e lanternas', state: 'OK' },
        ],
        damages: [{ zone: 'FRONT_LEFT', kind: 'SCRATCH', note: 'Risco na porta' }],
        accessories: ['Estepe', 'Macaco'],
      });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json()).toMatchObject({ type: 'CHECK_IN', odometerKm: 82000, fuelLevel: 4, accessories: ['Estepe', 'Macaco'] });

      expect((await get(`/api/v1/work-orders/${os.number}`)).json().odometerKm).toBe(82000);
      const events = (await get(`/api/v1/work-orders/${os.id}/timeline`)).json().data as { type: string; data: Record<string, unknown> }[];
      expect(events[0]).toMatchObject({ type: 'CHECK_IN', data: { issues: 1, damages: 1 } });
    });

    it('o km do check-in vira o km do veículo, com histórico', async () => {
      const c = await createCustomer(t.app, owner, { name: 'Dona do Corsa' });
      const v = await createVehicle(t.app, owner, c.id, { plate: 'KMS1A11', odometerKm: 50000 });
      const os = await createWorkOrder(t.app, owner, { customerId: c.id, vehicleId: v.id });

      const res = await post(`/api/v1/work-orders/${os.id}/inspections`, { type: 'CHECK_IN', odometerKm: 61000 });
      expect(res.statusCode, res.body).toBe(201);

      const vehicle = (await get(`/api/v1/vehicles/${v.id}`)).json();
      expect(vehicle.odometerKm).toBe(61000);
      const readings = (await get(`/api/v1/vehicles/${v.id}/odometer-readings`)).json().data as { km: number; source: string }[];
      expect(readings[0]).toMatchObject({ km: 61000, source: 'CHECK_IN' });
    });

    it('km menor que o último pede confirmação (mesma regra do cadastro)', async () => {
      const c = await createCustomer(t.app, owner, { name: 'Dono do Gol' });
      const v = await createVehicle(t.app, owner, c.id, { plate: 'KMS2B22', odometerKm: 90000 });
      const os = await createWorkOrder(t.app, owner, { customerId: c.id, vehicleId: v.id });

      const recusado = await post(`/api/v1/work-orders/${os.id}/inspections`, { type: 'CHECK_IN', odometerKm: 80000 });
      expect(recusado.statusCode).toBe(422);
      expect(recusado.json()).toMatchObject({ code: 'ODOMETER_DECREASE', errors: [{ path: 'body.odometerKm' }] });

      const confirmado = await post(`/api/v1/work-orders/${os.id}/inspections`, {
        type: 'CHECK_IN',
        odometerKm: 80000,
        confirmOdometerDecrease: true,
      });
      expect(confirmado.statusCode).toBe(201);
      expect((await get(`/api/v1/vehicles/${v.id}`)).json().odometerKm).toBe(80000);
    });
  });

  describe('listagem, quadro e permissões', () => {
    it('lista por situação e acha pela placa e pelo número', async () => {
      const s = await signup(t.app);
      const c = await createCustomer(t.app, s, { name: 'Carlos Souza' });
      const v = await createVehicle(t.app, s, c.id, { plate: 'XYZ9A88' });
      const os = await createWorkOrder(t.app, s, { customerId: c.id, vehicleId: v.id });
      await post(`/api/v1/work-orders/${os.id}/cancel`, { reason: 'Teste de filtro' }, s);
      const aberta = await createWorkOrder(t.app, s, { customerId: c.id, vehicleId: v.id });

      const ativas = (await get('/api/v1/work-orders', s)).json();
      expect(ativas.data.map((o: { number: number }) => o.number)).toEqual([aberta.number]);
      expect((await get('/api/v1/work-orders?status=CANCELED', s)).json().data).toHaveLength(1);
      expect((await get('/api/v1/work-orders?status=all', s)).json().meta.total).toBe(2);
      expect((await get('/api/v1/work-orders?q=XYZ9A88', s)).json().data).toHaveLength(1);
      expect((await get(`/api/v1/work-orders?q=${aberta.number}&status=all`, s)).json().data[0].number).toBe(aberta.number);
      expect((await get('/api/v1/work-orders?q=carlos', s)).json().data).toHaveLength(1);

      const board = (await get('/api/v1/work-orders/board', s)).json();
      expect(board.activeTotal).toBe(1);
      expect(board.counts).toEqual(expect.arrayContaining([{ status: 'CANCELED', count: 1 }, { status: 'OPEN', count: 1 }]));
    });

    it('recorta por dia, semana, mês ou intervalo no relógio da oficina, pela abertura ou pela entrega', async () => {
      const s = await signup(t.app);
      const c = await createCustomer(t.app, s, { name: 'Período Teste' });
      const v = await createVehicle(t.app, s, c.id, { plate: 'PER1O00' });
      const velha = await createWorkOrder(t.app, s, { customerId: c.id, vehicleId: v.id });
      const nova = await createWorkOrder(t.app, s, { customerId: c.id, vehicleId: v.id });
      // a velha entrou em 10/03/2026 às 23h30 de São Paulo (02h30 do dia 11 em UTC)
      // e foi entregue em 20/03; a nova é de hoje e não saiu
      await withTenant(testDb().db, { organizationId: s.orgId }, (tx) =>
        tx.execute(sql`
          update work_orders set opened_at = '2026-03-11T02:30:00Z',
                                 completed_at = '2026-03-20T15:00:00Z',
                                 delivered_at = '2026-03-20T18:00:00Z'
          where id = ${velha.id}
        `),
      );
      const numeros = async (query: string) =>
        (await get(`/api/v1/work-orders?status=all&${query}`, s)).json().data.map((o: { number: number }) => o.number);

      // sem período, vem tudo
      expect(await numeros('')).toEqual([nova.number, velha.number]);
      expect(await numeros('period=today')).toEqual([nova.number]);
      expect(await numeros('period=week')).toEqual([nova.number]);
      expect(await numeros('period=month')).toEqual([nova.number]);
      // o dia é o da oficina: 23h30 de 10/03 é dia 10, não 11
      expect(await numeros('period=custom&fromDay=2026-03-10&toDay=2026-03-10')).toEqual([velha.number]);
      expect(await numeros('period=custom&fromDay=2026-03-11&toDay=2026-03-11')).toEqual([]);
      // semana de segunda 09/03 a domingo 15/03 e o mês de março
      expect(await numeros('period=custom&fromDay=2026-03-09&toDay=2026-03-15')).toEqual([velha.number]);
      expect(await numeros('period=custom&fromDay=2026-03-01&toDay=2026-03-31')).toEqual([velha.number]);
      // pela entrega: a velha saiu em 20/03; a nova nem saiu, então não entra em período nenhum
      expect(await numeros('period=custom&fromDay=2026-03-10&toDay=2026-03-10&dateBy=delivered')).toEqual([]);
      expect(await numeros('period=custom&fromDay=2026-03-20&toDay=2026-03-20&dateBy=delivered')).toEqual([velha.number]);
      expect(await numeros('period=custom&fromDay=2026-03-20&toDay=2026-03-20&dateBy=completed')).toEqual([velha.number]);
      expect(await numeros('period=today&dateBy=delivered')).toEqual([]);
      // o total da paginação respeita o recorte
      expect((await get('/api/v1/work-orders?status=all&period=today', s)).json().meta.total).toBe(1);
      expect((await get('/api/v1/work-orders?status=all&period=custom&fromDay=2026-13-01', s)).statusCode).toBe(400);
      expect((await get('/api/v1/work-orders?status=all&period=custom&fromDay=2026-02-31', s)).statusCode).toBe(400);
    });

    it('mecânico não vê o custo da peça na OS; financeiro vê', async () => {
      const os = await createWorkOrder(t.app, owner, { ...base(), items: [{ type: 'PART', partId }] });
      const mechanic = await addMember(t.app, owner, 'MECHANIC');
      const doMecanico = (await get(`/api/v1/work-orders/${os.number}`, mechanic)).json();
      expect(doMecanico.items[0]).toMatchObject({ unitCostCents: null, unitPriceCents: 3500 });

      const finance = await addMember(t.app, owner, 'FINANCE');
      expect((await get(`/api/v1/work-orders/${os.number}`, finance)).json().items[0].unitCostCents).toBe(2000);
    });

    it('financeiro só olha: não abre nem edita OS', async () => {
      const finance = await addMember(t.app, owner, 'FINANCE');
      expect((await post('/api/v1/work-orders', base(), finance)).statusCode).toBe(403);
    });

    it('outra oficina não vê a OS (404)', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      const other = await signup(t.app);
      expect((await get(`/api/v1/work-orders/${os.number}`, other)).statusCode).toBe(404);
      expect((await post(`/api/v1/work-orders/${os.id}/items`, { type: 'SERVICE', serviceId }, other)).statusCode).toBe(404);
      expect((await get('/api/v1/work-orders?status=all', other)).json().data).toEqual([]);
    });
  });

  describe('histórico do carro e do cliente', () => {
    it('mostra cada OS do carro com o que foi feito e a quilometragem, sem misturar com outro carro', async () => {
      const s = await signup(t.app);
      const dono = await createCustomer(t.app, s, { name: 'Marta Lima' });
      const strada = await createVehicle(t.app, s, dono.id, { make: 'Fiat', model: 'Strada', plate: 'STR4D01' });
      const hb20 = await createVehicle(t.app, s, dono.id, { make: 'Hyundai', model: 'HB20', plate: 'HBV2O01' });
      const outro = await createCustomer(t.app, s, { name: 'Outro Cliente' });
      const gol = await createVehicle(t.app, s, outro.id, { plate: 'GOL1A01' });

      const revisao = await createWorkOrder(t.app, s, {
        customerId: dono.id,
        vehicleId: strada.id,
        odometerKm: 41_250,
        complaint: 'Revisão dos 40 mil',
        items: [
          { type: 'SERVICE', description: 'Troca de óleo', unitPriceCents: 12_000 },
          { type: 'PART', description: 'Filtro de óleo', quantity: 2, unitPriceCents: 3_500 },
        ],
      });
      const freio = await createWorkOrder(t.app, s, { customerId: dono.id, vehicleId: hb20.id });
      await createWorkOrder(t.app, s, { customerId: outro.id, vehicleId: gol.id });

      const doCarro = await get(`/api/v1/work-orders/history?vehicleId=${strada.id}`, s);
      expect(doCarro.statusCode, doCarro.body).toBe(200);
      expect(doCarro.json().data).toHaveLength(1);
      expect(doCarro.json().data[0]).toMatchObject({
        number: revisao.number,
        odometerKm: 41_250,
        complaint: 'Revisão dos 40 mil',
        vehiclePlate: 'STR4D01',
        vehicleName: 'Fiat Strada',
        totalCents: 19_000,
        items: [
          { type: 'SERVICE', description: 'Troca de óleo', quantity: 1 },
          { type: 'PART', description: 'Filtro de óleo', quantity: 2 },
        ],
      });

      // o cliente vê os dois carros dele, o mais recente primeiro, e nada do outro cliente
      const doCliente = (await get(`/api/v1/work-orders/history?customerId=${dono.id}`, s)).json().data;
      expect(doCliente.map((os: { number: number }) => os.number)).toEqual([freio.number, revisao.number]);
    });

    it('exige o carro ou o cliente, e não mostra OS de outra oficina', async () => {
      expect((await get('/api/v1/work-orders/history')).statusCode).toBe(400);
      expect((await get(`/api/v1/work-orders/history?vehicleId=${vehicleId}&customerId=${customerId}`)).statusCode).toBe(400);
      const other = await signup(t.app);
      expect((await get(`/api/v1/work-orders/history?vehicleId=${vehicleId}`, other)).json().data).toEqual([]);
    });
  });

  describe('relatório de testes de 27/11', () => {
    const aprovadaEmExecucao = async () => {
      const os = await createWorkOrder(t.app, owner, {
        ...base(),
        items: [{ type: 'SERVICE', serviceId, unitPriceCents: 15000 }],
      });
      const aprovada = await post(`/api/v1/work-orders/${os.id}/skip-quote`, {});
      expect(aprovada.statusCode).toBe(200);
      return aprovada.json() as TestWorkOrder;
    };

    it('guarda o valor aprovado do item e mostra quando ele muda depois', async () => {
      const os = await aprovadaEmExecucao();
      const itemId = os.items[0]!.id;
      expect(os.items[0]).toMatchObject({ approvalStatus: 'APPROVED', approvedTotalCents: 15000, totalCents: 15000 });

      const mudou = await patch(`/api/v1/work-orders/${os.id}/items/${itemId}`, { unitPriceCents: 20000 });
      expect(mudou.statusCode, mudou.body).toBe(200);
      expect(mudou.json().items[0]).toMatchObject({ approvedTotalCents: 15000, totalCents: 20000 });
    });

    it('depois de finalizar, itens e desconto só mudam reabrindo a OS', async () => {
      const os = await aprovadaEmExecucao();
      const itemId = os.items[0]!.id;
      expect((await post(`/api/v1/work-orders/${os.id}/start`, {})).statusCode).toBe(200);
      const fim = await post(`/api/v1/work-orders/${os.id}/complete`, {});
      expect(fim.statusCode, fim.body).toBe(200);

      expect((await patch(`/api/v1/work-orders/${os.id}/items/${itemId}`, { unitPriceCents: 1 })).statusCode).toBe(409);
      expect((await post(`/api/v1/work-orders/${os.id}/items`, { type: 'SERVICE', description: 'Extra', unitPriceCents: 100 })).statusCode).toBe(409);
      const desconto = await patch(`/api/v1/work-orders/${os.id}`, { version: fim.json().version, discountMode: 'PERCENT', discountValue: 1000 });
      expect(desconto.statusCode).toBe(409);
      // diagnóstico continua aberto até a entrega
      const texto = await patch(`/api/v1/work-orders/${os.id}`, { version: fim.json().version, diagnosis: 'Velas gastas' });
      expect(texto.statusCode, texto.body).toBe(200);

      expect((await post(`/api/v1/work-orders/${os.id}/reopen`, {})).statusCode).toBe(200);
      expect((await patch(`/api/v1/work-orders/${os.id}/items/${itemId}`, { unitPriceCents: 16000 })).statusCode).toBe(200);
    });

    it('o cronômetro inicia a execução e para sozinho quando o serviço é finalizado', async () => {
      const os = await aprovadaEmExecucao();
      const itemId = os.items[0]!.id;
      const comecou = await post(`/api/v1/work-orders/${os.id}/items/${itemId}/timer/start`, {});
      expect(comecou.statusCode, comecou.body).toBe(200);
      expect(comecou.json().status).toBe('IN_PROGRESS');
      expect(comecou.json().items[0].timerStartedAt).not.toBeNull();

      const fim = await post(`/api/v1/work-orders/${os.id}/complete`, {});
      expect(fim.statusCode, fim.body).toBe(200);
      expect(fim.json().items[0].timerStartedAt).toBeNull();
      expect(fim.json().items[0].actualMinutes).toBeGreaterThanOrEqual(1);
      expect((await post(`/api/v1/work-orders/${os.id}/items/${itemId}/timer/start`, {})).statusCode).toBe(422);
    });

    it('peça avulsa leva custo e entra como "comprar", não como do estoque', async () => {
      const os = await createWorkOrder(t.app, owner, base());
      const res = await post(`/api/v1/work-orders/${os.id}/items`, {
        type: 'PART',
        description: 'Jogo de velas',
        quantity: 4,
        unitPriceCents: 12000,
        unitCostCents: 7000,
        sourcing: 'TO_ORDER',
      });
      expect(res.statusCode, res.body).toBe(201);
      const item = res.json().items.find((linha: { description: string }) => linha.description === 'Jogo de velas');
      expect(item).toMatchObject({ unitCostCents: 7000, sourcing: 'TO_ORDER', totalCents: 48000 });
    });
  });
});
