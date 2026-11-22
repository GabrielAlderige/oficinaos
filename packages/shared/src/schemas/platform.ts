import { z } from 'zod';
import { PLAN_CODES, SUBSCRIPTION_STATUSES } from '../enums/billing';

/**
 * A área da PLATAFORMA sobre as oficinas (E41).
 *
 * Existe por um motivo operacional concreto: não havia nenhuma forma de
 * estender o teste de uma oficina sem abrir o Postgres de produção e escrever
 * SQL na mão. Piloto com preço de fundador precisa de 60 ou 90 dias, não de
 * 14 — e isso não pode custar uma conexão no banco vivo, sem registro de quem
 * fez nem por quê.
 */
export const platformOrganizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  document: z.string().nullable(),
  email: z.string().nullable(),
  whatsapp: z.string().nullable(),
  createdAt: z.string(),
  /** quantas pessoas ativas: o sinal mais direto de que a oficina entrou de verdade */
  activeUsers: z.number().int(),
  plan: z.enum(PLAN_CODES),
  planName: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  trialEndsAt: z.string().nullable(),
  /** null = o teste ainda espera a implantação ou o 1º orçamento (D92) */
  trialStartedAt: z.string().nullable(),
  /** quando a equipe marcou a implantação como feita */
  setupDoneAt: z.string().nullable(),
  founder: z.boolean(),
  founderPriceUntil: z.string().nullable(),
  /** a última OS aberta: oficina parada é a que vai desistir */
  lastWorkOrderAt: z.string().nullable(),
  workOrders: z.number().int(),
  /** dias sem abrir OS (desde a última, ou desde o cadastro se nunca abriu) */
  diasParada: z.number().int(),
  subscribed: z.boolean(),
  /** calculado, igual à tela da oficina: em teste, em carência ou bloqueada */
  emTeste: z.boolean(),
  emCarencia: z.boolean(),
  bloqueada: z.boolean(),
  diasRestantes: z.number().int(),
});
export type PlatformOrganization = z.infer<typeof platformOrganizationSchema>;

export const platformOverviewSchema = z.object({
  organizations: z.array(platformOrganizationSchema),
  total: z.number().int(),
  emTeste: z.number().int(),
  assinantes: z.number().int(),
  bloqueadas: z.number().int(),
  fundadoras: z.number().int(),
  vagasDeFundadora: z.number().int(),
  /** em teste e sem abrir OS há 5 dias ou mais: é para quem ligar hoje */
  paradas: z.number().int(),
});
export type PlatformOverview = z.infer<typeof platformOverviewSchema>;

/**
 * Estender o teste. O motivo é OBRIGATÓRIO: daqui a seis meses, olhando a
 * trilha de auditoria, "estendeu 60 dias" sem motivo não explica nada — e é
 * exatamente o registro que evita o favor virar regra sem ninguém perceber.
 */
export const extendTrialSchema = z.object({
  days: z
    .number()
    .int()
    .min(1, 'Pelo menos 1 dia')
    .max(180, 'No máximo 180 dias: acima disso é plano de cortesia, não teste'),
  reason: z.string().trim().min(3, 'Diga o motivo').max(200),
});
export type ExtendTrialInput = z.infer<typeof extendTrialSchema>;

/**
 * A implantação da oferta Oficina Pronta (D92). Marcar como feita COMEÇA o
 * teste de 30 dias na hora, se ele ainda não tiver começado.
 */
export const markSetupDoneSchema = z.object({
  note: z.string().trim().max(200).optional(),
});
export type MarkSetupDoneInput = z.infer<typeof markSetupDoneSchema>;

/**
 * Tornar fundadora (D92). O motivo é obrigatório pela mesma razão de estender
 * o teste: são só 10 vagas, e cada uma tem de ter uma história na trilha.
 */
export const makeFounderSchema = z.object({
  reason: z.string().trim().min(3, 'Diga o motivo').max(200),
});
export type MakeFounderInput = z.infer<typeof makeFounderSchema>;

// ======================= custo do assistente com IA (D94) =======================

/** 'YYYY-MM'; sem ele, o mês corrente (fuso de Brasília) */
export const assistantCostsQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês no formato AAAA-MM')
    .optional(),
});
export type AssistantCostsQuery = z.infer<typeof assistantCostsQuerySchema>;

const assistantCostFields = {
  /** perguntas que contaram, da franquia e do pacote */
  questionsPlan: z.number().int(),
  questionsPack: z.number().int(),
  /** perguntas que falharam: não contam na franquia, mas podem ter gasto token */
  failed: z.number().int(),
  /** chamadas ao modelo (uma pergunta pode precisar de várias buscas) */
  calls: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cacheReadTokens: z.number().int(),
  cacheWriteTokens: z.number().int(),
  /** custo real em milionésimos de dólar */
  costMicroUsd: z.number().int(),
  /** o mesmo custo em centavos de real, pela taxa `usdBrl` */
  costBrlCents: z.number().int(),
  /** perguntas de um modelo sem preço na tabela: o custo delas NÃO está somado */
  uncosted: z.number().int(),
  packsPaid: z.number().int(),
  packRevenueCents: z.number().int(),
};

export const assistantCostRowSchema = z.object({
  organizationId: z.uuid(),
  name: z.string(),
  plan: z.string().nullable(),
  ...assistantCostFields,
});
export type AssistantCostRow = z.infer<typeof assistantCostRowSchema>;

export const assistantCostsSchema = z.object({
  month: z.string(),
  usdBrl: z.number(),
  /** perguntas incluídas por mês no plano, para a tela mostrar quanto cada oficina usou */
  included: z.number().int(),
  totals: z.object(assistantCostFields),
  models: z.array(z.object({ model: z.string(), questions: z.number().int(), costMicroUsd: z.number().int() })),
  rows: z.array(assistantCostRowSchema),
});
export type AssistantCosts = z.infer<typeof assistantCostsSchema>;
