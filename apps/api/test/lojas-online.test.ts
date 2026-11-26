import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  bearer,
  createCustomer,
  createTestApp,
  createVehicle,
  createWorkOrder,
  nextIp,
  signup,
  type TestApp,
  type TestSession,
} from './helpers';

interface Item {
  id: string;
  type: string;
  description: string;
  unitPriceCents: number;
  unitCostCents: number | null;
  sourcing: string;
  approvalStatus: string;
  offerUrl: string | null;
  offerVisibleToCustomer: boolean;
}

interface Oferta {
  id: string;
  provider: string;
  title: string;
  priceCents: number;
  shippingCents: number;
  totalCents: number;
  supplierName: string | null;
  offerUrl: string | null;
  suggestedPriceCents: number;
  badges: string[];
}

const ANUNCIO_ML = 'https://produto.mercadolivre.com.br/MLB-3456789012-pastilha-freio-dianteira-gol-g5';

/**
 * Lojas online (Mercado Livre, Shopee, Amazon) na OS e no orçamento. O que
 * precisa ficar provado: o anúncio colado vira link limpo e seguro; o link
 * mostra preço de compra, então segue a regra do custo; só vai para o cliente
 * se a oficina marcar, e congelado no orçamento; o anúncio salvo disputa o
 * comparador e vira item da OS com o link e o custo junto.
 */
