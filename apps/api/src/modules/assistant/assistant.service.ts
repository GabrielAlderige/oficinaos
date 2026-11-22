import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaMessage,
  BetaMessageParam,
  BetaTool,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import {
  can,
  dayKey,
  ErrorCode,
  formatBRL,
  isEditable,
  periodRange,
  WORK_ORDER_STATUS_LABELS,
  type AssistantChatInput,
  type AssistantProposal,
  type AssistantReply,
  type AssistantStatus,
  type Permission,
} from '@oficinaos/shared';
import type { Env } from '../../config/env';
import type { AuthContext, ClientInfo, ServiceDeps } from '../../core/auth-context';
import type { AvisoDeCobranca } from '../../integrations/payments';
import { AppError } from '../../core/errors';
import { readTimezone } from '../../core/org-settings';
import { withTenant } from '../../db/tenant';
import type { AppointmentsService } from '../appointments/appointments.service';
import type { CustomersService } from '../customers/customers.service';
import * as orgRepo from '../organizations/organizations.repository';
import type { PartsService } from '../parts/parts.service';
import type { ServicesService } from '../services/services.service';
import { somarUso, totaisZerados, type AssistantQuotaService, type TotaisDaPergunta } from './assistant.quota';
import type { WorkOrdersService } from '../work-orders/work-orders.service';

/** Uma chamada ao modelo. Os testes trocam por um modelo falso, sem rede. */
export type AssistantModel = (params: MessageCreateParamsNonStreaming) => Promise<BetaMessage>;

/**
 * O modelo de verdade, ou `null` sem a chave (o assistente fica desligado).
 * A recusa por segurança cai no fallback padrão do servidor da Anthropic,
 * que refaz a mesma pergunta num modelo que aceite, dentro da mesma chamada.
 */
export function createAssistantModel(env: Env): AssistantModel | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  return (params) => client.beta.messages.create(params);
}

/** Voltas de ferramenta por pergunta: o bastante para "busca, depois detalha". */
const MAX_VOLTAS = 6;

const texto = (descricao: string) => ({ type: 'string' as const, description: descricao });

/**
 * As ferramentas. As de BUSCA rodam aqui, com as permissões de quem
 * perguntou; as de CADASTRO (`propor_*`) não gravam nada: viram um botão de
 * confirmar na tela, que chama a rota de sempre.
 */
