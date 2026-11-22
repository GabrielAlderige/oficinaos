import { z } from 'zod';

/**
 * Assistente com IA (E49): a pessoa da oficina pergunta em português — "tem
 * pastilha do Onix no estoque?", "o que tem na agenda amanhã?", "cadastra o
 * cliente João, WhatsApp 35 99999-0000" — e o assistente consulta o sistema.
 *
 * Duas regras que não se negociam:
 * 1. Ele **consulta** com as permissões de quem pergunta: o mecânico não vê
 *    pelo assistente o que não vê na tela.
 * 2. Ele **não grava nada sozinho**. Cadastro, item na OS e entrada de estoque
 *    viram uma proposta com um botão; quem confirma é a pessoa, pela mesma
 *    rota (e validação) da tela normal.
 */

export const ASSISTANT_MAX_TURNS = 20;

export const assistantChatSchema = z.object({
  /** a conversa até aqui, só texto; a última é a pergunta nova */
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(2_000),
      }),
    )
    .min(1)
    .max(ASSISTANT_MAX_TURNS),
});
export type AssistantChatInput = z.infer<typeof assistantChatSchema>;

export const assistantProposalSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('customer'),
    name: z.string(),
    whatsapp: z.string(),
    email: z.string(),
  }),
  z.object({
    kind: z.literal('service'),
    name: z.string(),
    priceCents: z.number().int().nullable(),
    estimatedMinutes: z.number().int().nullable(),
  }),
  /**
   * "Põe 4 velas no Onix": um item na OS. A API já conferiu a OS (existe e
   * aceita alteração) e a peça ou o serviço do catálogo; o que aparece no
   * cartão é o que está no banco, não o que o modelo disse.
   */
  z.object({
    kind: z.literal('work_order_item'),
    workOrderId: z.uuid(),
    workOrderNumber: z.number().int(),
    vehicleLabel: z.string(),
    type: z.enum(['PART', 'SERVICE']),
    partId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    description: z.string(),
    quantity: z.number(),
    /** null = preço do catálogo, como na tela da OS */
    unitPriceCents: z.number().int().nullable(),
    /** o preço que vai entrar, só para mostrar no cartão; null se o catálogo não tem preço */
    displayPriceCents: z.number().int().nullable(),
    /** peça avulsa (fora do catálogo) ou sem saldo: o cartão avisa */
    warning: z.string().nullable(),
  }),
  /** "Chegaram 10 filtros de óleo a 18 reais": entrada no estoque (custo médio). */
  z.object({
    kind: z.literal('stock_entry'),
    partId: z.uuid(),
    partName: z.string(),
    unit: z.string(),
    quantity: z.number(),
    unitCostCents: z.number().int().nullable(),
    reason: z.string(),
    /** saldo antes da entrada, para o cartão mostrar "de X para Y" */
    quantityOnHand: z.number(),
  }),
  /** Peça nova no catálogo, com o estoque que já está na prateleira. */
  z.object({
    kind: z.literal('part'),
    name: z.string(),
    manufacturer: z.string(),
    /** código do fabricante: é por ele que se pede no balcão */
    manufacturerCode: z.string(),
    salePriceCents: z.number().int().nullable(),
    initialQuantity: z.number(),
    initialUnitCostCents: z.number().int().nullable(),
  }),
]);
export type AssistantProposal = z.infer<typeof assistantProposalSchema>;

export const assistantReplySchema = z.object({
  reply: z.string(),
  /** atalhos para o que o assistente encontrou (a OS, a peça, o cliente) */
  links: z.array(z.object({ label: z.string(), href: z.string() })),
  proposals: z.array(assistantProposalSchema),
});
export type AssistantReply = z.infer<typeof assistantReplySchema>;

// =============================== franquia do mês ===============================

/**
 * A franquia (D-assistente): o Nitro traz 600 perguntas por mês; acabou, a
 * oficina compra um pacote pré-pago. Pacote não vence: o que sobra passa para
 * o mês seguinte, depois da franquia nova.
 *
 * A unidade que o dono vê é PERGUNTA. Por dentro, cada pergunta grava os
 * tokens e o custo real (`assistant_usage`), que é o número que a plataforma
 * acompanha para saber se a franquia e o preço do pacote fecham a conta.
 */
