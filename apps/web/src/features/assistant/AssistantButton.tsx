import { formatBRL, type AssistantProposal, type AssistantReply, type AssistantStatus, type Permission } from '@oficinaos/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Check, SendHorizontal, Sparkles, X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/input';
import { api } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { useCan, useFeature } from '../../lib/session';
import { useAssistantChat, useAssistantStatus } from './api';
import { Franquia } from './Franquia';

interface Fala {
  role: 'user' | 'assistant';
  content: string;
  links?: AssistantReply['links'];
  proposals?: AssistantProposal[];
}

const SUGESTOES = [
  'Quais carros estão aguardando peça?',
  'Põe 4 velas na OS do Onix',
  'Chegaram 10 filtros de óleo a R$ 18 cada',
  'Quais peças estão com estoque baixo?',
];

/**
 * O assistente com IA (E49): um botão no topo que abre a conversa ao lado,
 * sem sair da tela. Some quando o plano não tem o assistente ou quando o
 * servidor está sem a chave da IA.
 */
export function AssistantButton() {
  const temNoPlano = useFeature('assistant');
  const status = useAssistantStatus(temNoPlano);
  const [aberto, setAberto] = useState(false);

  if (!temNoPlano || !status.data?.enabled) return null;

  return (
    <D.Root open={aberto} onOpenChange={setAberto}>
      <D.Trigger asChild>
        <Button variant="ghost" size="sm" className="gap-1.5" aria-label="Abrir o assistente">
          <Sparkles className="text-accent" />
          <span className="hidden md:inline">Assistente</span>
        </Button>
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <D.Content className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-border bg-surface shadow-xl focus:outline-none">
          <Conversa onClose={() => setAberto(false)} status={status.data} />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Conversa({ onClose, status }: { onClose(): void; status: AssistantStatus }) {
  const acabou = status.month.level === 'EXHAUSTED';
  const chat = useAssistantChat();
  const [falas, setFalas] = useState<Fala[]>([]);
  const [texto, setTexto] = useState('');
  const fim = useRef<HTMLDivElement>(null);

  // chaves de propósito: no Chrome novo o scrollIntoView devolve uma Promise, e
  // o useEffect quebra se receber qualquer coisa que não seja função de limpeza
  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [falas, chat.isPending]);

  async function enviar(pergunta: string) {
    const limpa = pergunta.trim();
    if (!limpa || chat.isPending || acabou) return;
    const historico: Fala[] = [...falas, { role: 'user', content: limpa }];
    setFalas(historico);
    setTexto('');
    try {
      // a conversa vai só como texto, das últimas 20 falas
      const resposta = await chat.mutateAsync({
        messages: historico.slice(-20).map(({ role, content }) => ({ role, content })),
      });
      setFalas([...historico, { role: 'assistant', content: resposta.reply, links: resposta.links, proposals: resposta.proposals }]);
    } catch (err) {
      setFalas([...historico, { role: 'assistant', content: errorMessage(err) }]);
    }
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <D.Title className="flex items-center gap-1.5 font-semibold">
            <Sparkles className="size-4 text-accent" aria-hidden="true" />
            Assistente
          </D.Title>
          <D.Description className="text-xs text-muted">
            Pergunte ou peça: OS, peças, estoque, clientes e agenda. Ele consulta e prepara; quem grava é você, no botão.
          </D.Description>
        </div>
        <Button variant="ghost" size="icon" aria-label="Fechar o assistente" onClick={onClose}>
          <X />
        </Button>
      </div>

      <div className="border-b border-border px-4 py-2.5">
        <Franquia status={status} compacto />
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {!falas.length && (
          <div className="space-y-2">
            <p className="text-sm text-muted">Experimente:</p>
            {SUGESTOES.map((sugestao) => (
              <button
                key={sugestao}
                type="button"
                onClick={() => void enviar(sugestao)}
                disabled={acabou}
                className="block w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-surface-muted disabled:opacity-50"
              >
                {sugestao}
              </button>
            ))}
          </div>
        )}
        {falas.map((fala, indice) => (
          <div key={indice} className={cn('flex', fala.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[90%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap',
                fala.role === 'user' ? 'bg-accent text-accent-foreground' : 'bg-surface-muted',
              )}
            >
              {fala.content}
              {!!fala.links?.length && (
                <span className="mt-2 flex flex-wrap gap-1.5">
                  {fala.links.map((link) => (
                    <Link
                      key={`${link.href}-${link.label}`}
                      to={link.href}
                      onClick={onClose}
                      className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-medium hover:border-accent"
                    >
                      {link.label}
                    </Link>
                  ))}
                </span>
              )}
              {fala.proposals?.map((proposta, i) => <Proposta key={i} proposta={proposta} />)}
            </div>
          </div>
        ))}
        {chat.isPending && <p className="text-sm text-muted">Consultando o sistema…</p>}
        <div ref={fim} />
      </div>

      <form
        className="border-t border-border p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void enviar(texto);
        }}
      >
        <div className="flex items-end gap-2">
          <Textarea
            aria-label="Pergunta para o assistente"
            rows={2}
            maxLength={2000}
            value={texto}
            onChange={(event) => setTexto(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void enviar(texto);
              }
            }}
            disabled={acabou}
            placeholder={acabou ? 'Acabaram as perguntas do mês.' : 'Ex.: põe 4 velas no Onix'}
            className="min-h-0 flex-1 resize-none"
          />
          <Button type="submit" size="icon" aria-label="Enviar" disabled={!texto.trim() || acabou} loading={chat.isPending}>
            <SendHorizontal />
          </Button>
        </div>
        <p className="mt-1.5 text-[11px] text-muted">
          A IA pode errar: confira antes de passar um preço ao cliente.
        </p>
      </form>
    </>
  );
}

