import { z } from 'zod';
import { PLAN_CODES, SUBSCRIPTION_STATUSES } from '../enums/billing';
import { ROLES } from '../enums/roles';
import { PERMISSIONS } from '../permissions';
import { emailSchema, personNameSchema, phoneSchema } from './common';
import { passwordSchema } from './password';

// ---- entrada ----

export const signupSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  password: passwordSchema,
  organizationName: z.string().trim().min(2, 'Informe o nome da oficina').max(120),
  whatsapp: phoneSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Informe a senha').max(128),
  /** oficina preferida, para quem participa de mais de uma */
  organizationId: z.uuid().optional(),
  /** código do app autenticador (6 dígitos) ou de recuperação, para quem ligou a verificação em duas etapas */
  totpCode: z.string().trim().max(20).optional(),
});

/** Troca de senha logado: pede a atual, como todo lugar sério. */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual').max(128),
  newPassword: passwordSchema,
});

export const totpStatusSchema = z.object({ enabled: z.boolean(), enabledAt: z.string().nullable(), recoveryLeft: z.number().int() });
export const totpSetupSchema = z.object({ secret: z.string(), otpauthUrl: z.string() });
export const totpCodeSchema = z.object({ code: z.string().trim().min(6).max(20) });
export const totpDisableSchema = z.object({ password: z.string().min(1, 'Informe a senha').max(128) });
export const totpRecoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });
export type TotpStatus = z.infer<typeof totpStatusSchema>;
export type TotpSetup = z.infer<typeof totpSetupSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});

/** Confirmação de e-mail (E29): o link do e-mail, aberto sem sessão. */
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });

export const switchOrganizationSchema = z.object({ organizationId: z.uuid() });

export const invitationTokenParamsSchema = z.object({ token: z.string().min(20).max(200) });

/**
 * Aceite de convite. Conta nova: nome + senha forte. Conta existente: a senha
 * atual (prova que é a mesma pessoa). A API decide qual caso se aplica.
 */
export const acceptInvitationSchema = z.object({
  token: z.string().min(20).max(200),
  name: personNameSchema.optional(),
  password: z.string().min(1, 'Informe a senha').max(128),
});

// ---- saída ----

export const authUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  /** quando o dono confirmou o e-mail (E29); null = o painel avisa */
  emailVerifiedAt: z.string().nullable().default(null),
  /** administrador da PLATAFORMA (E31): abre o catálogo de veículos */
  isPlatformAdmin: z.boolean().default(false),
});

export const organizationSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(ROLES),
});

export const meSchema = z.object({
  user: authUserSchema,
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    timezone: z.string(),
  }),
  role: z.enum(ROLES),
  permissions: z.array(z.enum(PERMISSIONS)),
  /** todas as oficinas ativas do usuário, para o seletor */
  organizations: z.array(organizationSummarySchema),
  subscription: z
    .object({
      plan: z.enum(PLAN_CODES),
      planName: z.string(),
      status: z.enum(SUBSCRIPTION_STATUSES),
      trialEndsAt: z.string().nullable(),
      /** null = o teste ainda não começou: espera a implantação ou o 1º orçamento (D92) */
      trialStartedAt: z.string().nullable(),
      /** oficina fundadora (D92): 3 meses grátis e o Nitro com preço travado */
      founder: z.boolean(),
      /** situação calculada (E20): é o que decide o aviso no painel */
      emTeste: z.boolean(),
      emCarencia: z.boolean(),
      bloqueada: z.boolean(),
      diasRestantes: z.number().int(),
    })
    .nullable(),
  sessionId: z.uuid(),
});

export const authResponseSchema = z.object({
  accessToken: z.string(),
  /** ISO 8601: quando o access token expira */
  expiresAt: z.string(),
  me: meSchema,
});

export const sessionSchema = z.object({
  id: z.uuid(),
  current: z.boolean(),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  organizationName: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string(),
});

export const invitationPreviewSchema = z.object({
  organizationName: z.string(),
  email: z.string(),
  role: z.enum(ROLES),
  /** já existe conta com esse e-mail: pede só a senha atual */
  existingAccount: z.boolean(),
  expiresAt: z.string(),
});

export type VerifyEmailInput = z.output<typeof verifyEmailSchema>;
export type SignupInput = z.input<typeof signupSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type Me = z.infer<typeof meSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type SessionInfo = z.infer<typeof sessionSchema>;
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;
