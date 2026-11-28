import { z } from 'zod';
import {
  optionalDocumentSchema,
  optionalEmailSchema,
  optionalPhoneSchema,
  optionalText,
} from './common';

export const BRAZIL_STATES = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

/** Fusos do Brasil (IANA), com o rótulo que a oficina reconhece. */
export const BRAZIL_TIMEZONES = {
  'America/Sao_Paulo': 'Brasília (SP, RJ, MG, ES, Sul, GO, DF, BA…)',
  'America/Fortaleza': 'Nordeste (CE, RN, PB, PE, PI, MA, AL, SE)',
  'America/Belem': 'Pará e Amapá',
  'America/Araguaina': 'Tocantins',
  'America/Manaus': 'Amazonas (maior parte), Roraima',
  'America/Cuiaba': 'Mato Grosso',
  'America/Campo_Grande': 'Mato Grosso do Sul',
  'America/Porto_Velho': 'Rondônia',
  'America/Rio_Branco': 'Acre (UTC−5)',
  'America/Noronha': 'Fernando de Noronha',
} as const;

export type BrazilTimezone = keyof typeof BRAZIL_TIMEZONES;
const timezoneKeys = Object.keys(BRAZIL_TIMEZONES) as [BrazilTimezone, ...BrazilTimezone[]];

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const WEEKDAY_LABELS: Record<(typeof WEEKDAYS)[number], string> = {
  mon: 'Segunda',
  tue: 'Terça',
  wed: 'Quarta',
  thu: 'Quinta',
  fri: 'Sexta',
  sat: 'Sábado',
  sun: 'Domingo',
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida');
const interval = z
  .tuple([time, time])
  .refine(([start, end]) => start < end, 'O fim precisa ser depois do início');

/** {"mon": [["08:00","12:00"],["13:00","18:00"]], ...}. Dia ausente = fechado. */
export const businessHoursSchema = z.partialRecord(z.enum(WEEKDAYS), z.array(interval).max(3));

/**
 * O horário que a oficina vê antes de configurar o dela: o comum no Brasil.
 * Antes vinha tudo "Fechado", o que parecia dado errado (relatório de testes).
 */
export const DEFAULT_BUSINESS_HOURS: z.infer<typeof businessHoursSchema> = {
  mon: [['08:00', '18:00']],
  tue: [['08:00', '18:00']],
  wed: [['08:00', '18:00']],
  thu: [['08:00', '18:00']],
  fri: [['08:00', '18:00']],
  sat: [['08:00', '12:00']],
};

export const addressSchema = z.object({
  zip: z.string().trim().refine((v) => v === '' || /^\d{5}-?\d{3}$/.test(v), 'CEP inválido'),
  street: optionalText(160),
  number: optionalText(20),
  complement: optionalText(80),
  district: optionalText(80),
  city: optionalText(80),
  state: z.string().refine((v) => v === '' || (BRAZIL_STATES as readonly string[]).includes(v), 'UF inválida'),
});

/** PNG, JPEG ou WebP em base64, até ~150 KB: o navegador reduz antes de mandar. */
export const logoDataUrlSchema = z
  .string()
  .max(200_000, 'Imagem grande demais: use uma de até 150 KB')
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Use uma imagem PNG, JPG ou WebP');

export const organizationFormSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da oficina').max(120),
  legalName: optionalText(160),
  document: optionalDocumentSchema,
  phone: optionalPhoneSchema,
  whatsapp: optionalPhoneSchema,
  email: optionalEmailSchema,
  address: addressSchema,
  timezone: z.enum(timezoneKeys),
  businessHours: businessHoursSchema,
  /** null tira o logo; a imagem chega reduzida pelo navegador */
  logoDataUrl: logoDataUrlSchema.nullable().optional(),
});

/** PATCH aceita qualquer subconjunto do formulário. */
export const updateOrganizationSchema = organizationFormSchema.partial();

export const addressOutSchema = z.object({
  zip: z.string(),
  street: z.string(),
  number: z.string(),
  complement: z.string(),
  district: z.string(),
  city: z.string(),
  state: z.string(),
});