const reais = (cents: number | null) => (cents === null ? 'sem preço' : formatBRL(cents));
const qtd = (n: number) => String(n).replace('.', ',');

/** O que cada tipo de proposta mostra no cartão e qual permissão exige. */
function descrever(p: AssistantProposal): {
  titulo: string;
  nome: string;
  detalhe: string;
  aviso: string | null;
  permissao: Permission;
  botao: string;
  pronto: string;
} {
  switch (p.kind) {
    case 'customer':
      return {
        titulo: 'Cadastrar cliente',
        nome: p.name,
        detalhe: [p.whatsapp, p.email].filter(Boolean).join(' · ') || 'sem contato',
        aviso: null,
        permissao: 'customers:write',
        botao: 'Confirmar cadastro',
        pronto: 'Cadastrado.',
      };
    case 'service':
      return {
        titulo: 'Cadastrar serviço',
        nome: p.name,
        detalhe: [reais(p.priceCents), p.estimatedMinutes ? `${p.estimatedMinutes} min` : null].filter(Boolean).join(' · '),
        aviso: null,
        permissao: 'catalog:write',
        botao: 'Confirmar cadastro',
        pronto: 'Cadastrado.',
      };
    case 'part':
      return {
        titulo: 'Cadastrar peça',
        nome: p.name,
        detalhe: [
          [p.manufacturer, p.manufacturerCode].filter(Boolean).join(' '),
          `venda ${reais(p.salePriceCents)}`,
          p.initialQuantity > 0
            ? `${qtd(p.initialQuantity)} em estoque${p.initialUnitCostCents === null ? '' : ` a ${formatBRL(p.initialUnitCostCents)}`}`
            : null,
        ]
          .filter(Boolean)
          .join(' · '),
        aviso: null,
        permissao: 'catalog:write',
        botao: 'Confirmar cadastro',
        pronto: 'Cadastrado.',
      };
    case 'work_order_item':
      return {
        titulo: `Adicionar na OS ${p.workOrderNumber} · ${p.vehicleLabel}`,
        nome: `${qtd(p.quantity)} × ${p.description}`,
        detalhe: [
          p.type === 'PART' ? 'peça' : 'serviço',
          p.displayPriceCents === null ? null : `${formatBRL(p.displayPriceCents)} cada`,
          p.displayPriceCents === null ? null : `total ${formatBRL(Math.round(p.displayPriceCents * p.quantity))}`,
        ]
          .filter(Boolean)
          .join(' · '),
        aviso: p.warning,
        permissao: 'work_orders:write',
        botao: 'Adicionar na OS',
        pronto: 'Adicionado.',
      };
    case 'stock_entry':
      return {
        titulo: 'Entrada no estoque',
        nome: `${qtd(p.quantity)} ${p.unit} · ${p.partName}`,
        detalhe: [
          `saldo ${qtd(p.quantityOnHand)} → ${qtd(p.quantityOnHand + p.quantity)}`,
          p.unitCostCents === null ? 'sem custo' : `custo ${formatBRL(p.unitCostCents)} cada`,
          p.reason || null,
        ]
          .filter(Boolean)
          .join(' · '),
        aviso: p.unitCostCents === null ? 'Sem custo, o custo médio da peça não muda.' : null,
        permissao: 'inventory:adjust',
        botao: 'Dar entrada',
        pronto: 'Entrada registrada.',
      };
  }
}

