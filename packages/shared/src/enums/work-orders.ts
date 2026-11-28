/**
 * Ordem de serviço (docs/ARCHITECTURE.md §8.3 e docs/DATABASE.md §5.5).
 * Os rótulos são o que a equipe da oficina lê na tela.
 */

export const WORK_ORDER_STATUSES = [
  'OPEN',
  'DIAGNOSING',
  'AWAITING_QUOTE',
  'AWAITING_APPROVAL',
  'APPROVED',
  'IN_PROGRESS',
  'WAITING_PARTS',
  'COMPLETED',
  'DELIVERED',
  'CANCELED',
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  OPEN: 'Aberta',
  DIAGNOSING: 'Em diagnóstico',
  AWAITING_QUOTE: 'Aguardando orçamento',
  AWAITING_APPROVAL: 'Aguardando aprovação',
  APPROVED: 'Aprovada',
  IN_PROGRESS: 'Em execução',
  WAITING_PARTS: 'Aguardando peça',
  COMPLETED: 'Finalizada',
  DELIVERED: 'Entregue',
  CANCELED: 'Cancelada',
};

/** Cor do selo no painel (os tons são os mesmos do componente Badge). */
export const WORK_ORDER_STATUS_TONES = {
  OPEN: 'neutral',
  DIAGNOSING: 'info',
  AWAITING_QUOTE: 'info',
  AWAITING_APPROVAL: 'warning',
  APPROVED: 'accent',
  IN_PROGRESS: 'accent',
  WAITING_PARTS: 'warning',
  COMPLETED: 'success',
  DELIVERED: 'neutral',
  CANCELED: 'danger',
} as const satisfies Record<WorkOrderStatus, 'neutral' | 'info' | 'warning' | 'accent' | 'success' | 'danger'>;

/** O carro ainda está na oficina: base do quadro e de "veículos na oficina". */
export const ACTIVE_WORK_ORDER_STATUSES = WORK_ORDER_STATUSES.filter(
  (status) => status !== 'DELIVERED' && status !== 'CANCELED',
);

/**
 * O pátio em colunas (E49): as oito situações de quem está na oficina viram
 * as cinco perguntas que a equipe faz olhando para os carros. "Aguardando
 * peça" fica na execução, marcada: o carro está parado no elevador do mesmo
 * jeito.
 */
export const PATIO_COLUMNS = [
  { key: 'chegou', label: 'Chegou', statuses: ['OPEN', 'DIAGNOSING'] },
  { key: 'orcamento', label: 'Orçamento', statuses: ['AWAITING_QUOTE', 'AWAITING_APPROVAL'] },
  { key: 'fila', label: 'Aprovada, na fila', statuses: ['APPROVED'] },
  { key: 'execucao', label: 'Em execução', statuses: ['IN_PROGRESS', 'WAITING_PARTS'] },
  { key: 'pronto', label: 'Pronto para entregar', statuses: ['COMPLETED'] },
] as const satisfies readonly { key: string; label: string; statuses: readonly WorkOrderStatus[] }[];
export type PatioColumnKey = (typeof PATIO_COLUMNS)[number]['key'];

/** Fim de linha: não sai mais de lá (o reabrir é exceção e vem de COMPLETED). */
export const TERMINAL_WORK_ORDER_STATUSES = ['DELIVERED', 'CANCELED'] as const;

/**
 * Por qual data a lista de OS recorta o período. "Abertura" responde "o que
 * entrou na semana"; "entrega", "o que saiu" — que é o que o dono soma no fim
 * do mês. "Concluída" é o carro pronto, mesmo que ainda não buscado.
 */
export const WORK_ORDER_DATE_FIELDS = ['opened', 'completed', 'delivered'] as const;
export type WorkOrderDateField = (typeof WORK_ORDER_DATE_FIELDS)[number];
export const WORK_ORDER_DATE_FIELD_LABELS: Record<WorkOrderDateField, string> = {
  opened: 'Abertura',
  completed: 'Conclusão',
  delivered: 'Entrega',
};

