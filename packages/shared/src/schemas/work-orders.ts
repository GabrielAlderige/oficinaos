import { z } from 'zod';
import {
  CHECKLIST_STATES,
  DAMAGE_KINDS,
  DAMAGE_ZONES,
  DISCOUNT_MODES,
  EVENT_ACTOR_TYPES,
  INSPECTION_TYPES,
  ITEM_APPROVAL_STATUSES,
  ITEM_SOURCINGS,
  ITEM_STOCK_STATUSES,
  PAYMENT_STATUSES,
  WORK_ORDER_EVENT_TYPES,
  WORK_ORDER_ITEM_TYPES,
  WORK_ORDER_DATE_FIELDS,
  WORK_ORDER_STATUSES,
} from '../enums/work-orders';
import { DASHBOARD_PERIODS } from '../calendar';
import { ATTACHMENT_KINDS, ATTACHMENT_STATUSES } from '../enums/work-orders';
import { quantitySchema } from './catalog';
import { linkDeOfertaSchema, optionalText } from './common';

const cents = z.number().int().min(0).max(100_000_000);
const positiveQuantity = quantitySchema.refine((v) => v > 0, 'A quantidade precisa ser maior que zero');
const odometer = z.number().int().min(0).max(9_999_999);

/** Data e hora em ISO. Validada pelo próprio parser, sem depender de formato exato. */
const isoDateTime = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Data inválida');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');

const person = z.object({ id: z.uuid(), name: z.string() });

// ------------------------------- itens da OS -------------------------------

/**
 * Item da OS. Com `serviceId`/`partId`, a API preenche nome e preço pelo
 * catálogo (serviço por hora usa a hora técnica da oficina); sem eles, é item
 * avulso e a descrição é obrigatória.
 */
export const workOrderItemInputSchema = z
  .object({
    type: z.enum(WORK_ORDER_ITEM_TYPES),
    serviceId: z.uuid().nullable().default(null),
    partId: z.uuid().nullable().default(null),
    description: optionalText(200).default(''),
    quantity: positiveQuantity.default(1),
    /** null = preço do catálogo */
    unitPriceCents: cents.nullable().default(null),
    /**
     * Custo do item avulso (a peça comprada fora). Sem ele a margem da DRE
     * saía de 93%: peça de R$ 480 com custo zero é lucro que não existe. Só
     * vale para quem vê custo; item do catálogo usa o custo do estoque.
     */
    unitCostCents: cents.nullable().optional(),
    discountCents: cents.default(0),
    /** "recomendado": o cliente pode desmarcar na página pública (E6) */
    isOptional: z.boolean().default(false),
    sourcing: z.enum(ITEM_SOURCINGS).default('STOCK'),
    mechanicUserId: z.uuid().nullable().default(null),
    estimatedMinutes: z.number().int().min(1).max(12_000).nullable().default(null),
    /** anúncio da peça numa loja online (Mercado Livre…): de onde ela vai sair */
    offerUrl: linkDeOfertaSchema.nullable().default(null),
    /** o link aparece no orçamento do cliente; sem isso, é só da oficina */
    offerVisibleToCustomer: z.boolean().default(false),
  })
  .refine((v) => v.serviceId !== null || v.partId !== null || v.description.trim().length >= 2, {
    path: ['description'],
    message: 'Escolha do catálogo ou descreva o item',
  });

export const updateWorkOrderItemSchema = z.object({
  description: optionalText(200).optional(),
  quantity: positiveQuantity.optional(),
  unitPriceCents: cents.optional(),
  /** custo da linha (margem); só grava para quem vê custo */
  unitCostCents: cents.nullable().optional(),
  discountCents: cents.optional(),
  isOptional: z.boolean().optional(),
  sourcing: z.enum(ITEM_SOURCINGS).optional(),
  mechanicUserId: z.uuid().nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(12_000).nullable().optional(),
});

/**
 * O anúncio da peça (Mercado Livre, Shopee, autopeças com site). Mexer nele não
 * muda o preço nem o que o cliente já recebeu — o orçamento enviado é cópia
 * congelada —, então vale até em item já aprovado: é ali que a oficina guarda
 * de onde vai comprar.
 */
