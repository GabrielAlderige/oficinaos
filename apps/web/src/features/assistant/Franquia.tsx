import { formatBRL, type AssistantStatus } from '@oficinaos/shared';
import { Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Alert, Badge } from '../../components/ui/display';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { useCan } from '../../lib/session';
import { useBuyAssistantPack } from './api';

const diaDaVolta = (resetsOn: string) => formatDate(`${resetsOn}T12:00:00`);

/**
 * Quanto do assistente a oficina ainda tem no mês. Barra da franquia, aviso a
 * partir de 80%, saldo do pacote, e a compra quando acaba. O mesmo quadro
 * aparece dentro do assistente e na tela do plano.
 */
export function Franquia({ status, compacto = false }: { status: AssistantStatus; compacto?: boolean }) {
  const { month } = status;
  const proporcao = Math.min(100, Math.round((month.usedFromPlan / month.included) * 100));

  return (
    <div className="space-y-2">
      <div>
        <p className="flex justify-between gap-2 text-xs">
          <span className="text-muted">Perguntas do plano este mês</span>
          <span className="tabular-nums">
            {month.usedFromPlan} de {month.included}
          </span>
        </p>
        <div
          className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted"
          role="progressbar"
          aria-label="Uso da franquia do mês"
          aria-valuemin={0}
          aria-valuemax={month.included}
          aria-valuenow={month.usedFromPlan}
        >
          <div
            className={cn(
              'h-full rounded-full',
              proporcao >= 100 ? 'bg-danger' : month.level === 'WARNING' ? 'bg-warning' : 'bg-accent',
            )}
            style={{ width: `${Math.max(2, proporcao)}%` }}
          />
        </div>
        <p className="mt-1 text-[11px] text-muted">
          {month.packBalance > 0 && `+ ${month.packBalance} do pacote extra (não vence). `}
          Volta a {month.included} em {diaDaVolta(month.resetsOn)}.
        </p>
      </div>

      {month.level === 'WARNING' && (
        <Alert variant="warning">
          Restam <strong>{month.remaining}</strong> perguntas no mês. Se precisar de mais, dá para comprar{' '}
          {status.pack.questions} por {formatBRL(status.pack.priceCents)}.
        </Alert>
      )}

      {(month.level === 'EXHAUSTED' || status.pendingPack || (!compacto && month.level === 'WARNING')) && (
        <ComprarPacote status={status} />
      )}
    </div>
  );
}

function ComprarPacote({ status }: { status: AssistantStatus }) {
  const podeComprar = useCan('billing:manage');
  const comprar = useBuyAssistantPack();
  const pendente = status.pendingPack;
  const acabou = status.month.level === 'EXHAUSTED';

  if (pendente) {
    return (
      <div className="space-y-2 rounded-lg border border-border p-3">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          Pacote de {pendente.questions} perguntas · {formatBRL(pendente.priceCents)}
          <Badge tone="warning">aguardando pagamento</Badge>
          {pendente.simulated && <Badge tone="neutral">simulação</Badge>}
        </p>
        {pendente.simulated && (
          <p className="text-xs text-muted">
            O gateway está no simulador: nada foi cobrado, e este código não é um Pix válido.
          </p>
        )}
        {pendente.pixPayload && (
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-surface-muted px-2 py-1 text-xs">{pendente.pixPayload}</code>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard
                  .writeText(pendente.pixPayload!)
                  .then(() => toast.success('Pix copia e cola copiado.'))
                  .catch(() => toast.error('Não deu para copiar. Selecione o código e copie.'));
              }}
            >
              <Copy /> Copiar Pix
            </Button>
          </div>
        )}
        {pendente.paymentUrl && (
          <a
            href={pendente.paymentUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            Abrir a página de pagamento (Pix, boleto ou cartão) <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        )}
        <p className="text-xs text-muted">Assim que o pagamento cair, as perguntas são liberadas sozinhas. Pode fechar esta tela.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-sm">
        {acabou ? (
          <>
            <strong>Acabaram as perguntas do mês.</strong> Para continuar agora, compre um pacote extra. Sem pacote, nada é
            cobrado: o assistente volta em {diaDaVolta(status.month.resetsOn)}.
          </>
        ) : (
          <>Pacote extra para quando a franquia acabar. As perguntas do pacote não vencem.</>
        )}
      </p>
      {podeComprar ? (
        <Button
          size="sm"
          loading={comprar.isPending}
          onClick={() =>
            comprar.mutate(undefined, {
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        >
          Comprar {status.pack.questions} perguntas por {formatBRL(status.pack.priceCents)}
        </Button>
      ) : (
        <p className="text-xs text-muted">Quem cuida do plano da oficina (o dono ou o gerente) pode comprar o pacote.</p>
      )}
    </div>
  );
}