/** Pagamento é independente do status da OS: entregar com saldo em aberto é permitido. */
export const PAYMENT_STATUSES = ['UNPAID', 'PARTIAL', 'PAID'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  UNPAID: 'A pagar',
  PARTIAL: 'Parcial',
  PAID: 'Pago',
};

// ------------------------------- itens da OS -------------------------------

export const WORK_ORDER_ITEM_TYPES = ['SERVICE', 'PART'] as const;
export type WorkOrderItemType = (typeof WORK_ORDER_ITEM_TYPES)[number];
export const WORK_ORDER_ITEM_TYPE_LABELS: Record<WorkOrderItemType, string> = {
  SERVICE: 'Serviço',
  PART: 'Peça',
};

/** DRAFT nasce na OS; o envio do orçamento (E6) congela em PENDING. */
export const ITEM_APPROVAL_STATUSES = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type ItemApprovalStatus = (typeof ITEM_APPROVAL_STATUSES)[number];
export const ITEM_APPROVAL_STATUS_LABELS: Record<ItemApprovalStatus, string> = {
  DRAFT: 'Rascunho',
  PENDING: 'Aguardando aprovação',
  APPROVED: 'Aprovado',
  REJECTED: 'Recusado',
};

/** De onde vem a peça. Só STOCK mexe no estoque (reserva na E6, baixa na E7). */
export const ITEM_SOURCINGS = ['STOCK', 'TO_ORDER', 'CUSTOMER_PROVIDED'] as const;
export type ItemSourcing = (typeof ITEM_SOURCINGS)[number];
export const ITEM_SOURCING_LABELS: Record<ItemSourcing, string> = {
  STOCK: 'Do estoque',
  TO_ORDER: 'Comprar',
  CUSTOMER_PROVIDED: 'Peça do cliente',
};

/** Situação da reserva do item. Nome diferente do STOCK_STATUS da peça, de propósito. */
export const ITEM_STOCK_STATUSES = ['NONE', 'RESERVED', 'PARTIAL', 'CONSUMED', 'RELEASED'] as const;
export type ItemStockStatus = (typeof ITEM_STOCK_STATUSES)[number];
export const ITEM_STOCK_STATUS_LABELS: Record<ItemStockStatus, string> = {
  NONE: 'Sem reserva',
  RESERVED: 'Reservado',
  PARTIAL: 'Reserva parcial',
  CONSUMED: 'Baixado',
  RELEASED: 'Reserva liberada',
};

export const DISCOUNT_MODES = ['AMOUNT', 'PERCENT'] as const;
export type DiscountMode = (typeof DISCOUNT_MODES)[number];
export const DISCOUNT_MODE_LABELS: Record<DiscountMode, string> = {
  AMOUNT: 'R$',
  PERCENT: '%',
};

// --------------------------- timeline (eventos) ---------------------------