export const setItemOfferSchema = z.object({
  /** null = tirar o link */
  url: linkDeOfertaSchema.nullable(),
  /** mostrar no orçamento do cliente (vale para o PRÓXIMO envio) */
  visibleToCustomer: z.boolean().default(false),
  /** quanto a peça custa no anúncio, com o frete: vira o custo do item (margem) */
  costCents: cents.nullable().optional(),
});

export const reorderItemsSchema = z.object({ itemIds: z.array(z.uuid()).min(1).max(200) });

// --------------------------------- a OS ---------------------------------

export const createWorkOrderSchema = z.object({
  customerId: z.uuid(),
  vehicleId: z.uuid(),
  odometerKm: odometer.nullable().default(null),
  /** km menor que o último do carro: a mesma confirmação do check-in e do cadastro */
  confirmOdometerDecrease: z.boolean().optional(),
  /** relato do cliente: "barulho ao frear" */
  complaint: optionalText(2000).default(''),
  promisedAt: isoDateTime.nullable().default(null),
  advisorUserId: z.uuid().nullable().default(null),
  mechanicUserId: z.uuid().nullable().default(null),
  items: z.array(workOrderItemInputSchema).max(100).default([]),
});

const workOrderFields = {
  odometerKm: odometer.nullable(),
  complaint: optionalText(2000),
  diagnosis: optionalText(4000),
  /** aparece no orçamento e na OS impressa */
  customerNotes: optionalText(2000),
  /** só a equipe vê */
  internalNotes: optionalText(2000),
  advisorUserId: z.uuid().nullable(),
  mechanicUserId: z.uuid().nullable(),
  promisedAt: isoDateTime.nullable(),
  discountMode: z.enum(DISCOUNT_MODES).nullable(),
  /** centavos quando AMOUNT, basis points quando PERCENT */
  discountValue: z.number().int().min(0).max(100_000_000),
  surchargeCents: cents,
  warrantyDays: z.number().int().min(0).max(3650).nullable(),
  warrantyKm: z.number().int().min(0).max(1_000_000).nullable(),
};

/** `version` é obrigatória: lock otimista (atendente e mecânico editando juntos). */
export const updateWorkOrderSchema = z
  .object(workOrderFields)
  .partial()
  .extend({ version: z.number().int().min(1) });

export const cancelWorkOrderSchema = z.object({
  reason: z.string().trim().min(3, 'Explique o motivo do cancelamento').max(500),
});

export const workOrderNoteSchema = z.object({
  text: z.string().trim().min(1, 'Escreva a observação').max(2000),
});

/** 'AAAA-MM-DD' que existe no calendário (31/02 e mês 13 voltam 400, não lista vazia) */
const diaDoCalendario = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida')
  .refine((v) => {
    const data = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(data.getTime()) && data.toISOString().startsWith(v);
  }, 'Data inválida');

export const workOrderListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  /** 'active' = tudo que ainda está na oficina */
  status: z.enum([...WORK_ORDER_STATUSES, 'active', 'all']).default('active'),
  mechanicId: z.uuid().optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  /**
   * Recorte por período, no calendário da OFICINA (dia, semana, mês ou
   * intervalo). Sem `period`, a lista não corta por data.
   */
  period: z.enum(DASHBOARD_PERIODS).optional(),
  fromDay: diaDoCalendario.optional(),
  toDay: diaDoCalendario.optional(),
  /** qual data da OS o período olha: quando entrou ou quando foi entregue */
  dateBy: z.enum(WORK_ORDER_DATE_FIELDS).default('opened'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

// ------------------------------- check-in -------------------------------

export const inspectionInputSchema = z.object({
  type: z.enum(INSPECTION_TYPES),
  odometerKm: odometer.nullable().default(null),
  /** oitavos, como o ponteiro do painel */
  fuelLevel: z.number().int().min(0).max(8).nullable().default(null),
  checklist: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(60),
        label: z.string().trim().min(1).max(120),
        state: z.enum(CHECKLIST_STATES),
        note: optionalText(200).default(''),
      }),
    )
    .max(60)
    .default([]),
  damages: z
    .array(
      z.object({
        zone: z.enum(DAMAGE_ZONES),
        kind: z.enum(DAMAGE_KINDS),
        note: optionalText(200).default(''),
        attachmentId: z.uuid().nullable().default(null),
      }),
    )
    .max(60)
    .default([]),
  accessories: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  notes: optionalText(2000).default(''),
});