export const ASSISTANT_MONTHLY_INCLUDED = 600;
export const ASSISTANT_PACK = { questions: 300, priceCents: 9_900 } as const;
/** fração da franquia em que o sino avisa que está acabando */
export const ASSISTANT_WARN_FRACTION = 0.8;

export const ASSISTANT_QUOTA_LEVELS = ['OK', 'WARNING', 'ON_PACK', 'EXHAUSTED'] as const;
export type AssistantQuotaLevel = (typeof ASSISTANT_QUOTA_LEVELS)[number];

export interface AssistantQuota {
  included: number;
  usedFromPlan: number;
  /** perguntas de pacote ainda disponíveis (compradas e não usadas) */
  packBalance: number;
  /** o que dá para perguntar agora: o que falta da franquia + o pacote */
  remaining: number;
  level: AssistantQuotaLevel;
  /** de onde sai a PRÓXIMA pergunta; null = não sai */
  nextSource: 'PLAN' | 'PACK' | null;
}

/**
 * A conta da franquia, pura: a API usa para decidir, a tela para mostrar, e o
 * teste prova as bordas (599, 600, pacote zerado).
 */
export function assistantQuota(input: { included: number; usedFromPlan: number; packBalance: number }): AssistantQuota {
  const faltaDoPlano = Math.max(0, input.included - input.usedFromPlan);
  const pacote = Math.max(0, input.packBalance);
  const remaining = faltaDoPlano + pacote;
  const nextSource = faltaDoPlano > 0 ? 'PLAN' : pacote > 0 ? 'PACK' : null;
  const level: AssistantQuotaLevel =
    remaining === 0
      ? 'EXHAUSTED'
      : faltaDoPlano === 0
        ? 'ON_PACK'
        : input.usedFromPlan >= Math.ceil(input.included * ASSISTANT_WARN_FRACTION) && pacote === 0
          ? 'WARNING'
          : 'OK';
  return { included: input.included, usedFromPlan: Math.min(input.usedFromPlan, input.included), packBalance: pacote, remaining, level, nextSource };
}

export const ASSISTANT_PACK_STATUSES = ['PENDING', 'PAID', 'CANCELED', 'EXPIRED'] as const;
export type AssistantPackStatus = (typeof ASSISTANT_PACK_STATUSES)[number];

export const assistantPackSchema = z.object({
  id: z.uuid(),
  questions: z.number().int(),
  priceCents: z.number().int(),
  status: z.enum(ASSISTANT_PACK_STATUSES),
  /** Pix copia e cola (no simulador, um texto que NÃO é Pix válido) */
  pixPayload: z.string().nullable(),
  /** página do gateway com Pix, boleto e cartão */
  paymentUrl: z.string().nullable(),
  /** o gateway é o simulador: nada foi cobrado de verdade */
  simulated: z.boolean(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});
export type AssistantPack = z.infer<typeof assistantPackSchema>;

export const assistantStatusSchema = z.object({
  /** a chave da IA está configurada no servidor */
  enabled: z.boolean(),
  /** perguntas que a oficina ainda pode fazer hoje (trava contra abuso, além da franquia) */
  remainingToday: z.number().int(),
  month: z.object({
    included: z.number().int(),
    usedFromPlan: z.number().int(),
    packBalance: z.number().int(),
    remaining: z.number().int(),
    level: z.enum(ASSISTANT_QUOTA_LEVELS),
    /** 'YYYY-MM-DD': o dia em que a franquia volta (1º do mês que vem, no fuso da oficina) */
    resetsOn: z.string(),
  }),
  /** o pacote comprado e ainda não pago, para a tela mostrar o Pix de novo */
  pendingPack: assistantPackSchema.nullable(),
  pack: z.object({ questions: z.number().int(), priceCents: z.number().int() }),
});
export type AssistantStatus = z.infer<typeof assistantStatusSchema>;