export const WORK_ORDER_EVENT_TYPES = [
  'CREATED',
  'STATUS_CHANGED',
  'NOTE',
  'ITEMS_CHANGED',
  'CHECK_IN',
  'CHECK_OUT',
  'PHOTO_ADDED',
  'QUOTE_SENT',
  'QUOTE_VIEWED',
  'QUOTE_APPROVED',
  'QUOTE_REJECTED',
  'CUSTOMER_QUESTION',
  /** a oficina avisou o cliente (veículo pronto, no V1 por link wa.me) */
  'CUSTOMER_NOTIFIED',
  'PAYMENT',
  'DELIVERED',
  'CANCELED',
  /** cotação de peças enviada a fornecedores (E11) */
  'SUPPLIER_QUOTE_SENT',
  /** um fornecedor respondeu a cotação (E11) */
  'SUPPLIER_QUOTE_ANSWERED',
  /** peça desta OS pedida ao fornecedor (E12) */
  'PURCHASE_ORDERED',
  /** peça desta OS chegou e foi reservada (E12) */
  'PURCHASE_RECEIVED',
  /** peça já baixada voltou para a prateleira: item removido ou reduzido (E17) */
  'PART_RETURNED',
  'INVOICE_ISSUED',
  'INVOICE_CANCELED',
  /** desconto, acréscimo, previsão, mecânico, km, garantia: com o antes e o depois */
  'DETAILS_CHANGED',
] as const;
export type WorkOrderEventType = (typeof WORK_ORDER_EVENT_TYPES)[number];
export const WORK_ORDER_EVENT_TYPE_LABELS: Record<WorkOrderEventType, string> = {
  CREATED: 'OS aberta',
  STATUS_CHANGED: 'Situação alterada',
  NOTE: 'Observação',
  ITEMS_CHANGED: 'Itens alterados',
  CHECK_IN: 'Check-in do veículo',
  CHECK_OUT: 'Check-out do veículo',
  PHOTO_ADDED: 'Foto adicionada',
  QUOTE_SENT: 'Orçamento enviado',
  QUOTE_VIEWED: 'Orçamento visualizado',
  QUOTE_APPROVED: 'Orçamento aprovado',
  QUOTE_REJECTED: 'Orçamento recusado',
  CUSTOMER_QUESTION: 'Pergunta do cliente',
  CUSTOMER_NOTIFIED: 'Cliente avisado',
  PAYMENT: 'Pagamento',
  DELIVERED: 'Veículo entregue',
  CANCELED: 'OS cancelada',
  SUPPLIER_QUOTE_SENT: 'Cotação enviada a fornecedores',
  SUPPLIER_QUOTE_ANSWERED: 'Fornecedor respondeu a cotação',
  PURCHASE_ORDERED: 'Peça pedida ao fornecedor',
  PURCHASE_RECEIVED: 'Peça chegou',
  PART_RETURNED: 'Peça devolvida ao estoque',
  INVOICE_ISSUED: 'Nota fiscal emitida',
  INVOICE_CANCELED: 'Nota fiscal cancelada',
  DETAILS_CHANGED: 'Dados da OS alterados',
};

/** Quem gerou o evento: a equipe, o cliente na página pública (E6) ou o sistema. */
export const EVENT_ACTOR_TYPES = ['USER', 'CUSTOMER', 'SYSTEM'] as const;
export type EventActorType = (typeof EVENT_ACTOR_TYPES)[number];

// ------------------------------ check-in/out ------------------------------

export const INSPECTION_TYPES = ['CHECK_IN', 'CHECK_OUT'] as const;
export type InspectionType = (typeof INSPECTION_TYPES)[number];
export const INSPECTION_TYPE_LABELS: Record<InspectionType, string> = {
  CHECK_IN: 'Check-in (entrada)',
  CHECK_OUT: 'Check-out (saída)',
};

export const CHECKLIST_STATES = ['OK', 'ISSUE', 'NA'] as const;
export type ChecklistState = (typeof CHECKLIST_STATES)[number];
export const CHECKLIST_STATE_LABELS: Record<ChecklistState, string> = {
  OK: 'Ok',
  ISSUE: 'Problema',
  NA: 'Não se aplica',
};

/**
 * Checklist padrão do check-in. Cada oficina vai poder editar o modelo (E9);
 * por isso é gravado inteiro no `jsonb` da inspeção, e não em tabela.
 */
export const DEFAULT_CHECKIN_CHECKLIST = [
  { key: 'lights', label: 'Faróis e lanternas' },
  { key: 'tires', label: 'Pneus e estepe' },
  { key: 'brakes', label: 'Freios' },
  { key: 'fluids', label: 'Níveis de fluidos' },
  { key: 'battery', label: 'Bateria' },
  { key: 'belts', label: 'Correias e mangueiras' },
  { key: 'suspension', label: 'Suspensão' },
  { key: 'glass', label: 'Vidros e palhetas' },
  { key: 'body', label: 'Lataria e pintura' },
  { key: 'interior', label: 'Interior e bancos' },
  { key: 'electronics', label: 'Painel e elétrica' },
  { key: 'ac', label: 'Ar-condicionado' },
] as const;