/**
 * Corpo do check-in. A confirmação de km menor é só de ENTRADA: não entra no
 * DTO da inspeção, que é o que ficou registrado do veículo.
 */
export const createInspectionSchema = inspectionInputSchema.extend({
  confirmOdometerDecrease: z.boolean().default(false),
  /**
   * Fotos e vídeo da entrada, enviados ANTES pela rota de upload de sempre (o
   * mesmo caminho da entrega, E28). Sem isso a foto subia para a OS e nunca
   * ficava presa ao check-in: sumia da tela quando o diálogo fechava.
   */
  attachmentIds: z.array(z.uuid()).max(20).default([]),
});

// --------------------------------- saída ---------------------------------

export const workOrderItemSchema = z.object({
  id: z.uuid(),
  type: z.enum(WORK_ORDER_ITEM_TYPES),
  serviceId: z.uuid().nullable(),
  partId: z.uuid().nullable(),
  description: z.string(),
  partCode: z.string().nullable(),
  brand: z.string().nullable(),
  quantity: z.number(),
  unitPriceCents: z.number().int(),
  /** null para quem não tem parts:view_cost */
  unitCostCents: z.number().int().nullable(),
  discountCents: z.number().int(),
  totalCents: z.number().int(),
  isOptional: z.boolean(),
  approvalStatus: z.enum(ITEM_APPROVAL_STATUSES),
  /** o total da linha quando o cliente aprovou; difere de `totalCents` se alguém mexeu depois */
  approvedTotalCents: z.number().int().nullable(),
  sourcing: z.enum(ITEM_SOURCINGS),
  stockStatus: z.enum(ITEM_STOCK_STATUSES),
  reservedQuantity: z.number(),
  /** disponível da peça agora (em estoque − reservado); null para item sem peça */
  availableQuantity: z.number().nullable(),
  mechanic: person.nullable(),
  estimatedMinutes: z.number().int().nullable(),
  /** soma das voltas fechadas do cronômetro (E15) */
  actualMinutes: z.number().int(),
  /** quando a volta em andamento começou; null = cronômetro parado */
  timerStartedAt: z.string().nullable(),
  timerMechanicName: z.string().nullable(),
  position: z.number().int(),
  /**
   * Link do anúncio. Mostra preço de compra, então segue a regra do custo:
   * null para quem não tem parts:view_cost — a não ser que a oficina tenha
   * marcado para o cliente ver (aí não é segredo de ninguém).
   */
  offerUrl: z.string().nullable(),
  offerVisibleToCustomer: z.boolean(),
});

export const workOrderTotalsSchema = z.object({
  partsSubtotalCents: z.number().int(),
  servicesSubtotalCents: z.number().int(),
  subtotalCents: z.number().int(),
  discountCents: z.number().int(),
  surchargeCents: z.number().int(),
  totalCents: z.number().int(),
  /** total do que o cliente já aprovou (E6) */
  approvedTotalCents: z.number().int(),
  paidCents: z.number().int(),
});

export const workOrderVehicleSchema = z.object({
  id: z.uuid(),
  plate: z.string().nullable(),
  make: z.string(),
  model: z.string(),
  version: z.string().nullable(),
  yearManufacture: z.number().int().nullable(),
  yearModel: z.number().int().nullable(),
  odometerKm: z.number().int().nullable(),
});