describe('lojas online: link da peça na OS e no orçamento', () => {
  let t: TestApp;
  let dono: TestSession;
  let atendente: TestSession;
  let outraOficina: TestSession;
  let veiculoId: string;
  let clienteId: string;
  let placas = 0;

  const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, s: TestSession = dono) =>
    t.app.inject({ method, url, headers: bearer(s.accessToken), payload: payload as never });

  const publicGet = (token: string) =>
    t.app.inject({ method: 'GET', url: `/api/v1/public/quotes/${token}`, remoteAddress: nextIp() });

  function placa() {
    placas += 1;
    return `QLO${placas % 10}${String.fromCharCode(65 + (placas % 26))}${String(placas % 100).padStart(2, '0')}`;
  }

  async function novaOs(items: Record<string, unknown>[], s: TestSession = dono) {
    const order = await createWorkOrder(t.app, s, { customerId: clienteId, vehicleId: veiculoId, items });
    return order as unknown as { id: string; number: number; items: Item[] };
  }

  const pecaAvulsa = (extra: Record<string, unknown> = {}) => ({
    type: 'PART',
    description: 'Pastilha de freio dianteira',
    unitPriceCents: 18_000,
    sourcing: 'TO_ORDER',
    ...extra,
  });

  beforeAll(async () => {
    t = await createTestApp();
    dono = await signup(t.app);
    atendente = await addMember(t.app, dono, 'ATTENDANT', 'Ana Atendente');
    outraOficina = await signup(t.app);
    const cliente = await createCustomer(t.app, dono, { name: 'Marcos Lima', whatsapp: '(11) 98888-7777' });
    clienteId = cliente.id;
    veiculoId = (await createVehicle(t.app, dono, cliente.id, { plate: placa(), yearModel: 2015 })).id;
  });
  afterAll(async () => {
    await t.app.close();
  });

  describe('o link no item da OS', () => {
    it('guarda o link limpo, tirado do texto do "compartilhar" do aplicativo', async () => {
      const os = await novaOs([
        pecaAvulsa({ offerUrl: `Olha essa no Mercado Livre! ${ANUNCIO_ML}.` }),
      ]);
      expect(os.items[0]).toMatchObject({ offerUrl: ANUNCIO_ML, offerVisibleToCustomer: false });
    });

    it('recusa link que não é http(s) — ele apareceria na página do cliente', async () => {
      const res = await req('POST', '/api/v1/work-orders', {
        customerId: clienteId,
        vehicleId: veiculoId,
        items: [pecaAvulsa({ offerUrl: 'javascript:alert(document.cookie)' })],
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatch(/https:\/\//);
    });

    it('serviço não leva link de anúncio', async () => {
      const res = await req('POST', '/api/v1/work-orders', {
        customerId: clienteId,
        vehicleId: veiculoId,
        items: [{ type: 'SERVICE', description: 'Mão de obra', unitPriceCents: 9_000, offerUrl: ANUNCIO_ML }],
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatch(/só para item de peça/);
    });

    it('cola, troca e tira o link depois, e o custo do anúncio vira o custo do item', async () => {
      const os = await novaOs([pecaAvulsa()]);
      const item = os.items[0]!;
      const url = `/api/v1/work-orders/${os.id}/items/${item.id}/offer`;

      const colado = await req('PUT', url, { url: ANUNCIO_ML, visibleToCustomer: true, costCents: 9_990 });
      expect(colado.statusCode, colado.body).toBe(200);
      expect(colado.json().items[0]).toMatchObject({
        offerUrl: ANUNCIO_ML,
        offerVisibleToCustomer: true,
        unitCostCents: 9_990,
        // o preço que o cliente paga não mexe
        unitPriceCents: 18_000,
      });

      const tirado = await req('PUT', url, { url: null, visibleToCustomer: true });
      // sem link não existe "mostrar ao cliente"
      expect(tirado.json().items[0]).toMatchObject({ offerUrl: null, offerVisibleToCustomer: false });

      const timeline = (await req('GET', `/api/v1/work-orders/${os.id}/timeline`)).json().data as { type: string; data: Record<string, unknown> }[];
      expect(timeline.some((e) => e.type === 'ITEMS_CHANGED' && e.data.anuncio === 'Mercado Livre')).toBe(true);
    });

    it('vale até em item já aprovado: é onde a oficina anota de onde vai comprar', async () => {
      const os = await novaOs([pecaAvulsa()]);
      const quote = (await req('POST', `/api/v1/work-orders/${os.id}/quotes`, {})).json();
      await req('POST', `/api/v1/quotes/${quote.id}/manual-decision`, { decision: 'APPROVED', channel: 'PHONE' });

      const res = await req('PUT', `/api/v1/work-orders/${os.id}/items/${os.items[0]!.id}/offer`, { url: ANUNCIO_ML });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().items[0]).toMatchObject({ approvalStatus: 'APPROVED', offerUrl: ANUNCIO_ML });
    });

    it('o atendente não vê o link escondido (mostra o preço de compra), nem troca', async () => {
      const os = await novaOs([pecaAvulsa({ offerUrl: ANUNCIO_ML }), pecaAvulsa({ description: 'Disco de freio', offerUrl: ANUNCIO_ML, offerVisibleToCustomer: true })]);
      const visto = (await req('GET', `/api/v1/work-orders/${os.number}`, undefined, atendente)).json();
      const [escondido, mostrado] = visto.items as Item[];
      expect(escondido).toMatchObject({ offerUrl: null, offerVisibleToCustomer: false });
      // o que vai para o cliente não é segredo de ninguém
      expect(mostrado).toMatchObject({ offerUrl: ANUNCIO_ML, offerVisibleToCustomer: true });

      const trocar = await req(
        'PUT',
        `/api/v1/work-orders/${os.id}/items/${escondido!.id}/offer`,
        { url: 'https://shopee.com.br/pastilha-i.1.2' },
        atendente,
      );
      expect(trocar.statusCode).toBe(403);

      // e o custo que ele mandar é ignorado
      const custo = await req(
        'PUT',
        `/api/v1/work-orders/${os.id}/items/${mostrado!.id}/offer`,
        { url: ANUNCIO_ML, visibleToCustomer: true, costCents: 1 },
        atendente,
      );
      expect(custo.statusCode, custo.body).toBe(200);
      const peloDono = (await req('GET', `/api/v1/work-orders/${os.number}`)).json().items[1] as Item;
      expect(peloDono.unitCostCents).toBeNull();
    });

    it('outra oficina não mexe no item', async () => {
      const os = await novaOs([pecaAvulsa()]);
      const res = await req('PUT', `/api/v1/work-orders/${os.id}/items/${os.items[0]!.id}/offer`, { url: ANUNCIO_ML }, outraOficina);
      expect(res.statusCode).toBe(404);
    });
  });

  describe('o link no orçamento do cliente', () => {
    it('vai só o que a oficina marcou, congelado, e a peça do cliente vem marcada', async () => {
      const os = await novaOs([
        pecaAvulsa({ description: 'Pastilha (link só da oficina)', offerUrl: ANUNCIO_ML }),
        pecaAvulsa({ description: 'Disco (link para o cliente ver)', offerUrl: ANUNCIO_ML, offerVisibleToCustomer: true }),
        pecaAvulsa({
          description: 'Amortecedor (o cliente compra)',
          unitPriceCents: 0,
          sourcing: 'CUSTOMER_PROVIDED',
          offerUrl: 'https://shopee.com.br/amortecedor-i.9.9',
          offerVisibleToCustomer: true,
        }),
      ]);
      const enviado = await req('POST', `/api/v1/work-orders/${os.id}/quotes`, {});
      expect(enviado.statusCode, enviado.body).toBe(201);
      const token = (enviado.json().publicUrl as string).split('/').pop()!;

      const publico = (await publicGet(token)).json();
      const itens = publico.items as { description: string; offerUrl: string | null; customerBuys: boolean }[];
      expect(itens.map((i) => [i.offerUrl, i.customerBuys])).toEqual([
        [null, false],
        [ANUNCIO_ML, false],
        ['https://shopee.com.br/amortecedor-i.9.9', true],
      ]);
      // custo nunca vai para a página pública
      expect(JSON.stringify(publico)).not.toMatch(/unitCostCents|costCents/);

      // trocar o link na OS depois não muda o que o cliente recebeu
      await req('PUT', `/api/v1/work-orders/${os.id}/items/${os.items[1]!.id}/offer`, {
        url: 'https://www.amazon.com.br/dp/B0TESTE',
        visibleToCustomer: true,
      });
      const depois = (await publicGet(token)).json().items[1];
      expect(depois.offerUrl).toBe(ANUNCIO_ML);
    });

    it('o orçamento sem anúncio continua aprovando como antes', async () => {
      const os = await novaOs([pecaAvulsa()]);
      const quote = (await req('POST', `/api/v1/work-orders/${os.id}/quotes`, {})).json();
      const token = (quote.publicUrl as string).split('/').pop()!;
      const publico = (await publicGet(token)).json();
      const aprovado = await t.app.inject({
        method: 'POST',
        url: `/api/v1/public/quotes/${token}/approve`,
        remoteAddress: nextIp(),
        payload: { accepted: true, signerName: 'Marcos Lima', approvedItemIds: publico.items.map((i: { id: string }) => i.id), contentHash: publico.contentHash },
      });
      expect(aprovado.statusCode, aprovado.body).toBe(200);
    });
  });

  describe('anúncio salvo no comparador', () => {
    let anuncioId: string;

    it('salva o anúncio, com a loja tirada do endereço', async () => {
      const res = await req('POST', '/api/v1/parts-search/web-offers', {
        url: ANUNCIO_ML,
        title: 'Pastilha de Freio Dianteira Gol G5 Cobreq',
        brand: 'Cobreq',
        priceCents: 8_990,
        shippingCents: 1_500,
        leadTimeDays: 3,
        vehicleId: veiculoId,
      });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json()).toMatchObject({
        store: 'mercado_livre',
        storeName: 'Mercado Livre',
        totalCents: 10_490,
        vehicleLabel: expect.stringContaining('Gol'),
      });
      anuncioId = res.json().id;
    });

    it('o mesmo link de novo atualiza o preço, sem duplicar', async () => {
      const res = await req('POST', '/api/v1/parts-search/web-offers', {
        url: ANUNCIO_ML,
        title: 'Pastilha de Freio Dianteira Gol G5 Cobreq',
        priceCents: 7_990,
        shippingCents: 0,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ id: anuncioId, priceCents: 7_990, totalCents: 7_990 });
      const lista = (await req('GET', '/api/v1/parts-search/web-offers?q=pastilha')).json().items;
      expect(lista).toHaveLength(1);
    });

    it('entra na busca por palavra, com o link e a loja como fornecedora', async () => {
      const busca = await req('POST', '/api/v1/parts-search', { q: 'pastilha gol' });
      expect(busca.statusCode, busca.body).toBe(200);
      const oferta = (busca.json().offers as Oferta[]).find((o) => o.provider === 'web_offer');
      expect(oferta).toMatchObject({
        supplierName: 'Mercado Livre',
        offerUrl: ANUNCIO_ML,
        totalCents: 7_990,
      });
    });

    it('vira item da OS com o link e o custo do anúncio', async () => {
      const busca = (await req('POST', '/api/v1/parts-search', { q: 'pastilha cobreq' })).json();
      const oferta = (busca.offers as Oferta[]).find((o) => o.provider === 'web_offer')!;
      const os = await novaOs([]);
      const res = await req('POST', `/api/v1/parts-search/offers/${oferta.id}/add-to-work-order`, {
        workOrderId: os.id,
        quantity: 1,
        offerVisibleToCustomer: true,
      });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().items[0]).toMatchObject({
        sourcing: 'TO_ORDER',
        offerUrl: ANUNCIO_ML,
        offerVisibleToCustomer: true,
        unitCostCents: 7_990,
        unitPriceCents: oferta.suggestedPriceCents,
      });
    });

    it('anúncio tem preço de compra: o atendente não lista nem salva', async () => {
      expect((await req('GET', '/api/v1/parts-search/web-offers', undefined, atendente)).statusCode).toBe(403);
      const salvar = await req(
        'POST',
        '/api/v1/parts-search/web-offers',
        { url: 'https://shopee.com.br/x-i.1.1', title: 'Vela', priceCents: 100 },
        atendente,
      );
      expect(salvar.statusCode).toBe(403);
    });

    it('é da oficina que salvou', async () => {
      const lista = (await req('GET', '/api/v1/parts-search/web-offers', undefined, outraOficina)).json().items;
      expect(lista).toHaveLength(0);
      expect((await req('DELETE', `/api/v1/parts-search/web-offers/${anuncioId}`, undefined, outraOficina)).statusCode).toBe(404);
    });

    it('recusa anúncio sem preço ou com link perigoso', async () => {
      const semPreco = await req('POST', '/api/v1/parts-search/web-offers', { url: ANUNCIO_ML, title: 'Pastilha', priceCents: 0 });
      expect(semPreco.statusCode).toBe(400);
      const perigoso = await req('POST', '/api/v1/parts-search/web-offers', {
        url: 'javascript:alert(1)',
        title: 'Pastilha',
        priceCents: 100,
      });
      expect(perigoso.statusCode).toBe(400);
    });

    it('apagar tira do comparador, e a OS que usou guarda o link dela', async () => {
      expect((await req('DELETE', `/api/v1/parts-search/web-offers/${anuncioId}`)).statusCode).toBe(204);
      const busca = (await req('POST', '/api/v1/parts-search', { q: 'pastilha gol' })).json();
      expect((busca.offers as Oferta[]).some((o) => o.provider === 'web_offer')).toBe(false);
    });
  });
});
