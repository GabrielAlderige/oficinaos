import {
  can,
  type CreateWorkOrderInput,
  type DeliverWorkOrderInput,
  effectiveQuoteStatus,
  isQuoteAnswerable,
  discountCentsFor,
  effectiveServicePrice,
  ErrorCode,
  isDiscountWithinLimit,
  lineTotalCents,
  milliToDecimal,
  milliToNumber,
  nextStatus,
  type Page,
  nomeDaLojaDoLink,
  parseQuantity,
  type SetItemOfferInput,
  suggestedSalePrice,
  type UpdateWorkOrderInput,
  updateWorkOrderItemSchema,
  type WorkOrder,
  type WorkOrderAction,
  type WorkOrderEvent,
  type WorkOrderItem,
  type WorkOrderItemInput,
  type MyDay,
  type WorkOrderHistoryEntry,
  type WorkOrderHistoryQuery,
  type WorkOrderListItem,
  WORK_ORDER_STATUS_LABELS,
  WORK_ORDER_TRANSITIONS,
  type WorkOrderBoard,
} from '@oficinaos/shared';
import type { z } from 'zod';
import { diffChanges, recordActivity } from '../../core/audit';
import * as billingRepo from '../billing/billing.repository';
import { cancelWorkOrderEntries, ensureWorkOrderReceivable, setWorkOrderBalanceDueDate } from '../finance/finance.sync';
import * as membersRepo from '../members/members.repository';
import {
  findRunningTimer,
  listItemTimers,
  readItemTimes,
  readRunningTimer,
  startTimer,
  stopTimer,
  stopWorkOrderTimers,
} from './timers';
import type { AuthContext, ClientInfo, ServiceDeps } from '../../core/auth-context';
import { freezeCommissions } from '../../core/commissions';
import { COUNTER_WORK_ORDER, nextNumber } from '../../core/counters';
import { AppError, notFound, validationFailed } from '../../core/errors';
import { blankToNull, isoOrNull } from '../../core/normalize';
import { assertOdometerNotDecreasing } from '../../core/odometer';
import { readOrganizationSettings, readTimezone } from '../../core/org-settings';
import {
  formatBRL,
  lineGrossCents,
  periodRange,
  saldoCents,
  whatsappLink,
  whatsappVehicleReadyMessage,
  type DashboardPeriod,
  type WorkOrderDateField,
} from '@oficinaos/shared';
import {
  consumeApprovedItems,
  releaseReservations,
  reserveApprovedItems,
  returnConsumedItem,
  type ConsumptionSummary,
} from '../../core/reservations';
import { revokeOpenForWorkOrder as revokeOpenQuotes } from '../quotes/quotes.repository';
import { cancelOpenForWorkOrder as cancelOpenSupplierQuotes } from '../supplier-quotes/supplier-quotes.repository';
import { applyWorkOrderChange, pricingLinesOf } from './totals';
import type { workOrderItems, workOrders } from '../../db/schema';
import type { Tx } from '../../db/tenant';
import { withTenant } from '../../db/tenant';
import type { MessagingService } from '../messaging/messaging.service';
import type { PackagesService } from '../packages/packages.service';
import { assertItemsEditable, findWorkOrderOrThrow, lockEditableWorkOrder } from './work-orders.guards';
import * as repo from './work-orders.repository';

type OrderPatch = Partial<typeof workOrders.$inferInsert>;
type ItemPatch = Partial<typeof workOrderItems.$inferInsert>;
type UpdateItemInput = z.output<typeof updateWorkOrderItemSchema>;
type ListQuery = {
  q?: string;
  status: Parameters<typeof repo.listWorkOrders>[2]['status'];
  mechanicId?: string;
  from?: string;
  to?: string;
  period?: DashboardPeriod;
  fromDay?: string;
  toDay?: string;
  dateBy?: WorkOrderDateField;
  page: number;
  pageSize: number;
};

/** numeric do banco ("4.500") → milésimos, e de volta. */
const milli = (value: string) => parseQuantity(value) ?? 0;
const toMilli = (value: number) => parseQuantity(value) ?? 0;

const canSeeCost = (auth: AuthContext) => can(auth.role, 'parts:view_cost');

export class WorkOrdersService {
  constructor(
    private readonly deps: ServiceDeps,
    /** o canal de WhatsApp (E22); sem ele, a mensagem sai pelo link, como antes */
    private readonly messaging?: MessagingService,
    /** os pacotes de serviço (E27) */
    private readonly packages?: PackagesService,
  ) {}

  // ------------------------------------------------------------- leitura

  /**
   * O dia do mecânico, em uma requisição só (E24).
   *
   * É a tela que ele abre no celular, de pé ao lado do carro, com 3G ruim:
   * os carros que estão com ele e o cronômetro que ficou correndo. Endpoint
   * próprio em vez de três chamadas porque, nessa tela, cada ida ao servidor
   * é meio segundo esperando com a mão suja.
   *
   * Sem mecânico escolhido na OS, ela não aparece aqui — e é assim que deve
   * ser: "minhas OS" que mostra a OS dos outros vira lista que ninguém lê.
   */
  async myDay(auth: AuthContext): Promise<MyDay> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const { rows } = await repo.listWorkOrders(tx, auth.organizationId, {
        status: 'active',
        mechanicId: auth.userId,
        limit: 50,
        offset: 0,
      });