export const workOrderSchema = z.object({
  id: z.uuid(),
  number: z.number().int(),
  status: z.enum(WORK_ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  customer: z.object({ id: z.uuid(), name: z.string(), whatsapp: z.string().nullable() }),
  vehicle: workOrderVehicleSchema,
  odometerKm: z.number().int().nullable(),
  complaint: z.string().nullable(),
  diagnosis: z.string().nullable(),
  customerNotes: z.string().nullable(),
  internalNotes: z.string().nullable(),
  advisor: person.nullable(),
  mechanic: person.nullable(),
  discountMode: z.enum(DISCOUNT_MODES).nullable(),
  discountValue: z.number().int(),
  warrantyDays: z.number().int().nullable(),
  warrantyKm: z.number().int().nullable(),
  promisedAt: z.string().nullable(),
  openedAt: z.string(),
  approvedAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  canceledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  version: z.number().int(),
  totals: workOrderTotalsSchema,
  items: z.array(workOrderItemSchema),
  /**
   * O orçamento mais recente desta OS (docs/API.md: o GET da OS é o agregado
   * "OS + itens + orçamento atual + totais"). Evita a tela ter que caçar o
   * orçamento numa segunda chamada só para saber se há link esperando resposta.
   */
  currentQuote: z
    .object({
      id: z.uuid(),
      number: z.number().int(),
      status: z.string(),
      totalCents: z.number().int(),
      awaitingAnswer: z.boolean(),
    })
    .nullable(),
});

export const workOrderListItemSchema = z.object({
  id: z.uuid(),
  number: z.number().int(),
  status: z.enum(WORK_ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  customerName: z.string(),
  vehiclePlate: z.string().nullable(),
  vehicleName: z.string(),
  mechanicName: z.string().nullable(),
  itemCount: z.number().int(),
  totalCents: z.number().int(),
  promisedAt: z.string().nullable(),
  openedAt: z.string(),
  completedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
});

/**
 * Histórico de atendimentos de um carro ou de um cliente: cada OS com o que
 * foi feito nela. Um dos dois filtros, nunca os dois e nunca nenhum.
 */
export const workOrderHistoryQuerySchema = z
  .object({
    vehicleId: z.uuid().optional(),
    customerId: z.uuid().optional(),
  })
  .refine((q) => Boolean(q.vehicleId) !== Boolean(q.customerId), 'Informe o veículo ou o cliente');

export const workOrderHistoryEntrySchema = z.object({
  id: z.uuid(),
  number: z.number().int(),
  status: z.enum(WORK_ORDER_STATUSES),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  openedAt: z.string(),
  deliveredAt: z.string().nullable(),
  odometerKm: z.number().int().nullable(),
  totalCents: z.number().int(),
  complaint: z.string().nullable(),
  mechanicName: z.string().nullable(),
  vehicleId: z.uuid(),
  vehiclePlate: z.string().nullable(),
  vehicleName: z.string(),
  /** o que entrou na OS; item recusado pelo cliente não foi feito e fica de fora */
  items: z.array(
    z.object({
      type: z.enum(WORK_ORDER_ITEM_TYPES),
      description: z.string(),
      quantity: z.number(),
    }),
  ),
});

/**
 * O dia do mecânico no celular (E24): os carros que estão com ele e o
 * cronômetro que ficou correndo. É uma resposta pequena de propósito — ela
 * abre no 3G da oficina, e cada campo a mais é meio segundo a mais.
 */
export const myDaySchema = z.object({
  runningTimer: z
    .object({
      workOrderId: z.uuid(),
      workOrderNumber: z.number().int(),
      itemId: z.uuid(),
      itemDescription: z.string(),
      startedAt: z.iso.datetime(),
    })
    .nullable(),
  orders: z.array(
    z.object({
      id: z.uuid(),
      number: z.number().int(),
      status: z.enum(WORK_ORDER_STATUSES),
      customerName: z.string(),
      vehicleName: z.string(),
      vehiclePlate: z.string().nullable(),
      promisedAt: z.string().nullable(),
      complaint: z.string().nullable(),
      /** o cronômetro correndo é DESTA OS */
      hasRunningTimer: z.boolean(),
    }),
  ),
});
export type MyDay = z.infer<typeof myDaySchema>;

export const workOrderEventSchema = z.object({
  id: z.uuid(),
  type: z.enum(WORK_ORDER_EVENT_TYPES),
  data: z.record(z.string(), z.unknown()),
  actorType: z.enum(EVENT_ACTOR_TYPES),
  actorName: z.string().nullable(),
  createdAt: z.string(),
});

export const attachmentSchema = z.object({
  id: z.uuid(),
  kind: z.enum(ATTACHMENT_KINDS),
  fileName: z.string().nullable(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  caption: z.string().nullable(),
  visibleToCustomer: z.boolean(),
  status: z.enum(ATTACHMENT_STATUSES),
  /** URL temporária de leitura; null enquanto o upload não terminou */
  url: z.string().nullable(),
  createdAt: z.string(),
  /** de qual serviço ou peça da OS o anexo fala (o vídeo mostra ao lado) */
  workOrderItemId: z.uuid().nullable().default(null),
  /** vídeo (E45): a capa, o link que baixa em vez de tocar, e a duração */
  posterUrl: z.string().nullable().default(null),
  downloadUrl: z.string().nullable().default(null),
  durationSeconds: z.number().int().nullable().default(null),
  /** vídeo (E45): quando o arquivo é apagado; null = o cliente ainda não respondeu */
  expiresAt: z.string().nullable().default(null),
  /** foto ou vídeo do check-in/entrega: não é do defeito, não vai para o orçamento */
  inspectionId: z.uuid().nullable().default(null),
});

export const inspectionSchema = inspectionInputSchema.extend({
  id: z.uuid(),
  performedByName: z.string().nullable(),
  performedAt: z.string(),
  /** quem recebeu o carro assinou na tela (E28); null = entregue sem assinatura */
  customerAcknowledgedAt: z.string().nullable().default(null),
  signerName: z.string().nullable().default(null),
  signature: attachmentSchema.nullable().default(null),
  /** as fotos do carro na entrada (check-in) ou na entrega */
  photos: z.array(attachmentSchema).default([]),
  /** o vídeo da volta no carro na entrada (E47) */
  videos: z.array(attachmentSchema).default([]),
});

/**
 * Entrega do veículo (E28). Tudo é opcional por padrão: a oficina que quiser o
 * comprovante liga "exigir assinatura" nas configurações, e aí a entrega sem
 * assinatura é recusada. A assinatura e as fotos sobem ANTES, pela rota de
 * upload de sempre; aqui só chegam os ids.
 */
export const deliverWorkOrderSchema = z.object({
  signerName: optionalText(120).default(''),
  signatureAttachmentId: z.uuid().nullable().default(null),
  photoAttachmentIds: z.array(z.uuid()).max(12).default([]),
  odometerKm: odometer.nullable().default(null),
  notes: optionalText(500).default(''),
  /**
   * Fiado na OS: o carro sai com saldo e o cliente paga depois. A data vira o
   * vencimento da conta a receber, que antes ficava vencendo no dia da
   * finalização e aparecia como "vencida" no dia seguinte.
   */
  balanceDueDate: isoDate.nullable().default(null),
});

/** Contagem por status, para o quadro da oficina. */
export const workOrderBoardSchema = z.object({
  counts: z.array(z.object({ status: z.enum(WORK_ORDER_STATUSES), count: z.number().int() })),
  activeTotal: z.number().int(),
});

// -------------------------------- uploads --------------------------------

/** No MVP 1: foto comprimida no aparelho e documento. Vídeo entra no MVP 2 (§11). */
export const UPLOAD_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

export const createUploadSchema = z
  .object({
    kind: z.enum(['PHOTO', 'DOCUMENT']),
    mimeType: z.enum(UPLOAD_MIME_TYPES),
    sizeBytes: z.number().int().positive(),
    fileName: optionalText(200).default(''),
    /** a quem o arquivo pertence: pelo menos um */
    workOrderId: z.uuid().nullable().default(null),
    workOrderItemId: z.uuid().nullable().default(null),
    inspectionId: z.uuid().nullable().default(null),
    vehicleId: z.uuid().nullable().default(null),
    caption: optionalText(200).default(''),
    /** a página pública do orçamento (E6) só mostra o que está marcado aqui */
    visibleToCustomer: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.workOrderId ?? v.inspectionId ?? v.vehicleId), {
    path: ['workOrderId'],
    message: 'Informe a OS ou o veículo do arquivo',
  });

/**
 * Vídeo na OS (E45). Aceita o que os aparelhos gravam de fábrica — o iPhone
 * grava `.mov` em HEVC, o Android `.mp4` (alguns `3gpp`), o computador `webm`
 * — porque o servidor converte tudo para MP4 H.264, o único formato que toca
 * em qualquer navegador.
 */
export const VIDEO_UPLOAD_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/3gpp',
  'video/x-m4v',
  'video/x-matroska',
] as const;
export type VideoUploadMimeType = (typeof VIDEO_UPLOAD_MIME_TYPES)[number];

/** O tipo pela extensão, para quando o aparelho manda o arquivo sem tipo. */
export function videoMimeFromFileName(fileName: string): VideoUploadMimeType | null {
  const extensao = fileName.toLowerCase().split('.').pop() ?? '';
  const porExtensao: Record<string, VideoUploadMimeType> = {
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    qt: 'video/quicktime',
    webm: 'video/webm',
    '3gp': 'video/3gpp',
    m4v: 'video/x-m4v',
    mkv: 'video/x-matroska',
  };
  return porExtensao[extensao] ?? null;
}

export const createVideoUploadSchema = z.object({
  mimeType: z.enum(VIDEO_UPLOAD_MIME_TYPES, { error: 'Formato de vídeo não reconhecido' }),
  sizeBytes: z.number().int().positive(),
  fileName: optionalText(200).default(''),
  workOrderId: z.uuid(),
  /** de qual serviço ou peça o vídeo fala; aparece ao lado dele para o cliente */
  workOrderItemId: z.uuid().nullable().default(null),
  caption: optionalText(200).default(''),
  /** vídeo é feito para o cliente ver: marcado por padrão */
  visibleToCustomer: z.boolean().default(true),
});

/** O que o painel recebe para enviar o arquivo direto ao storage. */
export const uploadTicketSchema = z.object({
  attachment: attachmentSchema,
  uploadUrl: z.string(),
  expiresAt: z.string(),
});

export type CreateUploadInput = z.output<typeof createUploadSchema>;
export type CreateVideoUploadInput = z.output<typeof createVideoUploadSchema>;
export type UploadTicket = z.infer<typeof uploadTicketSchema>;
export type WorkOrderItemInput = z.input<typeof workOrderItemInputSchema>;
export type WorkOrderItem = z.infer<typeof workOrderItemSchema>;
export type CreateWorkOrderInput = z.output<typeof createWorkOrderSchema>;
export type UpdateWorkOrderInput = z.output<typeof updateWorkOrderSchema>;
export type WorkOrder = z.infer<typeof workOrderSchema>;
export type WorkOrderListItem = z.infer<typeof workOrderListItemSchema>;
export type WorkOrderHistoryQuery = z.output<typeof workOrderHistoryQuerySchema>;
export type WorkOrderHistoryEntry = z.infer<typeof workOrderHistoryEntrySchema>;
export type WorkOrderTotals = z.infer<typeof workOrderTotalsSchema>;
export type WorkOrderEvent = z.infer<typeof workOrderEventSchema>;
export type InspectionInput = z.output<typeof inspectionInputSchema>;
export type CreateInspectionInput = z.output<typeof createInspectionSchema>;
export type Inspection = z.infer<typeof inspectionSchema>;
export type WorkOrderBoard = z.infer<typeof workOrderBoardSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type DeliverWorkOrderInput = z.output<typeof deliverWorkOrderSchema>;

export type SetItemOfferInput = z.output<typeof setItemOfferSchema>;