const FERRAMENTAS: (BetaTool & { permission: Permission | null })[] = [
  {
    name: 'buscar_ordens_de_servico',
    description:
      'Busca ordens de serviço (OS) pelo número, pela placa ou pelo nome do cliente. Use "na_oficina" para os carros que ainda estão na oficina e "todas" para incluir as entregues e canceladas.',
    input_schema: {
      type: 'object',
      properties: {
        busca: texto('Número da OS, placa ou nome do cliente. Vazio lista as mais recentes.'),
        situacao: { type: 'string', enum: ['na_oficina', 'todas'] },
      },
      required: ['busca', 'situacao'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'work_orders:read',
  },
  {
    name: 'ver_ordem_de_servico',
    description:
      'Abre uma OS pelo número: situação, cliente, carro, relato, diagnóstico, itens (peças e serviços com preço) e total.',
    input_schema: {
      type: 'object',
      properties: { numero: { type: 'integer', description: 'Número da OS.' } },
      required: ['numero'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'work_orders:read',
  },
  {
    name: 'buscar_pecas',
    description:
      'Busca peças do catálogo pelo nome ou pelo código. Devolve o id (para as propostas), preço de venda e quantidade disponível. Com estoque "baixo", lista só as abaixo do mínimo, zeradas ou negativas.',
    input_schema: {
      type: 'object',
      properties: {
        busca: texto('Nome da peça, código interno ou código do fabricante. Vazio lista todas.'),
        estoque: { type: 'string', enum: ['todas', 'baixo'] },
      },
      required: ['busca', 'estoque'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'catalog:read',
  },
  {
    name: 'buscar_servicos',
    description: 'Busca serviços de mão de obra do catálogo pelo nome. Devolve o id (para as propostas), preço e tempo.',
    input_schema: {
      type: 'object',
      properties: { busca: texto('Nome do serviço. Vazio lista os primeiros.') },
      required: ['busca'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'catalog:read',
  },
  {
    name: 'buscar_clientes',
    description: 'Busca clientes pelo nome, telefone, documento ou placa de um carro dele.',
    input_schema: {
      type: 'object',
      properties: { busca: texto('Nome, telefone, CPF/CNPJ ou placa.') },
      required: ['busca'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'customers:read',
  },
  {
    name: 'ver_agenda',
    description: 'Lista os agendamentos de um dia.',
    input_schema: {
      type: 'object',
      properties: { data: texto('O dia, no formato AAAA-MM-DD.') },
      required: ['data'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'appointments:read',
  },
  {
    name: 'propor_cadastro_de_cliente',
    description:
      'Prepara o cadastro de um cliente novo. NÃO grava: mostra um botão para a pessoa confirmar. Busque antes com buscar_clientes para não duplicar.',
    input_schema: {
      type: 'object',
      properties: {
        nome: texto('Nome completo do cliente.'),
        whatsapp: texto('Celular com DDD, ou vazio.'),
        email: texto('E-mail, ou vazio.'),
      },
      required: ['nome', 'whatsapp', 'email'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'customers:write',
  },
  {
    name: 'propor_cadastro_de_servico',
    description:
      'Prepara o cadastro de um serviço de mão de obra no catálogo. NÃO grava: mostra um botão para a pessoa confirmar.',
    input_schema: {
      type: 'object',
      properties: {
        nome: texto('Nome do serviço, como o cliente entende (ex.: "Troca de óleo").'),
        preco_em_reais: { type: ['number', 'null'], description: 'Preço em reais, ou null se não foi dito.' },
        minutos: { type: ['integer', 'null'], description: 'Tempo estimado em minutos, ou null.' },
      },
      required: ['nome', 'preco_em_reais', 'minutos'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'catalog:write',
  },
  {
    name: 'propor_item_na_os',
    description:
      'Prepara um item (peça ou serviço) para entrar numa OS aberta, ex.: "põe vela no Onix". NÃO grava: mostra um botão para a pessoa confirmar. Ache a OS antes (buscar_ordens_de_servico pela placa ou pelo cliente) e a peça ou o serviço no catálogo (buscar_pecas / buscar_servicos). Se não estiver no catálogo, mande o id null e descreva o item: ele entra avulso.',
    input_schema: {
      type: 'object',
      properties: {
        numero_os: { type: 'integer', description: 'Número da OS.' },
        tipo: { type: 'string', enum: ['peca', 'servico'] },
        peca_id: { type: ['string', 'null'], description: 'id da peça vindo de buscar_pecas, ou null.' },
        servico_id: { type: ['string', 'null'], description: 'id do serviço vindo de buscar_servicos, ou null.' },
        descricao: texto('Descrição do item. Obrigatória quando o item é avulso (sem id).'),
        quantidade: { type: 'number', description: 'Quantidade (ex.: 4 velas). Serviço normalmente é 1.' },
        preco_em_reais: {
          type: ['number', 'null'],
          description: 'Preço unitário em reais SÓ se a pessoa disse um preço. null usa o preço do catálogo.',
        },
      },
      required: ['numero_os', 'tipo', 'peca_id', 'servico_id', 'descricao', 'quantidade', 'preco_em_reais'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'work_orders:write',
  },
  {
    name: 'propor_entrada_de_estoque',
    description:
      'Prepara a entrada de peças no estoque (chegou mercadoria), que atualiza o saldo e o custo médio. NÃO grava: mostra um botão para a pessoa confirmar. A peça precisa existir: ache com buscar_pecas; se não existir, use propor_cadastro_de_peca com a quantidade inicial.',
    input_schema: {
      type: 'object',
      properties: {
        peca_id: texto('id da peça vindo de buscar_pecas.'),
        quantidade: { type: 'number', description: 'Quantas unidades entraram.' },
        custo_unitario_em_reais: { type: ['number', 'null'], description: 'Quanto custou cada uma, ou null se não foi dito.' },
        observacao: texto('Ex.: nota do fornecedor, de quem comprou. Pode ser vazio.'),
      },
      required: ['peca_id', 'quantidade', 'custo_unitario_em_reais', 'observacao'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'inventory:adjust',
  },
  {
    name: 'propor_cadastro_de_peca',
    description:
      'Prepara o cadastro de uma peça nova no catálogo, com o estoque que já está na prateleira. NÃO grava: mostra um botão para a pessoa confirmar. Busque antes com buscar_pecas para não duplicar.',
    input_schema: {
      type: 'object',
      properties: {
        nome: texto('Nome da peça como a oficina procura (ex.: "Vela de ignição NGK BKR6E").'),
        marca: texto('Fabricante, ou vazio.'),
        codigo: texto('Código do fabricante, ou vazio.'),
        preco_venda_em_reais: { type: ['number', 'null'], description: 'Preço de venda em reais, ou null.' },
        quantidade_inicial: { type: 'number', description: 'Quantas tem na prateleira agora (0 se nenhuma).' },
        custo_unitario_em_reais: { type: ['number', 'null'], description: 'Custo de cada uma, ou null.' },
      },
      required: ['nome', 'marca', 'codigo', 'preco_venda_em_reais', 'quantidade_inicial', 'custo_unitario_em_reais'],
      additionalProperties: false,
    },
    strict: true,
    permission: 'catalog:write',
  },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** id que o modelo mandou: ou um uuid de verdade, ou nada. */
function idOuNulo(valor: unknown, oQue: string): string | null {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'string' && UUID.test(valor.trim())) return valor.trim().toLowerCase();
  throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'id inválido', `Use o id que veio da busca de ${oQue}, ou null.`);
}

/** reais → centavos; null quando não veio, ou veio negativo/absurdo. */
function centavos(valor: unknown): number | null {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 || valor > 1_000_000) return null;
  return Math.round(valor * 100);
}

/** quantidade positiva, com até 3 casas (litro de óleo, metro de mangueira) */
function quantidade(valor: unknown, padrao: number | null): number {
  if (typeof valor === 'number' && Number.isFinite(valor) && valor > 0 && valor <= 100_000) return Math.round(valor * 1000) / 1000;
  if (padrao !== null) return padrao;
  throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem quantidade', 'Falta a quantidade, maior que zero.');
}

const placaECarro = (v: { plate: string | null; make: string; model: string }) =>
  [v.plate, `${v.make} ${v.model}`.trim()].filter(Boolean).join(' · ');

interface Servicos {
  workOrders: WorkOrdersService;
  customers: CustomersService;
  parts: PartsService;
  appointments: AppointmentsService;
  catalogServices: ServicesService;
}

/**
 * Assistente com IA (E49). Ver `packages/shared/src/assistant.ts`.
 *
 * A conversa chega inteira (só texto) a cada pergunta: o servidor não guarda
 * histórico. Dentro de UMA pergunta, o laço chama o modelo, roda as buscas e
 * devolve os resultados até ele responder — anexando a resposta do modelo
 * inteira a cada volta, sem editar nada do que veio antes.
 */
export class AssistantService {
  /** perguntas de hoje por oficina; zera na virada do dia e quando a API reinicia */
  private readonly usoDoDia = new Map<string, { dia: string; usadas: number }>();

  constructor(
    private readonly deps: ServiceDeps,
    private readonly model: AssistantModel | null,
    private readonly servicos: Servicos,
    private readonly quota: AssistantQuotaService,
  ) {}

  async status(auth: AuthContext): Promise<AssistantStatus> {
    return {
      enabled: this.model !== null,
      remainingToday: Math.max(0, this.deps.env.ASSISTANT_DAILY_LIMIT - this.usadasHoje(auth)),
      ...(await this.quota.status(auth)),
    };
  }

  async chat(auth: AuthContext, input: AssistantChatInput): Promise<AssistantReply> {
    if (!this.model) {
      throw new AppError(503, ErrorCode.ASSISTANT_DISABLED, 'Assistente desligado', 'O assistente com IA não está configurado neste servidor.');
    }
    if (input.messages[0]?.role !== 'user' || input.messages.at(-1)?.role !== 'user') {
      throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Conversa inválida', 'A conversa começa e termina com a pergunta da pessoa.');
    }
    if (this.usadasHoje(auth) >= this.deps.env.ASSISTANT_DAILY_LIMIT) {
      throw new AppError(
        429,
        ErrorCode.RATE_LIMITED,
        'Limite do dia',
        `A oficina já fez ${this.deps.env.ASSISTANT_DAILY_LIMIT} perguntas hoje. O assistente volta amanhã.`,
      );
    }
    // a franquia do mês: segura a vaga antes de gastar (402 se acabou)
    const modelo = this.deps.env.ASSISTANT_MODEL;
    const reserva = await this.quota.reservar(auth, modelo);
    this.contar(auth);
    const totais = totaisZerados();
    try {
      const resposta = await this.conversar(auth, input, this.model, modelo, totais);
      await this.quota.concluir(auth, reserva, modelo, totais);
      return resposta;
    } catch (erro) {
      // falhou: a pergunta não conta, mas o que foi gasto fica registrado
      await this.quota.devolver(auth, reserva, modelo, totais).catch(() => undefined);
      throw erro;
    }
  }

  private async conversar(
    auth: AuthContext,
    input: AssistantChatInput,
    model: AssistantModel,
    modelo: string,
    totais: TotaisDaPergunta,
  ): Promise<AssistantReply> {
    const contexto = await withTenant(this.deps.db, auth, async (tx) => {
      const oficina = await orgRepo.findOrganization(tx, auth.organizationId);
      const tz = await readTimezone(tx, auth.organizationId);
      return { nome: oficina?.name ?? 'Oficina', hoje: dayKey(new Date(), tz), tz };
    });

    const ferramentas = FERRAMENTAS.filter((f) => f.permission === null || can(auth.role, f.permission)).map(
      ({ permission: _permission, ...tool }) => tool,
    );
    const messages: BetaMessageParam[] = input.messages.map((m) => ({ role: m.role, content: m.content }));
    const links: AssistantReply['links'] = [];
    const proposals: AssistantProposal[] = [];

    for (let volta = 0; volta < MAX_VOLTAS; volta += 1) {
      const resposta = await model({
        model: modelo,
        max_tokens: 16_000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: sistema(contexto.nome, contexto.hoje),
        tools: ferramentas,
        messages,
      });
      somarUso(totais, resposta);

      if (resposta.stop_reason === 'refusal') {
        return { reply: 'Não posso ajudar com isso por aqui.', links, proposals };
      }
      const usos = resposta.content.filter((bloco): bloco is BetaToolUseBlock => bloco.type === 'tool_use');
      if (resposta.stop_reason !== 'tool_use' || !usos.length) {
        const fala = resposta.content
          .flatMap((bloco) => (bloco.type === 'text' ? [bloco.text] : []))
          .join('\n')
          .trim();
        return { reply: fala || 'Não encontrei uma resposta. Tente perguntar de outro jeito.', links, proposals };
      }

      // a resposta inteira volta para a conversa, sem cortar nada (thinking incluído)
      messages.push({ role: 'assistant', content: resposta.content });
      const resultados: BetaToolResultBlockParam[] = [];
      for (const uso of usos) {
        try {
          const saida = await this.executar(auth, contexto.tz, uso, links, proposals);
          resultados.push({ type: 'tool_result', tool_use_id: uso.id, content: JSON.stringify(saida) });
        } catch (erro) {
          resultados.push({
            type: 'tool_result',
            tool_use_id: uso.id,
            is_error: true,
            content: erro instanceof AppError ? (erro.detail ?? erro.title) : 'A busca falhou.',
          });
        }
      }
      messages.push({ role: 'user', content: resultados });
    }
    return { reply: 'A pergunta precisou de buscas demais. Tente algo mais específico.', links, proposals };
  }

  private async executar(
    auth: AuthContext,
    tz: string,
    uso: BetaToolUseBlock,
    links: AssistantReply['links'],
    proposals: AssistantProposal[],
  ): Promise<unknown> {
    const ferramenta = FERRAMENTAS.find((f) => f.name === uso.name);
    // a lista enviada ao modelo já é filtrada; esta checagem é a que vale
    if (!ferramenta || (ferramenta.permission && !can(auth.role, ferramenta.permission))) {
      throw new AppError(403, ErrorCode.FORBIDDEN, 'Sem permissão', 'O papel desta pessoa não permite essa consulta.');
    }
    const entrada = uso.input as Record<string, unknown>;
    const busca = typeof entrada.busca === 'string' ? entrada.busca.trim().slice(0, 100) : '';

    switch (uso.name) {
      case 'buscar_ordens_de_servico': {
        const pagina = await this.servicos.workOrders.list(auth, {
          q: busca || undefined,
          status: entrada.situacao === 'todas' ? 'all' : 'active',
          page: 1,
          pageSize: 8,
        });
        for (const os of pagina.data.slice(0, 4)) links.push({ label: `OS ${os.number}`, href: `/ordens/${os.number}` });
        return pagina.data.map((os) => ({
          numero: os.number,
          situacao: WORK_ORDER_STATUS_LABELS[os.status],
          cliente: os.customerName,
          placa: os.vehiclePlate,
          carro: os.vehicleName,
          mecanico: os.mechanicName,
          total: formatBRL(os.totalCents),
          aberta_em: os.openedAt.slice(0, 10),
        }));
      }
      case 'ver_ordem_de_servico': {
        const os = await this.servicos.workOrders.getByNumber(auth, this.numeroDaOs(entrada.numero));
        links.push({ label: `OS ${os.number}`, href: `/ordens/${os.number}` });
        return {
          numero: os.number,
          situacao: WORK_ORDER_STATUS_LABELS[os.status],
          aceita_item_novo: isEditable(os.status),
          cliente: os.customer.name,
          carro: placaECarro(os.vehicle),
          km: os.odometerKm,
          relato_do_cliente: os.complaint,
          diagnostico: os.diagnosis,
          mecanico: os.mechanic?.name ?? null,
          previsao: os.promisedAt,
          itens: os.items.map((item) => ({
            tipo: item.type === 'PART' ? 'peça' : 'serviço',
            descricao: item.description,
            quantidade: item.quantity,
            preco_unitario: formatBRL(item.unitPriceCents),
            total: formatBRL(item.totalCents),
            aprovacao: item.approvalStatus,
          })),
          total: formatBRL(os.totals.totalCents),
        };
      }
      case 'buscar_pecas': {
        const pagina = await this.servicos.parts.list(auth, {
          q: busca || undefined,
          page: 1,
          pageSize: 8,
          stock: entrada.estoque === 'baixo' ? 'attention' : 'all',
        });
        for (const peca of pagina.data.slice(0, 4)) links.push({ label: peca.name, href: `/pecas/${peca.id}` });
        return pagina.data.map((peca) => ({
          id: peca.id,
          nome: peca.name,
          codigo: peca.sku ?? peca.manufacturerCode,
          marca: peca.manufacturer,
          preco_de_venda: peca.salePriceCents === null ? 'sem preço' : formatBRL(peca.salePriceCents),
          disponivel: peca.quantityAvailable,
          minimo: peca.minQuantity,
          unidade: peca.unit,
          local: peca.location,
        }));
      }
      case 'buscar_servicos': {
        const pagina = await this.servicos.catalogServices.list(auth, {
          q: busca || undefined,
          status: 'active',
          page: 1,
          pageSize: 8,
        });
        return pagina.data.map((servico) => ({
          id: servico.id,
          nome: servico.name,
          preco: servico.effectivePriceCents === null ? 'sem preço' : formatBRL(servico.effectivePriceCents),
          minutos: servico.estimatedMinutes,
        }));
      }
      case 'propor_item_na_os': {
        const os = await this.servicos.workOrders.getByNumber(auth, this.numeroDaOs(entrada.numero_os));
        if (!isEditable(os.status)) {
          throw new AppError(
            409,
            ErrorCode.WORK_ORDER_NOT_EDITABLE,
            'OS encerrada',
            `A OS ${os.number} está "${WORK_ORDER_STATUS_LABELS[os.status]}" e não aceita item novo.`,
          );
        }
        const tipo = entrada.tipo === 'servico' ? 'SERVICE' : 'PART';
        const partId = tipo === 'PART' ? idOuNulo(entrada.peca_id, 'peças') : null;
        const serviceId = tipo === 'SERVICE' ? idOuNulo(entrada.servico_id, 'serviços') : null;
        const qtd = quantidade(entrada.quantidade, 1);
        const precoDito = centavos(entrada.preco_em_reais);
        let descricao = String(entrada.descricao ?? '').trim().slice(0, 200);
        let precoDoCatalogo: number | null = null;
        let aviso: string | null = null;

        // o cartão mostra o que está no banco, não o que o modelo disse
        if (partId) {
          const peca = await this.servicos.parts.get(auth, partId);
          descricao = peca.name;
          precoDoCatalogo = peca.salePriceCents ?? peca.suggestedPriceCents;
          if (peca.trackStock && peca.quantityAvailable < qtd) {
            aviso = `Estoque disponível: ${peca.quantityAvailable} ${peca.unit}. O item entra mesmo assim, aguardando peça.`;
          }
        } else if (serviceId) {
          const servico = await this.servicos.catalogServices.get(auth, serviceId);
          descricao = servico.name;
          precoDoCatalogo = servico.effectivePriceCents;
        } else {
          if (descricao.length < 2) {
            throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem descrição', 'Descreva o item avulso.');
          }
          aviso = tipo === 'PART' ? 'Peça fora do catálogo: entra avulsa, sem baixa de estoque.' : 'Serviço fora do catálogo: entra avulso.';
        }

        const precoFinal = precoDito ?? precoDoCatalogo;
        // peça avulsa ou sem preço de venda: a rota da OS recusaria no clique, então pergunta agora
        if (precoFinal === null) {
          throw new AppError(
            422,
            ErrorCode.VALIDATION_FAILED,
            'Sem preço',
            `"${descricao}" não tem preço no catálogo. Pergunte à pessoa o preço unitário e proponha de novo com preco_em_reais.`,
          );
        }

        links.push({ label: `OS ${os.number}`, href: `/ordens/${os.number}` });
        proposals.push({
          kind: 'work_order_item',
          workOrderId: os.id,
          workOrderNumber: os.number,
          vehicleLabel: placaECarro(os.vehicle),
          type: tipo,
          partId,
          serviceId,
          description: descricao,
          quantity: qtd,
          // só manda preço quando a pessoa disse um, ou quando o item é avulso
          unitPriceCents: precoDito ?? (partId || serviceId ? null : precoFinal),
          displayPriceCents: precoFinal,
          warning: aviso,
        });
        return {
          ok: 'O item apareceu para a pessoa confirmar no botão. Ainda não foi gravado.',
          os: os.number,
          item: descricao,
          quantidade: qtd,
          preco_unitario: formatBRL(precoFinal),
          aviso,
        };
      }
      case 'propor_entrada_de_estoque': {
        const partId = idOuNulo(entrada.peca_id, 'peças');
        if (!partId) throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem peça', 'Ache a peça com buscar_pecas e mande o id.');
        const peca = await this.servicos.parts.get(auth, partId);
        const qtd = quantidade(entrada.quantidade, null);
        const custo = centavos(entrada.custo_unitario_em_reais);
        links.push({ label: peca.name, href: `/pecas/${peca.id}` });
        proposals.push({
          kind: 'stock_entry',
          partId: peca.id,
          partName: peca.name,
          unit: peca.unit,
          quantity: qtd,
          unitCostCents: custo,
          reason: String(entrada.observacao ?? '').trim().slice(0, 200),
          quantityOnHand: peca.quantityOnHand,
        });
        return {
          ok: 'A entrada apareceu para a pessoa confirmar no botão. Ainda não foi gravada.',
          peca: peca.name,
          saldo_hoje: peca.quantityOnHand,
          saldo_depois: peca.quantityOnHand + qtd,
        };
      }
      case 'propor_cadastro_de_peca': {
        const nome = String(entrada.nome ?? '').trim();
        if (nome.length < 2) throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem nome', 'Falta o nome da peça.');
        const inicial = typeof entrada.quantidade_inicial === 'number' && entrada.quantidade_inicial > 0 ? quantidade(entrada.quantidade_inicial, 0) : 0;
        proposals.push({
          kind: 'part',
          name: nome.slice(0, 120),
          manufacturer: String(entrada.marca ?? '').trim().slice(0, 60),
          manufacturerCode: String(entrada.codigo ?? '').trim().slice(0, 60),
          salePriceCents: centavos(entrada.preco_venda_em_reais),
          initialQuantity: inicial,
          initialUnitCostCents: inicial > 0 ? centavos(entrada.custo_unitario_em_reais) : null,
        });
        return { ok: 'O cadastro apareceu para a pessoa confirmar no botão. Ainda não foi gravado.' };
      }
      case 'buscar_clientes': {
        const pagina = await this.servicos.customers.list(auth, { q: busca || undefined, page: 1, pageSize: 8 });
        for (const cliente of pagina.data.slice(0, 4)) links.push({ label: cliente.name, href: `/clientes/${cliente.id}` });
        // telefone e documento vêm mascarados para quem não pode ver contato
        return pagina.data.map((cliente) => ({
          nome: cliente.name,
          whatsapp: cliente.whatsapp,
          telefone: cliente.phone,
          placas: cliente.plates,
        }));
      }
      case 'ver_agenda': {
        const dia = typeof entrada.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entrada.data) ? entrada.data : dayKey(new Date(), tz);
        const faixa = periodRange('custom', tz, { from: dia, to: dia });
        const agenda = await this.servicos.appointments.list(auth, {
          from: faixa.from.toISOString(),
          to: faixa.to.toISOString(),
        });
        links.push({ label: 'Abrir a agenda', href: '/agenda' });
        return agenda.data.map((ag) => ({
          inicio: ag.startsAt,
          fim: ag.endsAt,
          cliente: ag.customerName,
          carro: ag.vehicleLabel,
          servico: ag.title,
          mecanico: ag.mechanicName,
          situacao: ag.status,
        }));
      }
      case 'propor_cadastro_de_cliente': {
        const nome = String(entrada.nome ?? '').trim();
        if (nome.length < 2) throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem nome', 'Falta o nome do cliente.');
        proposals.push({
          kind: 'customer',
          name: nome.slice(0, 120),
          whatsapp: String(entrada.whatsapp ?? '').trim().slice(0, 30),
          email: String(entrada.email ?? '').trim().slice(0, 120),
        });
        return { ok: 'O cadastro apareceu para a pessoa confirmar no botão. Ainda não foi gravado.' };
      }
      case 'propor_cadastro_de_servico': {
        const nome = String(entrada.nome ?? '').trim();
        if (nome.length < 2) throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem nome', 'Falta o nome do serviço.');
        const reais = typeof entrada.preco_em_reais === 'number' && entrada.preco_em_reais >= 0 ? entrada.preco_em_reais : null;
        const minutos = typeof entrada.minutos === 'number' && entrada.minutos > 0 ? Math.round(entrada.minutos) : null;
        proposals.push({
          kind: 'service',
          name: nome.slice(0, 120),
          priceCents: reais === null ? null : Math.round(reais * 100),
          estimatedMinutes: minutos,
        });
        return { ok: 'O cadastro apareceu para a pessoa confirmar no botão. Ainda não foi gravado.' };
      }
      default:
        throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Ferramenta desconhecida', `Não existe a ferramenta ${uso.name}.`);
    }
  }

  /** Pacote extra pré-pago (ver `AssistantQuotaService.comprarPacote`). */
  comprarPacote(auth: AuthContext, client: ClientInfo) {
    return this.quota.comprarPacote(auth, client);
  }

  /** Aviso do gateway: devolve null quando a cobrança não é de pacote do assistente. */
  avisoDoGateway(aviso: AvisoDeCobranca) {
    return this.quota.avisoDoGateway(aviso);
  }

  private numeroDaOs(valor: unknown): number {
    if (typeof valor === 'number' && Number.isInteger(valor) && valor > 0) return valor;
    throw new AppError(422, ErrorCode.VALIDATION_FAILED, 'Sem número', 'Falta o número da OS. Ache com buscar_ordens_de_servico.');
  }

  private usadasHoje(auth: AuthContext): number {
    const uso = this.usoDoDia.get(auth.organizationId);
    return uso && uso.dia === new Date().toISOString().slice(0, 10) ? uso.usadas : 0;
  }

  private contar(auth: AuthContext) {
    const dia = new Date().toISOString().slice(0, 10);
    const uso = this.usoDoDia.get(auth.organizationId);
    this.usoDoDia.set(auth.organizationId, { dia, usadas: uso && uso.dia === dia ? uso.usadas + 1 : 1 });
  }
}

/**
 * O que o modelo precisa saber. A data vai no fim: o resto do texto é igual
 * para toda pergunta da oficina.
 */
function sistema(oficina: string, hoje: string): string {
  return [
    `Você é o assistente do OficinaOS, o sistema de gestão da oficina mecânica "${oficina}".`,
    'Quem conversa com você é alguém da equipe da oficina (dono, atendente, mecânico). Responda em português do Brasil, curto e direto, como um colega de balcão.',
    'Para qualquer dado da oficina (OS, peças, estoque, preços, clientes, agenda), use as ferramentas. Nunca invente número de OS, placa, preço, quantidade ou nome: se a busca não achou, diga que não achou.',
    'Você pode PREPARAR quatro coisas, sempre pelas ferramentas propor_*: cadastro de cliente, de serviço e de peça; item (peça ou serviço) numa OS aberta; e entrada de peças no estoque. Nada disso grava: aparece um cartão com botão para a pessoa confirmar. Diga isso na resposta, curto.',
    'Pedido como "vela no Onix" ou "põe troca de óleo na OS do João": 1) ache a OS aberta pela placa, modelo ou cliente (buscar_ordens_de_servico, situação na_oficina); se houver mais de uma, pergunte qual; se não houver nenhuma, diga que não achou OS aberta. 2) ache a peça (buscar_pecas) ou o serviço (buscar_servicos); se tiver mais de uma parecida, escolha a que bate com o carro ou pergunte. 3) proponha com propor_item_na_os. Quantidade não dita: use a usual (ex.: 4 velas num motor 4 cilindros, 1 serviço) e diga qual usou. Não está no catálogo: proponha avulso (id null) e, se não tiver preço, pergunte o preço.',
    'Pedido como "chegaram 10 filtros a 18 reais": ache a peça e use propor_entrada_de_estoque. Se a peça não existe, proponha o cadastro com a quantidade inicial em vez da entrada.',
    'Você não muda situação de OS, não tira item, não dá baixa, não muda preço de catálogo nem apaga nada. Se pedirem, explique onde fazer isso no sistema.',
    'Se uma ferramenta disser que o papel da pessoa não permite, diga isso com educação.',
    `Hoje é ${hoje}.`,
  ].join('\n');
}