      const correndo = await readRunningTimer(tx, auth.organizationId, auth.userId);
      return {
        runningTimer: correndo
          ? {
              workOrderId: correndo.workOrderId,
              workOrderNumber: correndo.workOrderNumber,
              itemId: correndo.itemId,
              itemDescription: correndo.itemDescription,
              startedAt: correndo.startedAt.toISOString(),
            }
          : null,
        orders: rows.map((row) => ({
          id: row.order.id,
          number: row.order.number,
          status: row.order.status,
          customerName: row.customer.name,
          vehicleName: [row.vehicle.make, row.vehicle.model].filter(Boolean).join(' '),
          vehiclePlate: row.vehicle.plate,
          promisedAt: isoOrNull(row.order.promisedAt),
          complaint: row.order.complaint,
          hasRunningTimer: correndo?.workOrderId === row.order.id,
        })),
      };
    });
  }

  async list(auth: AuthContext, query: ListQuery): Promise<Page<WorkOrderListItem>> {
    return withTenant(this.deps.db, auth, async (tx) => {
      // o período é contado no relógio da oficina, como no painel e nos relatórios
      const janela = query.period
        ? {
            ...periodRange(query.period, await readTimezone(tx, auth.organizationId), {
              from: query.fromDay,
              to: query.toDay,
            }),
            by: query.dateBy ?? 'opened',
          }
        : undefined;
      const { rows, total } = await repo.listWorkOrders(tx, auth.organizationId, {
        q: query.q || undefined,
        status: query.status,
        mechanicId: query.mechanicId,
        from: query.from ? new Date(query.from) : undefined,
        to: query.to ? new Date(query.to) : undefined,
        janela,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      const counts = await repo.countItems(
        tx,
        auth.organizationId,
        rows.map((row) => row.order.id),
      );
      const itemCount = new Map(counts.map((c) => [c.workOrderId, c.total]));
      return {
        data: rows.map((row) => ({
          id: row.order.id,
          number: row.order.number,
          status: row.order.status,
          paymentStatus: row.order.paymentStatus,
          customerName: row.customer.name,
          vehiclePlate: row.vehicle.plate,
          vehicleName: [row.vehicle.make, row.vehicle.model].filter(Boolean).join(' '),
          mechanicName: row.mechanicName,
          itemCount: itemCount.get(row.order.id) ?? 0,
          totalCents: row.order.totalCents,
          promisedAt: isoOrNull(row.order.promisedAt),
          openedAt: row.order.openedAt.toISOString(),
          completedAt: isoOrNull(row.order.completedAt),
          deliveredAt: isoOrNull(row.order.deliveredAt),
        })),
        meta: { page: query.page, pageSize: query.pageSize, total },
      };
    });
  }

  /** As 100 OS mais recentes de um carro ou de um cliente, com o que foi feito em cada uma. */
  async history(auth: AuthContext, by: WorkOrderHistoryQuery): Promise<WorkOrderHistoryEntry[]> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const { rows, items } = await repo.listHistory(tx, auth.organizationId, by, 100);
      const porOs = new Map<string, WorkOrderHistoryEntry['items']>();
      for (const item of items) {
        const lista = porOs.get(item.workOrderId) ?? [];
        lista.push({ type: item.type, description: item.description, quantity: Number(item.quantity) });
        porOs.set(item.workOrderId, lista);
      }
      return rows.map((row) => ({
        id: row.order.id,
        number: row.order.number,
        status: row.order.status,
        paymentStatus: row.order.paymentStatus,
        openedAt: row.order.openedAt.toISOString(),
        deliveredAt: isoOrNull(row.order.deliveredAt),
        odometerKm: row.order.odometerKm,
        totalCents: row.order.totalCents,
        complaint: row.order.complaint,
        mechanicName: row.mechanicName,
        vehicleId: row.vehicle.id,
        vehiclePlate: row.vehicle.plate,
        vehicleName: [row.vehicle.make, row.vehicle.model].filter(Boolean).join(' '),
        items: porOs.get(row.order.id) ?? [],
      }));
    });
  }

  async board(auth: AuthContext): Promise<WorkOrderBoard> {
    const rows = await withTenant(this.deps.db, auth, (tx) => repo.countByStatus(tx, auth.organizationId));
    const counts = rows.map((row) => ({ status: row.status, count: row.total }));
    return {
      counts,
      activeTotal: counts
        .filter((c) => c.status !== 'DELIVERED' && c.status !== 'CANCELED')
        .reduce((total, c) => total + c.count, 0),
    };
  }

  async getByNumber(auth: AuthContext, number: number): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const header = await repo.findWorkOrder(tx, auth.organizationId, { number });
      if (!header) throw notFound('OS não encontrada.');
      return this.toDto(tx, auth, header);
    });
  }

  async timeline(auth: AuthContext, id: string): Promise<WorkOrderEvent[]> {
    return withTenant(this.deps.db, auth, async (tx) => {
      await this.mustExist(tx, auth, id);
      const rows = await repo.listEvents(tx, auth.organizationId, id, 200);
      return rows.map((row) => ({
        id: row.id,
        type: row.type,
        data: row.data,
        actorType: row.actorType,
        actorName: row.actorName,
        createdAt: row.createdAt.toISOString(),
      }));
    });
  }

  // ------------------------------------------------------------- escrita

  async create(auth: AuthContext, input: CreateWorkOrderInput, client: ClientInfo): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, (tx) => this.createInTx(tx, auth, input, client));
  }

  /**
   * O teto de OS por mês do plano (E40).
   *
   * Estava escrito na tela do Turbo — "Até 150 OS por mês" — e não era aplicado
   * em lugar nenhum: a oficina podia abrir dez mil. Cobrar por um limite que
   * não existe é o mesmo problema de vender funcionalidade que não existe.
   *
   * O teto conta o MÊS CORRENTE e não apaga nada: quem estourou continua
   * trabalhando nas OS que já tem, só não abre a próxima até virar o mês ou
   * subir de plano — e a mensagem diz as duas saídas.
   */
  private async assertCabeNoPlano(tx: Tx, organizationId: string): Promise<void> {
    const plano = await membersRepo.findPlanLimits(tx, organizationId);
    const teto = plano?.limits.maxWorkOrdersPerMonth ?? null;
    if (teto === null) return;

    const inicioDoMes = new Date();
    inicioDoMes.setDate(1);
    inicioDoMes.setHours(0, 0, 0, 0);
    const { workOrdersThisMonth } = await billingRepo.usage(tx, organizationId, inicioDoMes);
    if (workOrdersThisMonth < teto) return;

    throw new AppError(
      402,
      ErrorCode.PLAN_LIMIT_REACHED,
      'Limite de ordens de serviço do mês',
      `O plano ${plano?.planName} abre até ${teto} ordens de serviço por mês, e a oficina já abriu ${workOrdersThisMonth}. As OS que já existem continuam funcionando normalmente. O limite zera na virada do mês, ou você pode subir de plano em Configurações → Plano.`,
    );
  }

  /**
   * O mesmo "abrir OS", só que dentro de uma transação que já existe. O
   * check-in da agenda (E8) precisa criar a OS e ligar o agendamento a ela sem
   * abrir uma segunda transação: ou as duas coisas acontecem, ou nenhuma.
   */
  async createInTx(
    tx: Tx,
    auth: AuthContext,
    input: CreateWorkOrderInput & { appointmentId?: string | null },
    client: ClientInfo,
  ): Promise<WorkOrder> {
    await this.assertCabeNoPlano(tx, auth.organizationId);

    const vehicle = await repo.findVehicleWithCustomer(tx, auth.organizationId, input.vehicleId);
    if (!vehicle || vehicle.deletedAt) {
      throw validationFailed([{ path: 'body.vehicleId', message: 'Veículo não encontrado' }]);
    }
    if (vehicle.customerId !== input.customerId) {
      throw validationFailed([{ path: 'body.vehicleId', message: 'Este veículo é de outro cliente' }]);
    }
    // a mesma regra do check-in e do cadastro do carro: km menor pede confirmação
    if (input.odometerKm !== null && input.odometerKm !== undefined) {
      assertOdometerNotDecreasing({
        previousKm: vehicle.odometerKm,
        nextKm: input.odometerKm,
        confirmed: input.confirmOdometerDecrease ?? false,
        field: 'body.odometerKm',
      });
    }

    const number = await nextNumber(tx, auth.organizationId, COUNTER_WORK_ORDER);
    const order = await repo.insertWorkOrder(tx, {
      organizationId: auth.organizationId,
      number,
      customerId: input.customerId,
      vehicleId: input.vehicleId,
      appointmentId: input.appointmentId ?? null,
      odometerKm: input.odometerKm,
      complaint: blankToNull(input.complaint),
      promisedAt: input.promisedAt ? new Date(input.promisedAt) : null,
      // quem abre é o consultor, salvo indicação em contrário
      advisorUserId: input.advisorUserId ?? auth.userId,
      mechanicUserId: input.mechanicUserId,
      createdBy: auth.userId,
    });

    for (const [index, item] of input.items.entries()) {
      await this.insertItem(tx, auth, order.id, item, index + 1);
    }
    const withTotals = await this.applyChange(tx, order);

    await repo.insertEvent(tx, {
      organizationId: auth.organizationId,
      workOrderId: order.id,
      type: 'CREATED',
      data: { number, itemCount: input.items.length },
      actorUserId: auth.userId,
    });
    await recordActivity(tx, {
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'work_order.created',
      entityType: 'work_order',
      entityId: order.id,
      metadata: { number, totalCents: withTotals.totalCents },
      ...client,
    });
    return this.load(tx, auth, order.id);
  }

  async update(auth: AuthContext, id: string, input: UpdateWorkOrderInput, client: ClientInfo): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockEditable(tx, auth, id, input.version);

      const patch: OrderPatch = {
        odometerKm: input.odometerKm,
        complaint: input.complaint === undefined ? undefined : blankToNull(input.complaint),
        diagnosis: input.diagnosis === undefined ? undefined : blankToNull(input.diagnosis),
        customerNotes: input.customerNotes === undefined ? undefined : blankToNull(input.customerNotes),
        internalNotes: input.internalNotes === undefined ? undefined : blankToNull(input.internalNotes),
        advisorUserId: input.advisorUserId,
        mechanicUserId: input.mechanicUserId,
        promisedAt: input.promisedAt === undefined ? undefined : input.promisedAt ? new Date(input.promisedAt) : null,
        discountMode: input.discountMode,
        discountValue: input.discountValue,
        surchargeCents: input.surchargeCents,
        warrantyDays: input.warrantyDays,
        warrantyKm: input.warrantyKm,
      };

      const touchesDiscount = input.discountMode !== undefined || input.discountValue !== undefined;
      if (touchesDiscount || input.surchargeCents !== undefined) assertItemsEditable(order);
      if (touchesDiscount) await this.assertDiscountSane(tx, order, patch);
      if (touchesDiscount) await this.assertDiscountAllowed(tx, auth, order, patch);

      const changes = diffChanges(order, patch);
      const updated = await this.applyChange(tx, order, patch);
      await this.registrarDetalhes(tx, auth, order, changes);
      if (Object.keys(changes).length) {
        await recordActivity(tx, {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: 'work_order.updated',
          entityType: 'work_order',
          entityId: id,
          changes,
          metadata: { number: updated.number },
          ...client,
        });
      }
      return this.load(tx, auth, id);
    });
  }

  /**
   * `extras.unitCostCents`: o custo que veio de fora do catálogo (a oferta da
   * pesquisa de peças, com frete). Não é campo da API pública — quem digita o
   * item à mão não informa custo, e o custo só é gravado para quem pode vê-lo.
   */
  async addItem(
    auth: AuthContext,
    id: string,
    input: WorkOrderItemInput,
    client: ClientInfo,
    extras: { unitCostCents?: number | null } = {},
  ): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockItemsEditable(tx, auth, id);
      const position = await repo.nextItemPosition(tx, auth.organizationId, id);
      const item = await this.insertItem(tx, auth, id, input, position, extras);
      await this.applyChange(tx, order);
      await this.itemsChanged(
        tx,
        auth,
        order,
        { added: item.description, quantidade: milliToNumber(milli(item.quantity)), totalCents: item.totalCents },
        client,
      );
      return this.load(tx, auth, id);
    });
  }

  /**
   * Joga um pacote inteiro na OS (E27): cada linha vira um item normal, com o
   * preço de HOJE, e continua editável depois. O pacote adianta a digitação —
   * ele não amarra o orçamento.
   *
   * O mesmo POST repetido não duplica os itens: a aplicação fica registrada na
   * timeline com o `clientRequestId`, e a segunda passa direto (D32).
   */
  async applyPackage(
    auth: AuthContext,
    id: string,
    input: { packageId: string; clientRequestId: string },
    client: ClientInfo,
  ): Promise<WorkOrder> {
    if (!this.packages) throw notFound('Pacotes não estão disponíveis.');
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockItemsEditable(tx, auth, id);

      if (await repo.findEventByClientRequest(tx, auth.organizationId, id, input.clientRequestId)) {
        return this.load(tx, auth, id);
      }

      const { pacote, linhas } = await this.packages!.itemsForWorkOrder(tx, auth.organizationId, input.packageId);
      let position = await repo.nextItemPosition(tx, auth.organizationId, id);
      const adicionados: string[] = [];

      for (const linha of linhas) {
        const item = await this.insertItem(
          tx,
          auth,
          id,
          {
            type: linha.serviceId ? 'SERVICE' : 'PART',
            serviceId: linha.serviceId ?? undefined,
            partId: linha.partId ?? undefined,
            quantity: Number(linha.quantity),
          } as WorkOrderItemInput,
          position++,
        );
        adicionados.push(item.description);
      }

      await repo.insertEvent(tx, {
        organizationId: auth.organizationId,
        workOrderId: id,
        type: 'NOTE',
        data: { pacote: pacote.name, itens: adicionados.length, clientRequestId: input.clientRequestId },
        actorUserId: auth.userId,
      });
      await this.applyChange(tx, order);
      await this.itemsChanged(tx, auth, order, { added: `pacote ${pacote.name}` }, client);
      return this.load(tx, auth, id);
    });
  }

  async updateItem(
    auth: AuthContext,
    id: string,
    itemId: string,
    input: UpdateItemInput,
    client: ClientInfo,
  ): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockItemsEditable(tx, auth, id);
      const item = await repo.findItem(tx, auth.organizationId, id, itemId);
      if (!item) throw notFound('Item não encontrado.');
      this.assertItemEditable(auth, item.approvalStatus);

      const patch: ItemPatch = {
        description: input.description === undefined ? undefined : input.description.trim() || item.description,
        quantity: input.quantity === undefined ? undefined : milliToDecimal(toMilli(input.quantity)),
        unitPriceCents: input.unitPriceCents,
        unitCostCents: input.unitCostCents !== undefined && canSeeCost(auth) ? input.unitCostCents : undefined,
        discountCents: input.discountCents,
        isOptional: input.isOptional,
        sourcing: input.sourcing,
        mechanicUserId: input.mechanicUserId,
        estimatedMinutes: input.estimatedMinutes,
      };
      assertItemDiscountFits(
        input.quantity === undefined ? milli(item.quantity) : toMilli(input.quantity),
        input.unitPriceCents ?? item.unitPriceCents,
        input.discountCents ?? item.discountCents,
      );
      const changes = diffChanges(item, patch);
      if (Object.keys(changes).length) {
        await repo.updateItem(tx, itemId, patch);

        // baixou 2, usou 1: a diferença volta para a prateleira (E17)
        const antes = milli(item.quantity);
        const depois = input.quantity === undefined ? antes : toMilli(input.quantity);
        if (depois < antes) {
          const devolucao = await returnConsumedItem(
            tx,
            auth.organizationId,
            { ...item, workOrderId: id },
            antes - depois,
            auth.userId,
            `Quantidade reduzida na OS nº ${order.number}`,
          );
          if (devolucao.returned) {
            await repo.insertEvent(tx, {
              organizationId: auth.organizationId,
              workOrderId: id,
              type: 'PART_RETURNED',
              data: {
                devolvido: item.description,
                quantidade: milliToNumber(devolucao.quantityMilli),
                motivo: 'quantidade reduzida',
              },
              actorUserId: auth.userId,
            });
          }
        }

        await this.applyChange(tx, order);
        // o histórico diz o quê, de quanto para quanto — sem o custo, que a
        // timeline mostra para quem não pode ver custo
        const { unitCostCents: _custo, ...visiveis } = changes;
        await this.itemsChanged(
          tx,
          auth,
          order,
          { changed: item.description, mudancas: visiveis, aprovado: item.approvalStatus === 'APPROVED' },
          client,
          changes,
        );
      }
      return this.load(tx, auth, id);
    });
  }

  /**
   * O anúncio da peça numa loja online (Mercado Livre, Shopee, autopeça com
   * site). Não mexe no preço nem no orçamento já enviado — o orçamento é cópia
   * congelada —, por isso vale até em item aprovado: é ali que a oficina anota
   * de onde vai comprar. "Mostrar ao cliente" vale para o PRÓXIMO envio.
   *
   * O link mostra o preço de compra, então segue a regra do custo: quem não vê
   * custo não troca um link escondido (não dá para mexer no que não se vê), e
   * o custo do anúncio só é gravado por quem pode vê-lo.
   */
  async setItemOffer(
    auth: AuthContext,
    id: string,
    itemId: string,
    input: SetItemOfferInput,
    client: ClientInfo,
  ): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockEditable(tx, auth, id);
      const item = await repo.findItem(tx, auth.organizationId, id, itemId);
      if (!item) throw notFound('Item não encontrado.');
      if (item.type !== 'PART') {
        throw validationFailed([{ path: 'body.url', message: 'Link de anúncio é só para item de peça' }]);
      }
      const showCost = canSeeCost(auth);
      if (!showCost && item.offerUrl && !item.offerVisibleToCustomer) {
        throw new AppError(
          403,
          ErrorCode.FORBIDDEN,
          'Sem permissão',
          'Este item já tem um anúncio guardado pela equipe de compras. Peça a quem cuida das compras para trocar.',
        );
      }

      const patch: ItemPatch = {
        offerUrl: input.url,
        offerVisibleToCustomer: input.url !== null && input.visibleToCustomer,
      };
      if (showCost && input.url !== null && input.costCents !== undefined && input.costCents !== null) {
        patch.unitCostCents = input.costCents;
      }
      const changes = diffChanges(item, patch);
      if (Object.keys(changes).length) {
        await repo.updateItem(tx, itemId, patch);
        await this.applyChange(tx, order);
        await this.itemsChanged(
          tx,
          auth,
          order,
          { changed: item.description, anuncio: input.url ? nomeDaLojaDoLink(input.url) : 'removido' },
          client,
          changes,
        );
      }
      return this.load(tx, auth, id);
    });
  }

  async removeItem(auth: AuthContext, id: string, itemId: string, client: ClientInfo): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockItemsEditable(tx, auth, id);
      const item = await repo.findItem(tx, auth.organizationId, id, itemId);
      if (!item) throw notFound('Item não encontrado.');
      this.assertItemEditable(auth, item.approvalStatus);

      /**
       * Tempo apontado é trabalho que alguém fez: some com o item e some com o
       * registro (e com a produtividade do mecânico no relatório). Em vez de
       * apagar, a API explica o caminho — zerar o valor mantém a história.
       */
      const apontamentos = await listItemTimers(tx, auth.organizationId, itemId);
      if (apontamentos.length) {
        throw new AppError(
          409,
          ErrorCode.ITEM_HAS_TIME_LOGGED,
          'Item com tempo apontado',
          'Este item tem tempo apontado por um mecânico. Para não apagar esse registro, zere o valor dele em vez de excluir.',
        );
      }

      /**
       * A peça já tinha saído do estoque (OS reaberta): tirar o item devolve
       * ela para a prateleira, com movimento `CUSTOMER_RETURN` (E17). Sem
       * isso, o saldo ficava errado até alguém lembrar de ajustar à mão — e
       * ajuste sem origem é o que faz o estoque deixar de ser confiável.
       */
      const devolucao = await returnConsumedItem(
        tx,
        auth.organizationId,
        { ...item, workOrderId: id },
        milli(item.quantity),
        auth.userId,
        `Item removido da OS nº ${order.number}`,
      );

      await repo.deleteItem(tx, itemId);
      await this.applyChange(tx, order);
      if (devolucao.returned) {
        await repo.insertEvent(tx, {
          organizationId: auth.organizationId,
          workOrderId: id,
          type: 'PART_RETURNED',
          data: {
            devolvido: item.description,
            quantidade: milliToNumber(devolucao.quantityMilli),
            motivo: 'item removido da OS',
          },
          actorUserId: auth.userId,
        });
      }
      await this.itemsChanged(tx, auth, order, { removed: item.description }, client);
      return this.load(tx, auth, id);
    });
  }

  async reorderItems(auth: AuthContext, id: string, itemIds: string[], client: ClientInfo): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.lockEditable(tx, auth, id);
      for (const [index, itemId] of itemIds.entries()) {
        const item = await repo.findItem(tx, auth.organizationId, id, itemId);
        if (!item) throw validationFailed([{ path: 'body.itemIds', message: 'Item não encontrado nesta OS' }]);
        await repo.updateItem(tx, itemId, { position: index + 1 });
      }
      await this.applyChange(tx, order);
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'work_order.items_reordered',
        entityType: 'work_order',
        entityId: id,
        metadata: { number: order.number },
        ...client,
      });
      return this.load(tx, auth, id);
    });
  }

  /**
   * "Veículo pronto" pelo WhatsApp.
   *
   * Com o canal oficial conectado (E22), a mensagem **sai pelo servidor** e a
   * tela só confirma. Sem canal, continua como sempre foi: o texto pronto e o
   * link `wa.me`, com uma pessoa apertando enviar. O número é o do CLIENTE — é
   * com quem vai buscar o carro que a conversa abre.
   */
  async vehicleReady(
    auth: AuthContext,
    id: string,
    client: ClientInfo,
    opcoes: { somenteSeAutomatico?: boolean } = {},
  ): Promise<{ message: string; whatsappUrl: string | null; via: 'API' | 'LINK' }> {
    const aviso = await withTenant(this.deps.db, auth, async (tx) => {
      const encontrado = await this.montarAvisoDeVeiculoPronto(tx, auth.organizationId, id);
      if (!encontrado) throw notFound('OS não encontrada.');
      return encontrado;
    });

    // a chamada à Meta roda FORA da transação: rede lenta não segura o banco
    const pelaApi = this.messaging
      ? await this.messaging.enviarDoSistema(auth, {
          customerId: aviso.customerId,
          telefone: aviso.whatsapp,
          templateKey: 'VEHICLE_READY',
          texto: aviso.message,
          variaveis: aviso.variaveis,
          workOrderId: id,
          somenteSeAutomatico: opcoes.somenteSeAutomatico,
        })
      : { enviada: false, status: null, motivo: 'canal não conectado' };

    // aviso automático que não saiu não deixa rastro de "link aberto": ninguém
    // abriu link nenhum, e a OS não foi "comunicada ao cliente"
    if (opcoes.somenteSeAutomatico && !pelaApi.enviada) {
      return { message: aviso.message, whatsappUrl: null, via: 'LINK' as const };
    }

    return withTenant(this.deps.db, auth, async (tx) => {
      // quando sai pela API, quem registra a mensagem é o módulo de conversa:
      // duas linhas para o mesmo aviso mentiriam no histórico
      if (!pelaApi.enviada) {
        await repo.insertMessage(tx, {
          organizationId: auth.organizationId,
          customerId: aviso.customerId,
          channel: 'WHATSAPP_LINK',
          direction: 'OUTBOUND',
          templateKey: 'VEHICLE_READY',
          body: aviso.message,
          toAddress: aviso.whatsapp,
          workOrderId: id,
          // o link wa.me não confirma entrega: é o que realmente sabemos
          status: 'LINK_OPENED',
          sentBy: auth.userId,
        });
      }
      // entra na timeline, não só na auditoria: "o carro está pronto há dois
      // dias, alguém avisou?" é pergunta que se responde olhando o histórico
      await repo.insertEvent(tx, {
        organizationId: auth.organizationId,
        workOrderId: id,
        type: 'CUSTOMER_NOTIFIED',
        data: {
          canal: pelaApi.enviada ? 'WHATSAPP_API' : 'WHATSAPP_LINK',
          temWhatsapp: Boolean(aviso.whatsapp),
          balanceCents: aviso.balanceCents,
        },
        actorUserId: auth.userId,
      });
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'work_order.vehicle_ready',
        entityType: 'work_order',
        entityId: id,
        metadata: { number: aviso.number, balanceCents: aviso.balanceCents, via: pelaApi.enviada ? 'API' : 'LINK' },
        ...client,
      });

      return {
        message: aviso.message,
        // o telefone é gravado em E.164; quem monta o link é o shared, senão
        // sai `wa.me/55+55…` e o link não abre conversa nenhuma
        whatsappUrl: pelaApi.enviada ? null : aviso.whatsapp ? whatsappLink(aviso.whatsapp, aviso.message) : null,
        via: pelaApi.enviada ? ('API' as const) : ('LINK' as const),
      };
    });
  }

  /** O texto do aviso e o que ele precisa: serve para o botão e para o automático. */
  private async montarAvisoDeVeiculoPronto(tx: Tx, organizationId: string, id: string) {
    const found = await repo.findWorkOrder(tx, organizationId, { id });
    if (!found) return null;

    const oficina = await repo.findOrganization(tx, organizationId);
    const shopName = oficina?.name ?? 'Oficina';
    const balanceCents = saldoCents(found.order);
    const message = whatsappVehicleReadyMessage({
      customerName: found.customer.name,
      shopName,
      vehicle: { make: found.vehicle.make, model: found.vehicle.model, plate: found.vehicle.plate },
      balanceCents,
    });
    return {
      customerId: found.customer.id,
      whatsapp: found.customer.whatsapp ?? null,
      message,
      balanceCents,
      number: found.order.number,
      // a ordem é a do catálogo: cliente, oficina, veículo, saldo (E22)
      variaveis: [
        found.customer.name.trim().split(/\s+/)[0] ?? found.customer.name,
        shopName,
        `${found.vehicle.make} ${found.vehicle.model}`,
        formatBRL(balanceCents),
      ],
    };
  }

  /**
   * Comprovante de entrega (E28): a assinatura de quem recebeu e as fotos do
   * carro saindo. É um **check-out** — a tabela de inspeção já existe para
   * isso desde a E5, e assim o comprovante aparece na mesma lista do check-in.
   *
   * Tudo é opcional por padrão. Só a oficina que liga "exigir assinatura" nas
   * configurações é que tem a entrega recusada sem ela: travar quem não pediu
   * seria transformar melhoria em obstáculo.
   */
  private async registrarEntrega(
    tx: Tx,
    auth: AuthContext,
    order: repo.WorkOrderRow,
    entrega: DeliverWorkOrderInput | undefined,
    now: Date,
  ): Promise<{ odometerKm: number | null } | null> {
    const settings = await readOrganizationSettings(tx, auth.organizationId);
    const assinou = Boolean(entrega?.signatureAttachmentId);

    if (settings.requireDeliverySignature && !assinou) {
      throw new AppError(
        422,
        ErrorCode.VALIDATION_FAILED,
        'Assinatura obrigatória',
        'Esta oficina exige a assinatura de quem recebe o veículo. Colha a assinatura na tela para entregar.',
      );
    }
    // sem assinatura, sem foto e sem km não há comprovante nenhum para guardar
    if (!entrega || (!assinou && !entrega.photoAttachmentIds.length && entrega.odometerKm === null && !entrega.notes)) {
      return null;
    }

    if (entrega.odometerKm !== null) {
      const vehicle = await repo.lockVehicleOdometer(tx, auth.organizationId, order.vehicleId);
      assertOdometerNotDecreasing({
        previousKm: vehicle?.odometerKm ?? null,
        nextKm: entrega.odometerKm,
        // o km da SAÍDA nunca pode ser menor: o carro rodou na oficina, não voltou no tempo
        confirmed: false,
        canConfirm: false,
        field: 'body.odometerKm',
      });
    }

    const inspecao = await repo.insertInspection(tx, {
      organizationId: auth.organizationId,
      workOrderId: order.id,
      vehicleId: order.vehicleId,
      type: 'CHECK_OUT',
      odometerKm: entrega.odometerKm,
      fuelLevel: null,
      checklist: [],
      damages: [],
      accessories: [],
      notes: blankToNull(entrega.notes),
      customerAcknowledgedAt: assinou ? now : null,
      signatureAttachmentId: entrega.signatureAttachmentId,
      signerName: assinou ? blankToNull(entrega.signerName) : null,
      performedBy: auth.userId,
    });

    const anexos = [
      ...(entrega.signatureAttachmentId ? [entrega.signatureAttachmentId] : []),
      ...entrega.photoAttachmentIds,
    ];
    // o anexo subiu preso na OS; agora vira parte do comprovante. A consulta é
    // filtrada pela oficina, então id de outra oficina simplesmente não muda nada
    const presos = await repo.attachToInspection(tx, auth.organizationId, inspecao.id, anexos);
    if (assinou && !presos.some((anexo) => anexo.id === entrega.signatureAttachmentId)) {
      throw validationFailed([{ path: 'body.signatureAttachmentId', message: 'Assinatura não encontrada' }]);
    }

    if (entrega.odometerKm !== null) {
      await repo.updateVehicleOdometer(tx, order.vehicleId, entrega.odometerKm);
      await repo.insertOdometerReading(tx, {
        organizationId: auth.organizationId,
        vehicleId: order.vehicleId,
        km: entrega.odometerKm,
        source: 'WORK_ORDER',
        workOrderId: order.id,
        recordedBy: auth.userId,
      });
    }

    return { odometerKm: entrega.odometerKm };
  }

  /** Ação de status: quem valida a transição é a máquina de estados do shared. */
  async runAction(
    auth: AuthContext,
    id: string,
    action: WorkOrderAction,
    input: { reason?: string; delivery?: DeliverWorkOrderInput },
    client: ClientInfo,
  ): Promise<WorkOrder> {
    const ordem = await withTenant(this.deps.db, auth, async (tx) => {
      const order = await repo.lockWorkOrder(tx, auth.organizationId, id);
      if (!order) throw notFound('OS não encontrada.');

      const to = nextStatus(order.status, action);
      if (!to) {
        throw new AppError(
          409,
          ErrorCode.INVALID_TRANSITION,
          'Ação indisponível agora',
          `A OS está "${WORK_ORDER_STATUS_LABELS[order.status]}": não é possível ${WORK_ORDER_TRANSITIONS[action].label.toLowerCase()}.`,
        );
      }

      const now = new Date();
      const patch: OrderPatch = { status: to };
      let baixa: ConsumptionSummary | null = null;
      if (action === 'start') patch.startedAt = order.startedAt ?? now;
      if (action === 'complete') {
        patch.completedAt = now;
        // a peça sai do estoque de verdade: a reserva vira saída (§10). Faltar
        // peça não trava — o saldo fica negativo e a oficina é avisada.
        baixa = await consumeApprovedItems(tx, auth.organizationId, id, auth.userId);
      }
      /**
       * Executar sem orçamento (E34). Não basta mudar o status: sem aprovar os
       * itens, a OS "executaria" com total aprovado zero — nada sairia do
       * estoque na finalização e nenhuma conta a receber nasceria. O combinado
       * de boca vale como aprovação, e é isso que esta ação registra.
       */
      if (action === 'skip-quote') {
        patch.approvedAt = now;
        const itens = await repo.listItems(tx, auth.organizationId, id);
        const rascunhos = itens
          .filter(({ item }) => item.approvalStatus === 'DRAFT' || item.approvalStatus === 'PENDING')
          .map(({ item }) => item.id);
        if (rascunhos.length) {
          await repo.setItemsApproval(tx, auth.organizationId, rascunhos, 'APPROVED');
          await reserveApprovedItems(tx, auth.organizationId, rascunhos);
        }
      }
      if (action === 'deliver') {
        patch.deliveredAt = now;
        const comprovante = await this.registrarEntrega(tx, auth, order, input.delivery, now);
        if (comprovante?.odometerKm != null) patch.odometerKm = comprovante.odometerKm;
      }
      // reabrir NÃO estorna a baixa: a peça já está montada no carro
      if (action === 'reopen') patch.completedAt = null;
      if (action === 'cancel') {
        patch.canceledAt = now;
        patch.cancelReason = input.reason ?? null;
        // peça reservada volta para o estoque: o carro não vai mais ser feito (§10)
        const items = await repo.listItems(tx, auth.organizationId, id);
        await releaseReservations(tx, auth.organizationId, items.map(({ item }) => item.id));
        // e a cotação aberta com fornecedores morre junto: ninguém vai comprar
        // peça para um carro que não vai ser feito (lição do conserto b9d1a36)
        await cancelOpenSupplierQuotes(tx, auth.organizationId, id);
        // o orçamento que esperava resposta vira "Cancelado" (E17): antes ele
        // ficava eternamente em "Aguardando resposta" e o link ainda convidava
        // o cliente a aprovar um serviço que não vai acontecer
        await revokeOpenQuotes(tx, auth.organizationId, id, input.reason?.trim() || 'OS cancelada');
      }

      // serviço terminou (ou não vai acontecer): nenhum cronômetro fica correndo
      if (action === 'complete' || action === 'cancel' || action === 'deliver') {
        await stopWorkOrderTimers(tx, auth.organizationId, id, now);
      }

      const updated = await this.applyChange(tx, order, patch);

      // financeiro (E13): a OS finalizada vira conta a receber; a cancelada
      // leva a conta junto, com motivo — cobrar um serviço que não houve é o
      // tipo de erro que a oficina só descobre discutindo com o cliente
      if (action === 'complete') {
        await ensureWorkOrderReceivable(tx, auth.organizationId, updated, auth.userId);
        // a comissão do mecânico congela aqui (E26): o serviço foi feito, e o
        // percentual que valia hoje é o que vale para esta OS para sempre
        await freezeCommissions(tx, auth.organizationId, id);
      }
      if (action === 'cancel') {
        await cancelWorkOrderEntries(tx, auth.organizationId, id, 'OS cancelada', auth.userId);
      }
      if (action === 'deliver' && input.delivery?.balanceDueDate) {
        await setWorkOrderBalanceDueDate(tx, auth.organizationId, id, input.delivery.balanceDueDate);
      }

      await repo.insertEvent(tx, {
        organizationId: auth.organizationId,
        workOrderId: id,
        type: action === 'cancel' ? 'CANCELED' : action === 'deliver' ? 'DELIVERED' : 'STATUS_CHANGED',
        data: {
          from: order.status,
          to,
          reason: input.reason ?? null,
          ...(baixa ? { consumidos: baixa.consumed, pecasNegativas: baixa.negative.length } : {}),
        },
        actorUserId: auth.userId,
      });
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: `work_order.${action.replace(/-/g, '_')}`,
        entityType: 'work_order',
        entityId: id,
        changes: { status: { from: order.status, to } },
        metadata: { number: updated.number, reason: input.reason ?? null },
        ...client,
      });
      return this.load(tx, auth, id);
    });

    // "veículo pronto" sozinho (E22), depois da transação: a oficina liga isso
    // em Configurações → WhatsApp, e só vale com o canal oficial conectado.
    // Falhar aqui não pode derrubar a finalização da OS — o carro está pronto
    // mesmo que a mensagem não tenha saído, e o motivo fica no log
    if (action === 'complete' && this.messaging) {
      try {
        await this.vehicleReady(auth, id, client, { somenteSeAutomatico: true });
      } catch (erro) {
        this.deps.log.warn({ err: erro, workOrderId: id }, 'aviso automático de veículo pronto falhou');
      }
    }
    return ordem;
  }

  /**
   * Cronômetro do item de serviço (E15): o mecânico aperta "iniciar" quando põe
   * a mão no carro. Só UMA volta aberta por pessoa em toda a oficina — ninguém
   * trabalha em dois carros ao mesmo tempo, e sem isso o tempo real viraria
   * ficção. Começar em outro item para o anterior sozinho, que é o que a pessoa
   * quis dizer.
   */
  async startItemTimer(auth: AuthContext, id: string, itemId: string, client: ClientInfo): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await repo.lockWorkOrder(tx, auth.organizationId, id);
      if (!order) throw notFound('OS não encontrada.');
      if (order.status === 'CANCELED' || order.status === 'DELIVERED' || order.status === 'COMPLETED') {
        throw new AppError(
          422,
          ErrorCode.INVALID_TRANSITION,
          'Serviço encerrado',
          order.status === 'COMPLETED'
            ? 'O serviço já foi finalizado. Reabra a OS para voltar a cronometrar.'
            : 'Não dá para cronometrar uma OS entregue ou cancelada.',
        );
      }
      const item = await repo.findItem(tx, auth.organizationId, id, itemId);
      if (!item) throw notFound('Item não encontrado.');
      if (item.type !== 'SERVICE') {
        throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Item não é serviço', 'O cronômetro é do serviço, não da peça.');
      }

      const agora = new Date();
      const aberta = await findRunningTimer(tx, auth.organizationId, auth.userId);
      if (aberta) {
        if (aberta.workOrderItemId === itemId) return this.load(tx, auth, id);
        await stopTimer(tx, aberta.id, agora);
      }

      await startTimer(tx, {
        organizationId: auth.organizationId,
        workOrderId: id,
        workOrderItemId: itemId,
        mechanicUserId: auth.userId,
        startedAt: agora,
      });
      // OS aprovada e o mecânico pôs a mão no carro: a execução começou, sem
      // precisar de um segundo botão que ninguém lembra de apertar
      if (order.status === 'APPROVED' || order.status === 'WAITING_PARTS') {
        await this.applyChange(tx, order, { status: 'IN_PROGRESS', startedAt: order.startedAt ?? agora });
        await repo.insertEvent(tx, {
          organizationId: auth.organizationId,
          workOrderId: id,
          type: 'STATUS_CHANGED',
          data: { from: order.status, to: 'IN_PROGRESS', reason: 'cronômetro iniciado' },
          actorUserId: auth.userId,
        });
      }
      await repo.insertEvent(tx, {
        organizationId: auth.organizationId,
        workOrderId: id,
        type: 'NOTE',
        data: { cronometro: 'iniciado', item: item.description },
        actorUserId: auth.userId,
      });
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'work_order.timer_started',
        entityType: 'work_order_item',
        entityId: itemId,
        metadata: { number: order.number, item: item.description },
        ...client,
      });
      return this.load(tx, auth, id);
    });
  }

  /** Para a volta em andamento e soma os minutos ao item. */
  async stopItemTimer(auth: AuthContext, id: string, itemId: string, client: ClientInfo): Promise<WorkOrder> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await repo.lockWorkOrder(tx, auth.organizationId, id);
      if (!order) throw notFound('OS não encontrada.');
      const aberta = await findRunningTimer(tx, auth.organizationId, auth.userId);
      if (!aberta || aberta.workOrderItemId !== itemId) {
        throw new AppError(
          422,
          ErrorCode.INVALID_TRANSITION,
          'Cronômetro parado',
          'Este serviço não está sendo cronometrado por você agora.',
        );
      }
      const fechada = await stopTimer(tx, aberta.id, new Date());
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'work_order.timer_stopped',
        entityType: 'work_order_item',
        entityId: itemId,
        metadata: { number: order.number, minutes: fechada.minutes },
        ...client,
      });
      return this.load(tx, auth, id);
    });
  }

  async addNote(auth: AuthContext, id: string, text: string, client: ClientInfo): Promise<WorkOrderEvent> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const order = await this.mustExist(tx, auth, id);
      const event = await repo.insertEvent(tx, {
        organizationId: auth.organizationId,
        workOrderId: id,
        type: 'NOTE',
        data: { text },
        actorUserId: auth.userId,
      });
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'work_order.note_added',
        entityType: 'work_order',
        entityId: id,
        metadata: { number: order.order.number },
        ...client,
      });
      return {
        id: event.id,
        type: event.type,
        data: event.data,
        actorType: event.actorType,
        actorName: null,
        createdAt: event.createdAt.toISOString(),
      };
    });
  }

  // ------------------------------------------------------------ internos

  /** As travas moram em `./work-orders.guards`: o check-in usa as mesmas. */
  private mustExist(tx: Tx, auth: AuthContext, id: string) {
    return findWorkOrderOrThrow(tx, auth.organizationId, id);
  }

  private lockEditable(tx: Tx, auth: AuthContext, id: string, version?: number) {
    return lockEditableWorkOrder(tx, auth.organizationId, id, version);
  }

  /** A OS aberta E com o serviço ainda não finalizado: é o que vale para itens e preço. */
  private async lockItemsEditable(tx: Tx, auth: AuthContext, id: string, version?: number) {
    const order = await lockEditableWorkOrder(tx, auth.organizationId, id, version);
    assertItemsEditable(order);
    return order;
  }

  private assertItemEditable(auth: AuthContext, approvalStatus: string) {
    if (approvalStatus === 'APPROVED' && !can(auth.role, 'work_orders:edit_approved')) {
      throw new AppError(
        403,
        ErrorCode.ITEM_ALREADY_APPROVED,
        'Item já aprovado',
        'O cliente já aprovou este item. Peça a um gerente para alterar.',
      );
    }
  }

  /**
   * Desconto que passa do total não é desconto, é erro de digitação: "150%"
   * zerava a OS em silêncio, porque a conta corta no subtotal. Recusar com a
   * mensagem no campo é o que faz a pessoa ver que digitou errado.
   */
  private async assertDiscountSane(tx: Tx, order: repo.WorkOrderRow, patch: OrderPatch) {
    const mode = patch.discountMode === undefined ? order.discountMode : patch.discountMode;
    const value = patch.discountValue === undefined ? order.discountValue : patch.discountValue;
    if (!mode || !value) return;
    if (mode === 'PERCENT' && value > 10_000) {
      throw validationFailed([{ path: 'body.discountValue', message: 'O desconto vai até 100%' }]);
    }
    if (mode === 'AMOUNT') {
      const lines = await pricingLinesOf(tx, order);
      const subtotal = lines.reduce((total, line) => total + lineTotalCents(line), 0);
      if (value > subtotal) {
        throw validationFailed([
          { path: 'body.discountValue', message: `O desconto passa do total dos itens (${formatBRL(subtotal)})` },
        ]);
      }
    }
  }

  /** Desconto exige permissão e, sem "ilimitado", respeita o limite da oficina. */
  private async assertDiscountAllowed(tx: Tx, auth: AuthContext, order: repo.WorkOrderRow, patch: OrderPatch) {
    if (!can(auth.role, 'work_orders:discount')) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Sem permissão', 'Seu acesso não permite aplicar desconto.');
    }
    if (can(auth.role, 'work_orders:discount_unlimited')) return;

    const settings = await readOrganizationSettings(tx, auth.organizationId);
    const lines = await pricingLinesOf(tx, order);
    const subtotal = lines.reduce((total, line) => total + lineTotalCents(line), 0);
    const mode = patch.discountMode === undefined ? order.discountMode : patch.discountMode;
    const value = patch.discountValue === undefined ? order.discountValue : patch.discountValue;
    const discount = discountCentsFor(subtotal, mode, value);
    if (!isDiscountWithinLimit(subtotal, discount, settings.discountLimitBps)) {
      throw new AppError(
        403,
        ErrorCode.DISCOUNT_ABOVE_LIMIT,
        'Desconto acima do seu limite',
        `Seu limite é ${settings.discountLimitBps / 100}% do subtotal. Peça a um gerente.`,
        [{ path: 'body.discountValue', message: 'Acima do limite do seu papel' }],
      );
    }
  }

  /** O recálculo mora em `./totals`: o orçamento (E6) mexe nos mesmos números. */
  private applyChange(tx: Tx, order: repo.WorkOrderRow, patch: OrderPatch = {}): Promise<repo.WorkOrderRow> {
    return applyWorkOrderChange(tx, order, patch);
  }

  /** Preço e descrição do item: o catálogo manda, e a pessoa pode sobrescrever. */
  private async insertItem(
    tx: Tx,
    auth: AuthContext,
    workOrderId: string,
    input: WorkOrderItemInput,
    position: number,
    extras: { unitCostCents?: number | null } = {},
  ) {
    const parsed = {
      type: input.type,
      serviceId: input.serviceId ?? null,
      partId: input.partId ?? null,
      description: (input.description ?? '').trim(),
      quantity: input.quantity ?? 1,
      unitPriceCents: input.unitPriceCents ?? null,
      discountCents: input.discountCents ?? 0,
      isOptional: input.isOptional ?? false,
      sourcing: input.sourcing ?? 'STOCK',
      mechanicUserId: input.mechanicUserId ?? null,
      estimatedMinutes: input.estimatedMinutes ?? null,
      offerUrl: input.offerUrl ?? null,
      offerVisibleToCustomer: input.offerVisibleToCustomer ?? false,
    };
    if (parsed.type === 'SERVICE' && parsed.partId) {
      throw validationFailed([{ path: 'body.partId', message: 'Item de serviço não leva peça' }]);
    }
    if (parsed.type === 'PART' && parsed.serviceId) {
      throw validationFailed([{ path: 'body.serviceId', message: 'Item de peça não leva serviço' }]);
    }
    if (parsed.type === 'SERVICE' && parsed.offerUrl) {
      throw validationFailed([{ path: 'body.offerUrl', message: 'Link de anúncio é só para item de peça' }]);
    }

    const settings = await readOrganizationSettings(tx, auth.organizationId);
    let description = parsed.description;
    let unitPriceCents = parsed.unitPriceCents;
    let unitCostCents: number | null = null;
    let partCode: string | null = null;
    let brand: string | null = null;
    let estimatedMinutes = parsed.estimatedMinutes;

    if (parsed.serviceId) {
      const service = await repo.findServiceForItem(tx, auth.organizationId, parsed.serviceId);
      if (!service || service.deletedAt) {
        throw validationFailed([{ path: 'body.serviceId', message: 'Serviço não encontrado' }]);
      }
      description ||= service.name;
      estimatedMinutes ??= service.estimatedMinutes;
      unitPriceCents ??= effectiveServicePrice(service, settings.laborRateCents);
      if (unitPriceCents === null) {
        throw validationFailed([
          { path: 'body.unitPriceCents', message: 'Informe o preço: a hora técnica da oficina não está configurada' },
        ]);
      }
    } else if (parsed.partId) {
      const part = await repo.findPartForItem(tx, auth.organizationId, parsed.partId);
      if (!part || part.deletedAt) throw validationFailed([{ path: 'body.partId', message: 'Peça não encontrada' }]);
      const cost = part.averageCostCents ?? part.lastCostCents;
      description ||= part.name;
      partCode = part.manufacturerCode ?? part.sku;
      brand = part.manufacturer;
      unitCostCents = cost;
      unitPriceCents ??=
        part.salePriceCents ?? (cost !== null ? suggestedSalePrice(cost, part.markupBps ?? settings.defaultMarkupBps) : null);
      if (unitPriceCents === null) {
        throw validationFailed([{ path: 'body.unitPriceCents', message: 'Informe o preço: a peça não tem preço de venda' }]);
      }
    } else if (unitPriceCents === null) {
      throw validationFailed([{ path: 'body.unitPriceCents', message: 'Informe o preço' }]);
    }
    // avulso: o custo digitado é o único que existe
    if (!parsed.partId && !parsed.serviceId && input.unitCostCents != null && canSeeCost(auth)) {
      unitCostCents = input.unitCostCents;
    }
    // o custo que veio da oferta (anúncio + frete) manda sobre o do catálogo:
    // é o que a oficina vai pagar DESTA vez — e só quem vê custo grava custo
    if (extras.unitCostCents !== undefined && extras.unitCostCents !== null && canSeeCost(auth)) {
      unitCostCents = extras.unitCostCents;
    }

    const quantityMilli = toMilli(parsed.quantity);
    assertItemDiscountFits(quantityMilli, unitPriceCents, parsed.discountCents);
    const item = await repo.insertItem(tx, {
      organizationId: auth.organizationId,
      workOrderId,
      type: parsed.type,
      serviceId: parsed.serviceId,
      partId: parsed.partId,
      description,
      partCode,
      brand,
      quantity: milliToDecimal(quantityMilli),
      unitPriceCents,
      unitCostCents,
      discountCents: parsed.discountCents,
      totalCents: lineTotalCents({
        type: parsed.type,
        quantityMilli,
        unitPriceCents,
        discountCents: parsed.discountCents,
      }),
      isOptional: parsed.isOptional,
      sourcing: parsed.sourcing,
      mechanicUserId: parsed.mechanicUserId,
      estimatedMinutes,
      position,
      offerUrl: parsed.offerUrl,
      offerVisibleToCustomer: parsed.offerUrl !== null && parsed.offerVisibleToCustomer,
    });
    return item;
  }

  /**
   * Desconto, acréscimo, previsão, quem está com o carro, km e garantia vão
   * para a timeline com o antes e o depois. Texto (relato, diagnóstico) fica
   * de fora: ele salva sozinho a cada saída de campo e encheria o histórico.
   */
  private async registrarDetalhes(
    tx: Tx,
    auth: AuthContext,
    order: repo.WorkOrderRow,
    changes: Record<string, { from: unknown; to: unknown }>,
  ) {
    const CAMPOS = [
      'discountMode',
      'discountValue',
      'surchargeCents',
      'promisedAt',
      'mechanicUserId',
      'advisorUserId',
      'odometerKm',
      'warrantyDays',
      'warrantyKm',
    ];
    const mudancas: Record<string, { from: unknown; to: unknown }> = {};
    for (const campo of CAMPOS) if (changes[campo]) mudancas[campo] = changes[campo];
    if (!Object.keys(mudancas).length) return;
    // quem está com o carro: o nome, não o id — o histórico é para gente ler
    for (const campo of ['mechanicUserId', 'advisorUserId']) {
      const mudanca = mudancas[campo];
      if (!mudanca) continue;
      const ids = [mudanca.from, mudanca.to].filter((v): v is string => typeof v === 'string');
      const nomes = ids.length ? await repo.userNames(tx, ids) : new Map<string, string>();
      mudancas[campo] = {
        from: typeof mudanca.from === 'string' ? (nomes.get(mudanca.from) ?? null) : null,
        to: typeof mudanca.to === 'string' ? (nomes.get(mudanca.to) ?? null) : null,
      };
    }
    await repo.insertEvent(tx, {
      organizationId: auth.organizationId,
      workOrderId: order.id,
      type: 'DETAILS_CHANGED',
      data: { mudancas },
      actorUserId: auth.userId,
    });
  }

  private async itemsChanged(
    tx: Tx,
    auth: AuthContext,
    order: repo.WorkOrderRow,
    data: Record<string, unknown>,
    client: ClientInfo,
    changes?: Record<string, unknown>,
  ) {
    await repo.insertEvent(tx, {
      organizationId: auth.organizationId,
      workOrderId: order.id,
      type: 'ITEMS_CHANGED',
      data,
      actorUserId: auth.userId,
    });
    await recordActivity(tx, {
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'work_order.items_changed',
      entityType: 'work_order',
      entityId: order.id,
      changes: changes as never,
      metadata: { number: order.number, ...data },
      ...client,
    });
  }

  private async load(tx: Tx, auth: AuthContext, id: string): Promise<WorkOrder> {
    return this.toDto(tx, auth, await this.mustExist(tx, auth, id));
  }

  private async toDto(tx: Tx, auth: AuthContext, header: repo.WorkOrderHeader): Promise<WorkOrder> {
    const order = header.order;
    const quote = await repo.findCurrentQuote(tx, auth.organizationId, order.id);
    const rows = await repo.listItems(tx, auth.organizationId, order.id);
    const showCost = canSeeCost(auth);
    // tempo real do cronômetro (E15): uma consulta para todos os itens da OS
    const tempos = await readItemTimes(tx, auth.organizationId, rows.map(({ item }) => item.id));
    const items: WorkOrderItem[] = rows.map(({ item, mechanicName, partOnHand, partReserved }) => ({
      id: item.id,
      type: item.type,
      serviceId: item.serviceId,
      partId: item.partId,
      description: item.description,
      partCode: item.partCode,
      brand: item.brand,
      quantity: milliToNumber(milli(item.quantity)),
      unitPriceCents: item.unitPriceCents,
      unitCostCents: showCost ? item.unitCostCents : null,
      discountCents: item.discountCents,
      totalCents: item.totalCents,
      isOptional: item.isOptional,
      approvalStatus: item.approvalStatus,
      approvedTotalCents: item.approvalStatus === 'APPROVED' ? item.approvedTotalCents : null,
      sourcing: item.sourcing,
      stockStatus: item.stockStatus,
      reservedQuantity: milliToNumber(milli(item.reservedQuantity)),
      availableQuantity:
        partOnHand === null || partReserved === null ? null : milliToNumber(milli(partOnHand) - milli(partReserved)),
      mechanic: item.mechanicUserId && mechanicName ? { id: item.mechanicUserId, name: mechanicName } : null,
      estimatedMinutes: item.estimatedMinutes,
      actualMinutes: tempos.get(item.id)?.minutes ?? 0,
      timerStartedAt: tempos.get(item.id)?.runningSince ?? null,
      timerMechanicName: tempos.get(item.id)?.runningMechanicName ?? null,
      position: item.position,
      offerUrl: showCost || item.offerVisibleToCustomer ? item.offerUrl : null,
      offerVisibleToCustomer: item.offerVisibleToCustomer,
    }));

    return {
      id: order.id,
      number: order.number,
      status: order.status,
      paymentStatus: order.paymentStatus,
      customer: {
        id: header.customer.id,
        name: header.customer.name,
        whatsapp: header.customer.whatsapp ?? header.customer.phone,
      },
      vehicle: { ...header.vehicle },
      odometerKm: order.odometerKm,
      complaint: order.complaint,
      diagnosis: order.diagnosis,
      customerNotes: order.customerNotes,
      internalNotes: order.internalNotes,
      advisor: order.advisorUserId && header.advisorName ? { id: order.advisorUserId, name: header.advisorName } : null,
      mechanic:
        order.mechanicUserId && header.mechanicName ? { id: order.mechanicUserId, name: header.mechanicName } : null,
      discountMode: order.discountMode,
      discountValue: order.discountValue,
      warrantyDays: order.warrantyDays,
      warrantyKm: order.warrantyKm,
      promisedAt: isoOrNull(order.promisedAt),
      openedAt: order.openedAt.toISOString(),
      approvedAt: isoOrNull(order.approvedAt),
      startedAt: isoOrNull(order.startedAt),
      completedAt: isoOrNull(order.completedAt),
      deliveredAt: isoOrNull(order.deliveredAt),
      canceledAt: isoOrNull(order.canceledAt),
      cancelReason: order.cancelReason,
      version: order.version,
      totals: {
        partsSubtotalCents: order.partsSubtotalCents,
        servicesSubtotalCents: order.servicesSubtotalCents,
        subtotalCents: order.partsSubtotalCents + order.servicesSubtotalCents,
        discountCents: order.discountCents,
        surchargeCents: order.surchargeCents,
        totalCents: order.totalCents,
        approvedTotalCents: order.approvedTotalCents,
        paidCents: order.paidCents,
      },
      items,
      currentQuote: quote
        ? {
            id: quote.id,
            number: quote.number,
            status: effectiveQuoteStatus(quote.status, quote.validUntil.toISOString()),
            totalCents: quote.totalCents,
            // "esperando o cliente": é o que decide se a tela mostra o link
            awaitingAnswer: isQuoteAnswerable(quote.status, quote.validUntil.toISOString()),
          }
        : null,
    };
  }
}

/** Desconto do item maior que o próprio item zerava a linha sem ninguém ver. */
function assertItemDiscountFits(quantityMilli: number, unitPriceCents: number, discountCents: number) {
  const bruto = lineGrossCents(quantityMilli, unitPriceCents);
  if (discountCents > bruto) {
    throw validationFailed([
      { path: 'body.discountCents', message: `O desconto passa do valor do item (${formatBRL(bruto)})` },
    ]);
  }
}
