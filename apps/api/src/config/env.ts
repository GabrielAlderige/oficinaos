import { z } from 'zod';

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'precisa ser uma URL postgres://usuario:senha@host:porta/banco');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().positive().default(3333),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Origens do painel autorizadas no CORS, separadas por vírgula. */
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  /** Endereço público do painel: base dos links de e-mail (redefinir senha, convite). */
  APP_URL: z.url().default('http://localhost:5173'),
  /**
   * De quais endereços o `X-Forwarded-For` é confiável (E41). Vazio = de
   * nenhum, e a API lê o IP do socket (o certo em desenvolvimento).
   *
   * Em produção a API roda atrás do Caddy: sem isto o Fastify ignora o
   * cabeçalho e **todas as oficinas chegam com o mesmo IP**, o do contêiner do
   * proxy. Três coisas quebram em silêncio — o limite de 300 req/min por IP
   * vira um balde compartilhado por TODOS os clientes, a tela de Sessões
   * ativas mostra sempre o mesmo endereço, e a prova de aprovação do orçamento
   * grava um IP interno que não prova nada.
   *
   * O valor de produção é `uniquelocal`: confia no cabeçalho quando ele vem de
   * um endereço de rede privada (o Caddy, na rede do compose) e **recusa**
   * quando vem de um cliente público — senão qualquer um forjaria o próprio IP
   * e passaria por cima do limite. Aceita também `loopback`, um CIDR
   * (`172.16.0.0/12`) ou uma lista separada por vírgula.
   *
   * Não use número de saltos aqui: no Fastify o número não significa "quantos
   * proxies existem", e com `1` o cabeçalho continua sendo ignorado — foi
   * medido.
   */
  TRUST_PROXY: z
    .string()
    .default('')
    .transform((valor) => valor.trim()),
  /** Conexão da aplicação: role oficinaos_app, sujeita ao RLS. */
  DATABASE_URL: postgresUrl,
  /** Assina o access token (HS256). Nunca vai para o front. */
  JWT_SECRET: z.string().min(32, 'precisa ter pelo menos 32 caracteres'),
  /** console = imprime o e-mail no terminal (dev); memory = guarda em memória (testes). */
  EMAIL_DRIVER: z.enum(['console', 'memory', 'smtp']).default('console'),
  /**
   * Onde ficam as fotos do check-in e os anexos da OS (ARCHITECTURE §11).
   * disk   = pasta local, servida pela própria API com URL assinada (dev)
   * memory = em memória (testes)
   * s3     = balde S3 compatível (Cloudflare R2 em produção): o disco do
   *          servidor não segura os GB que os planos prometem. O navegador
   *          continua falando só com a API, pela mesma URL assinada.
   */
  STORAGE_DRIVER: z.enum(['disk', 'memory', 's3']).default('disk'),
  /** Pasta do driver disk, relativa à raiz do repositório. Fica fora do git. */
  STORAGE_DIR: z.string().default('storage'),
  /**
   * Driver s3: no R2 é https://<conta>.r2.cloudflarestorage.com. Texto e não
   * URL: o compose manda vazio quando o driver é outro.
   */
  S3_ENDPOINT: z.string().optional(),
  /** O R2 aceita qualquer região e recomenda `auto`. */
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  /** Chaves do balde. NUNCA vão para o front nem para o log. */
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /**
   * Emissor de nota fiscal (E18). `simulador` NÃO emite nota: devolve uma
   * resposta marcada como simulação, para a oficina conferir o fluxo antes de
   * contratar o emissor. Driver real entra aqui quando houver credencial.
   */
  FISCAL_DRIVER: z.enum(['simulador']).default('simulador'),
  /**
   * Cobrança online (E19). `simulador` NÃO cria cobrança em lugar nenhum: o
   * padrão é ele, para ninguém cobrar cliente por acidente sem configurar.
   */
  PAYMENT_GATEWAY: z.enum(['simulador', 'asaas']).default('simulador'),
  /**
   * Cobrança online da OFICINA para o cliente dela (E19), separada da
   * assinatura do SaaS (`PAYMENT_GATEWAY`). Com uma conta só no Asaas, a do
   * dono do OficinaOS, o dinheiro do cliente da oficina cairia na conta dele:
   * por isso, sem valor explícito, produção nasce `desligado` (o cartão some da
   * OS) e o resto usa o simulador. `asaas` só faz sentido quando cada oficina
   * tiver a própria conta.
   */
  CHARGES_GATEWAY: z.enum(['desligado', 'simulador', 'asaas']).optional(),
  /** Chave da API do Asaas. NUNCA vai para o front nem para o log. */
  ASAAS_API_KEY: z.string().optional(),
  /** Sandbox por padrão: produção é escolha explícita de quem faz o deploy. */
  ASAAS_BASE_URL: z.url().default('https://api-sandbox.asaas.com/v3'),
  /** Token que o Asaas repete em todo aviso; sem ele, o aviso é recusado. */
  ASAAS_WEBHOOK_TOKEN: z.string().optional(),
  /**
   * Trabalhador de fundo (E21): as automações diárias. Desligado nos testes,
   * que rodam cada automação na mão para ver o efeito na hora.
   */
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((valor) => valor === 'true'),
  /** SMTP de verdade (E21). Sem URL, o driver de e-mail continua sendo o console. */
  SMTP_URL: z.string().optional(),
  /** Remetente dos e-mails: precisa ser um endereço do domínio verificado. */
  EMAIL_FROM: z.string().default('OficinaOS <nao-responda@oficinaos.local>'),
  /** quem responde um e-mail do sistema fala com este endereço (vazio: responde para o remetente) */
  EMAIL_REPLY_TO: z.string().optional(),
  /**
   * Quem recebe o aviso de interessado novo da landing (E42), separado por
   * vírgula. Vazio: ninguém é avisado e o contato espera na tela da plataforma.
   */
  AVISO_INTERESSADOS: z.string().optional(),
  /**
   * Cifra as credenciais de terceiro guardadas no banco (hoje, o token do
   * WhatsApp de cada oficina — E22). 32 bytes em base64:
   * `openssl rand -base64 32`. Trocar esta chave torna ilegível o que já foi
   * guardado, e cada oficina precisa conectar de novo.
   */
  SECRETS_KEY: z.string().optional(),
  /**
   * Maquininha Stone (E50): o identificador de parceiro da plataforma no
   * programa Connect Stone (vai no cabeçalho ServiceRefererName de toda
   * chamada). Vazio: a maquininha fica só no simulador, mesmo com chave.
   */
  STONE_SERVICE_REFERER_NAME: z.string().optional(),
  STONE_BASE_URL: z.url().default('https://api.pagar.me'),
  /** pausa entre as consultas da NFS-e logo depois de emitir (os testes usam 0) */
  NFSE_ESPERA_MS: z.coerce.number().int().min(0).default(1500),
  /**
   * A API do WhatsApp Business (E22). Aponta para a Meta em produção; nos
   * testes, para um endereço falso — teste nenhum fala com a Meta de verdade.
   */
  WHATSAPP_BASE_URL: z.url().default('https://graph.facebook.com/v21.0'),
  /** Teto por arquivo. O painel comprime a foto no aparelho antes de enviar (~300 KB). */
  /**
   * Liga o provider FALSO de pesquisa de peças (E14). Desligado por padrão, de
   * propósito: preço inventado ao lado de preço real confunde, mesmo com selo.
   * Serve para desenvolver a tela sem lista de preço importada.
   */
  PARTS_SEARCH_MOCK: z
    .enum(['true', 'false'])
    .default('false')
    .transform((valor) => valor === 'true'),
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(10 * 1024 * 1024),
  /**
   * Vídeo na OS (E45): o arquivo ORIGINAL do aparelho, antes da conversão. Um
   * minuto de iPhone em 4K passa de 300 MB; ele vai para o disco em fluxo,
   * nunca para a memória, e é apagado assim que vira o MP4 de ~10 MB.
   */
  VIDEO_UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(500 * 1024 * 1024),
  /** o ffmpeg que converte o vídeo; no Docker vem do apt, aqui pode ser um caminho */
  FFMPEG_PATH: z.string().default('ffmpeg'),
  /**
   * Assistente com IA (E49). Sem a chave da Anthropic ele fica DESLIGADO: o
   * painel esconde o botão e a rota responde que não está disponível. A chave
   * só existe no servidor; o navegador fala com a nossa API.
   */
  ANTHROPIC_API_KEY: z.string().optional(),
  ASSISTANT_MODEL: z.string().default('claude-opus-5-5'),
  /** perguntas por oficina por dia: cada pergunta custa uma chamada ao modelo */
  ASSISTANT_DAILY_LIMIT: z.coerce.number().int().positive().default(200),
  /**
   * Dólar em reais, só para a tela de custo do assistente (a Anthropic cobra em
   * dólar). É uma conta de referência, não câmbio do dia: a tela mostra o valor usado.
   */
  USD_BRL: z.coerce.number().positive().default(5.5),
});

export type Env = z.infer<typeof envSchema>;

/** Valida o ambiente no boot. Faltou variável, a API não sobe (e diz qual). */
export function readEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Variáveis de ambiente inválidas:\n${issues}`);
  }
  return parsed.data;
}
