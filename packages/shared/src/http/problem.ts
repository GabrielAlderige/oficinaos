import { z } from 'zod';

/**
 * Códigos de erro estáveis da API. O front decide a mensagem pelo `code`,
 * nunca pelo texto. Novos códigos entram aqui conforme os módulos nascem.
 */
export const ErrorCode = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  /** assistente com IA (E49) sem a chave configurada no servidor */
  ASSISTANT_DISABLED: 'ASSISTANT_DISABLED',
  /** a franquia do mês acabou e não há pacote extra (a oficina compra mais) */
  ASSISTANT_QUOTA_EXHAUSTED: 'ASSISTANT_QUOTA_EXHAUSTED',
  INTERNAL: 'INTERNAL',
  // auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  /** a conta tem verificação em duas etapas: falta o código do app */
  TOTP_REQUIRED: 'TOTP_REQUIRED',
  /** o código do app (ou de recuperação) não confere */
  TOTP_INVALID: 'TOTP_INVALID',
  EMAIL_ALREADY_REGISTERED: 'EMAIL_ALREADY_REGISTERED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  NO_ACTIVE_MEMBERSHIP: 'NO_ACTIVE_MEMBERSHIP',
  // equipe
  LAST_OWNER: 'LAST_OWNER',
  ALREADY_MEMBER: 'ALREADY_MEMBER',
  PLAN_LIMIT_REACHED: 'PLAN_LIMIT_REACHED',
  /** o plano não inclui esta funcionalidade (E40): o painel oferece o upgrade */
  PLAN_FEATURE_REQUIRED: 'PLAN_FEATURE_REQUIRED',
  // clientes e veículos
  CUSTOMER_DOCUMENT_TAKEN: 'CUSTOMER_DOCUMENT_TAKEN',
  PLATE_ALREADY_REGISTERED: 'PLATE_ALREADY_REGISTERED',
  ODOMETER_DECREASE: 'ODOMETER_DECREASE',
  // catálogo e estoque
  SERVICE_NAME_TAKEN: 'SERVICE_NAME_TAKEN',
  PART_SKU_TAKEN: 'PART_SKU_TAKEN',
  CATEGORY_NAME_TAKEN: 'CATEGORY_NAME_TAKEN',
  STOCK_NOT_TRACKED: 'STOCK_NOT_TRACKED',
  STOCK_NO_CHANGE: 'STOCK_NO_CHANGE',
  /** a venda deixaria peça com saldo negativo: precisa de confirmação (ou a oficina não permite) */
  NEGATIVE_STOCK: 'NEGATIVE_STOCK',
  // ordem de serviço
  /** o PATCH veio com uma versão velha: outra pessoa salvou antes */
  WORK_ORDER_VERSION_CONFLICT: 'WORK_ORDER_VERSION_CONFLICT',
  /** a ação não vale a partir do status atual */
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  /** desconto acima do limite do papel: "peça a um gerente" */
  DISCOUNT_ABOVE_LIMIT: 'DISCOUNT_ABOVE_LIMIT',
  /** OS entregue ou cancelada não recebe mais mudança */
  WORK_ORDER_NOT_EDITABLE: 'WORK_ORDER_NOT_EDITABLE',
  /** item já aprovado pelo cliente: precisa de work_orders:edit_approved */
  ITEM_ALREADY_APPROVED: 'ITEM_ALREADY_APPROVED',
  /** o arquivo não terminou de subir para o storage */
  UPLOAD_INCOMPLETE: 'UPLOAD_INCOMPLETE',
  /** o item tem tempo apontado: tirar ele apagaria trabalho que alguém fez */
  ITEM_HAS_TIME_LOGGED: 'ITEM_HAS_TIME_LOGGED',
  // pagamento
  /** o valor passa do que falta receber: crédito a favor do cliente é MVP 2 */
  PAYMENT_EXCEEDS_BALANCE: 'PAYMENT_EXCEEDS_BALANCE',
  /** o lançamento já estava cancelado */
  PAYMENT_ALREADY_CANCELED: 'PAYMENT_ALREADY_CANCELED',
  // fornecedores
  /** assinatura vencida: a oficina lê tudo, mas não grava até acertar */
  SUBSCRIPTION_BLOCKED: 'SUBSCRIPTION_BLOCKED',
  /** já existe fornecedor com este CNPJ na oficina */
  SUPPLIER_DOCUMENT_TAKEN: 'SUPPLIER_DOCUMENT_TAKEN',
  // cotação com fornecedores
  /** cancelada, já escolhida ou vencida: não aceita mais resposta */
  SUPPLIER_QUOTE_CLOSED: 'SUPPLIER_QUOTE_CLOSED',
  /** a resposta veio para um conteúdo diferente do atual */
  SUPPLIER_QUOTE_OUTDATED: 'SUPPLIER_QUOTE_OUTDATED',
  // compras
  /** a escolha desta peça já virou pedido de compra: não se troca mais */
  SUPPLIER_QUOTE_ORDERED: 'SUPPLIER_QUOTE_ORDERED',
  /** o pedido não está numa situação que aceite esta ação (editar rascunho, receber, cancelar) */
  PURCHASE_ORDER_STATE: 'PURCHASE_ORDER_STATE',
  /** o rascunho mudou desde que a tela abriu */
  PURCHASE_ORDER_VERSION_CONFLICT: 'PURCHASE_ORDER_VERSION_CONFLICT',
  // financeiro (E13)
  /** o lançamento não está numa situação que aceite esta ação (baixar, editar, parcelar) */
  FINANCE_ENTRY_STATE: 'FINANCE_ENTRY_STATE',
  /** a baixa passa do que falta no lançamento */
  FINANCE_EXCEEDS_BALANCE: 'FINANCE_EXCEEDS_BALANCE',
  /** conta gerada pela OS: o valor é o da OS, e muda lá */
  FINANCE_ENTRY_MIRRORED: 'FINANCE_ENTRY_MIRRORED',
  /** já existe categoria com este nome nesta direção */
  FINANCE_CATEGORY_NAME_TAKEN: 'FINANCE_CATEGORY_NAME_TAKEN',
  /** categoria em uso, ou do sistema: não se apaga */
  FINANCE_CATEGORY_IN_USE: 'FINANCE_CATEGORY_IN_USE',
  // agenda
  /** o mecânico já tem compromisso naquela hora; com `force` o encaixe passa */
  APPOINTMENT_CONFLICT: 'APPOINTMENT_CONFLICT',
  /** o check-in já foi feito: o agendamento já tem OS */
  APPOINTMENT_ALREADY_CHECKED_IN: 'APPOINTMENT_ALREADY_CHECKED_IN',
  // WhatsApp oficial (E22)
  /** o cliente não tem WhatsApp no cadastro: não há para onde mandar */
  CUSTOMER_WITHOUT_WHATSAPP: 'CUSTOMER_WITHOUT_WHATSAPP',
  /** passaram-se 24 h da última mensagem do cliente: só modelo aprovado sai agora */
  WHATSAPP_WINDOW_CLOSED: 'WHATSAPP_WINDOW_CLOSED',
  /** o modelo ainda não foi aprovado pela Meta: mandar assim volta erro dela */
  WHATSAPP_TEMPLATE_NOT_APPROVED: 'WHATSAPP_TEMPLATE_NOT_APPROVED',
  /** a Meta recusou o envio; a mensagem dela sobe junto */
  WHATSAPP_SEND_FAILED: 'WHATSAPP_SEND_FAILED',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Corpo de erro no formato RFC 9457 (application/problem+json). */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  requestId: z.string().optional(),
  /**
   * Dado estruturado do erro, quando a tela precisa reagir e não só mostrar
   * texto. Hoje só o PLAN_FEATURE_REQUIRED usa: manda a funcionalidade e o
   * plano que a libera, para o painel abrir o convite já no plano certo em vez
   * de o front ter de adivinhar lendo a frase.
   */
  meta: z.record(z.string(), z.unknown()).optional(),
});

export type Problem = z.infer<typeof problemSchema>;