/** Combustível em oitavos, como o ponteiro do painel. */
export const FUEL_LEVEL_LABELS: Record<number, string> = {
  0: 'Vazio',
  1: '1/8',
  2: '1/4',
  3: '3/8',
  4: '1/2',
  5: '5/8',
  6: '3/4',
  7: '7/8',
  8: 'Cheio',
};

export const DAMAGE_ZONES = [
  'FRONT_BUMPER',
  'HOOD',
  'WINDSHIELD',
  'ROOF',
  'FRONT_LEFT',
  'FRONT_RIGHT',
  'REAR_LEFT',
  'REAR_RIGHT',
  'LEFT_SIDE',
  'RIGHT_SIDE',
  'TRUNK',
  'REAR_BUMPER',
  'WHEELS',
  'INTERIOR',
] as const;
export type DamageZone = (typeof DAMAGE_ZONES)[number];
export const DAMAGE_ZONE_LABELS: Record<DamageZone, string> = {
  FRONT_BUMPER: 'Para-choque dianteiro',
  HOOD: 'Capô',
  WINDSHIELD: 'Para-brisa',
  ROOF: 'Teto',
  FRONT_LEFT: 'Dianteira esquerda',
  FRONT_RIGHT: 'Dianteira direita',
  REAR_LEFT: 'Traseira esquerda',
  REAR_RIGHT: 'Traseira direita',
  LEFT_SIDE: 'Lateral esquerda',
  RIGHT_SIDE: 'Lateral direita',
  TRUNK: 'Porta-malas',
  REAR_BUMPER: 'Para-choque traseiro',
  WHEELS: 'Rodas',
  INTERIOR: 'Interior',
};

export const DAMAGE_KINDS = ['SCRATCH', 'DENT', 'BROKEN', 'MISSING', 'RUST', 'OTHER'] as const;
export type DamageKind = (typeof DAMAGE_KINDS)[number];
export const DAMAGE_KIND_LABELS: Record<DamageKind, string> = {
  SCRATCH: 'Risco',
  DENT: 'Amassado',
  BROKEN: 'Quebrado',
  MISSING: 'Faltando',
  RUST: 'Ferrugem',
  OTHER: 'Outro',
};

/** O que costuma ser conferido na entrada, para não sobrar discussão na entrega. */
export const DEFAULT_ACCESSORIES = [
  'Estepe',
  'Macaco',
  'Chave de roda',
  'Triângulo',
  'Tapetes',
  'Som/multimídia',
  'Documento do veículo',
] as const;

// -------------------------------- anexos ----------------------------------

export const ATTACHMENT_KINDS = ['PHOTO', 'VIDEO', 'DOCUMENT'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/**
 * `PROCESSING`, `FAILED` e `EXPIRED` só acontecem com vídeo (E45): ele chega
 * no formato do aparelho, é convertido no servidor e é apagado 7 dias depois
 * da resposta do cliente. A linha fica (a OS conta que houve vídeo); o arquivo
 * não.
 */
export const ATTACHMENT_STATUSES = ['PENDING_UPLOAD', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED'] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

/**
 * Vídeo na OS (E45, decisões de 25/10/2026).
 *
 * - 60 segundos: o suficiente para mostrar o defeito, e o que a conversão no
 *   servidor (1 vCPU) aguenta sem fila. Passou disso, o servidor corta.
 * - 7 dias depois de o cliente aprovar ou recusar o orçamento, o arquivo é
 *   apagado. Até lá a oficina e o cliente podem baixar.
 * - Vídeo que nunca chegou a uma resposta (orçamento não enviado, vencido,
 *   OS cancelada) não fica para sempre no disco: sai em 30 dias.
 */
export const VIDEO_MAX_SECONDS = 60;
export const VIDEO_RETENTION_DAYS = 7;
export const VIDEO_UNANSWERED_DAYS = 30;
/**
 * Vídeo da ENTRADA do carro (check-in): é a prova de como o carro chegou, e
 * vale enquanto o carro está na oficina e um pouco depois. Fica até 30 dias
 * depois de a OS ser entregue ou cancelada.
 */
export const CHECKIN_VIDEO_RETENTION_DAYS = 30;