export const organizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  legalName: z.string().nullable(),
  document: z.string().nullable(),
  phone: z.string().nullable(),
  whatsapp: z.string().nullable(),
  email: z.string().nullable(),
  address: addressOutSchema,
  timezone: z.string(),
  businessHours: businessHoursSchema,
  logoDataUrl: z.string().nullable(),
  createdAt: z.string(),
});

// ---- preços e estoque (organizations.settings) ----

/** Hora técnica, margem padrão sobre o custo das peças e se a baixa pode deixar estoque negativo. */
export const organizationSettingsSchema = z.object({
  /** valor da hora de mão de obra; null = ainda não configurado (serviço por hora fica sem preço) */
  laborRateCents: z.number().int().min(0).max(10_000_000).nullable(),
  defaultMarkupBps: z.number().int().min(0).max(100_000),
  /**
   * O link de avaliação do Perfil da Empresa no Google (E16). Vazio = a página
   * de avaliação não convida para o Google. O convite vai para TODOS os
   * clientes, não só para quem deu nota alta — é o que as políticas do Google
   * exigem, e é o honesto.
   */
  googleReviewUrl: z.string().trim().max(300).refine((v) => v === '' || /^https?:\/\//.test(v), 'Cole o link completo'),
  /**
   * Comissão padrão do mecânico sobre a mão de obra (basis points, E26).
   * Zero = a oficina não paga comissão, e a tela de comissões fica vazia em
   * vez de mostrar número inventado.
   */
  commissionBps: z.number().int().min(0).max(10_000),
  /** a baixa na finalização da OS pode deixar o estoque negativo (padrão: sim, com alerta) */
  allowNegativeStock: z.boolean(),
  /**
   * Chave Pix da oficina (E32). Com ela, a OS gera o QR e o copia-e-cola na
   * hora, sem gateway nenhum — o dinheiro cai direto na conta da oficina.
   * Vazio = a tela oferece cadastrar em vez de mostrar um QR que não paga.
   */
  pixKey: z.string().trim().max(120),
  /** cidade do recebedor, exigida pelo padrão do BR Code (máx. 15 no código) */
  pixCity: z.string().trim().max(60),
  /**
   * Exigir a assinatura de quem recebe o carro para entregar (E28). Desligado
   * por padrão: a maioria entrega com um aperto de mão, e travar a entrega de
   * quem não pediu isso é transformar melhoria em obstáculo. Ligado, a entrega
   * sem assinatura é recusada — é a oficina que decide se quer o comprovante.
   */
  requireDeliverySignature: z.boolean(),
  /**
   * Desconto máximo (basis points) para quem tem `work_orders:discount` mas não
   * `work_orders:discount_unlimited` — na prática, o atendente (§7).
   */
  discountLimitBps: z.number().int().min(0).max(10_000),
  /**
   * Taxa da maquininha, em basis points (relatório de testes, 27/11). O
   * cartão entrava inteiro no caixa e o lucro do mês saía maior do que é.
   * Com taxa, cada pagamento no cartão lança sozinho a despesa da taxa.
   * Zero = não lança nada.
   */
  debitFeeBps: z.number().int().min(0).max(2_000),
  creditFeeBps: z.number().int().min(0).max(2_000),
  creditInstallmentFeeBps: z.number().int().min(0).max(3_000),
});

export const DEFAULT_ORGANIZATION_SETTINGS: z.infer<typeof organizationSettingsSchema> = {
  laborRateCents: null,
  defaultMarkupBps: 3000,
  googleReviewUrl: '',
  commissionBps: 0,
  allowNegativeStock: true,
  pixKey: '',
  pixCity: '',
  requireDeliverySignature: false,
  discountLimitBps: 1000,
  debitFeeBps: 0,
  creditFeeBps: 0,
  creditInstallmentFeeBps: 0,
};

export const updateOrganizationSettingsSchema = organizationSettingsSchema.partial();

export type OrganizationSettings = z.infer<typeof organizationSettingsSchema>;
export type OrganizationForm = z.input<typeof organizationFormSchema>;
export type Organization = z.infer<typeof organizationSchema>;
export type BusinessHours = z.infer<typeof businessHoursSchema>;