/**
 * O que o assistente preparou: só grava no clique, pela MESMA rota da tela
 * normal — com a validação e a permissão de sempre.
 */
function Proposta({ proposta }: { proposta: AssistantProposal }) {
  const queryClient = useQueryClient();
  const info = descrever(proposta);
  const pode = useCan(info.permissao);
  const [feito, setFeito] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function gravar(): Promise<string> {
    switch (proposta.kind) {
      case 'customer': {
        const criado = await api<{ id: string }>('/customers', {
          method: 'POST',
          json: { name: proposta.name, whatsapp: proposta.whatsapp, email: proposta.email },
        });
        void queryClient.invalidateQueries({ queryKey: ['customers'] });
        return `/clientes/${criado.id}`;
      }
      case 'service':
        await api('/services', {
          method: 'POST',
          json: { name: proposta.name, priceCents: proposta.priceCents, estimatedMinutes: proposta.estimatedMinutes },
        });
        void queryClient.invalidateQueries({ queryKey: ['services'] });
        return '/servicos';
      case 'part': {
        const criada = await api<{ id: string }>('/parts', {
          method: 'POST',
          json: {
            name: proposta.name,
            manufacturer: proposta.manufacturer,
            manufacturerCode: proposta.manufacturerCode,
            salePriceCents: proposta.salePriceCents,
            initialQuantity: proposta.initialQuantity,
            initialUnitCostCents: proposta.initialUnitCostCents,
          },
        });
        void queryClient.invalidateQueries({ queryKey: ['parts'] });
        return `/pecas/${criada.id}`;
      }
      case 'work_order_item':
        await api(`/work-orders/${proposta.workOrderId}/items`, {
          method: 'POST',
          json: {
            type: proposta.type,
            partId: proposta.partId,
            serviceId: proposta.serviceId,
            description: proposta.partId || proposta.serviceId ? '' : proposta.description,
            quantity: proposta.quantity,
            unitPriceCents: proposta.unitPriceCents,
          },
        });
        void queryClient.invalidateQueries({ queryKey: ['work-orders'] });
        return `/ordens/${proposta.workOrderNumber}`;
      case 'stock_entry':
        await api('/inventory/movements', {
          method: 'POST',
          json: {
            type: 'ENTRY',
            partId: proposta.partId,
            quantity: proposta.quantity,
            unitCostCents: proposta.unitCostCents,
            reason: proposta.reason || 'Entrada pelo assistente',
          },
        });
        void queryClient.invalidateQueries({ queryKey: ['parts'] });
        return `/pecas/${proposta.partId}`;
    }
  }

  async function confirmar() {
    if (salvando || feito) return;
    setSalvando(true);
    try {
      setFeito(await gravar());
      toast.success(info.pronto);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <span className="mt-2 block rounded-lg border border-border bg-surface p-2.5 text-foreground">
      <span className="block text-xs text-muted">{info.titulo}</span>
      <span className="block font-medium">{info.nome}</span>
      {info.detalhe && <span className="block text-xs text-muted">{info.detalhe}</span>}
      {info.aviso && <span className="mt-1 block text-xs text-warning">{info.aviso}</span>}
      {feito ? (
        <Link to={feito} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-success">
          <Check className="size-3.5" aria-hidden="true" /> {info.pronto} Abrir
        </Link>
      ) : pode ? (
        <Button size="sm" className="mt-2" loading={salvando} onClick={() => void confirmar()}>
          {info.botao}
        </Button>
      ) : (
        <span className="mt-2 block text-xs text-muted">Seu papel não permite isso.</span>
      )}
    </span>
  );
}
