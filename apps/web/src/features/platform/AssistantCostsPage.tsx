import { dayKey, formatBRL, type AssistantCostRow, type AssistantCosts } from '@oficinaos/shared';
import { useState } from 'react';
import { Alert, Badge, Card, CardHeader, PageHeader, Skeleton } from '../../components/ui/display';
import { Input } from '../../components/ui/input';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { useAssistantCosts } from './api';

const mesAtual = () => dayKey(new Date(), 'America/Sao_Paulo').slice(0, 7);

/** milionésimos de dólar → "US$ 0,0121" (centavo de dólar esconde o custo de uma pergunta) */
function dolar(micro: number): string {
  const valor = micro / 1_000_000;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: valor < 1 ? 4 : 2,
  }).format(valor);
}

const tokens = (n: number) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const inteiro = (n: number) => new Intl.NumberFormat('pt-BR').format(n);

/**
 * Quanto o assistente com IA custa, oficina por oficina (D94). É a tela que
 * diz se a franquia de 600 perguntas e o preço do pacote fecham a conta: o
 * custo vem do que a Anthropic cobrou de cada pergunta (tokens × tabela), e
 * não de estimativa.
 */
export function AssistantCostsPage() {
  const [mes, setMes] = useState(mesAtual);
  const custos = useAssistantCosts(mes);

  return (
    <>
      <PageHeader
        title="Custo do assistente"
        description="O custo real do assistente com IA por oficina, pergunta a pergunta, e o que entrou de pacote extra."
        actions={
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted">Mês</span>
            <Input
              type="month"
              value={mes}
              max={mesAtual()}
              onChange={(event) => event.target.value && setMes(event.target.value)}
              className="w-48"
            />
          </label>
        }
      />

      {custos.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : custos.isError ? (
        <Alert variant="danger">{errorMessage(custos.error)}</Alert>
      ) : (
        <Conteudo dados={custos.data} />
      )}
    </>
  );
}

function Conteudo({ dados }: { dados: AssistantCosts }) {
  const { totals } = dados;
  const perguntas = totals.questionsPlan + totals.questionsPack;
  const porPergunta = perguntas ? Math.round(totals.costBrlCents / perguntas) : null;
  const saldo = totals.packRevenueCents - totals.costBrlCents;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Resumo titulo="Perguntas" valor={inteiro(perguntas)} detalhe={`${inteiro(totals.questionsPack)} de pacote`} />
        <Resumo titulo="Custo no mês" valor={formatBRL(totals.costBrlCents)} detalhe={dolar(totals.costMicroUsd)} />
        <Resumo
          titulo="Custo por pergunta"
          valor={porPergunta === null ? '—' : formatBRL(porPergunta)}
          detalhe={perguntas ? dolar(Math.round(totals.costMicroUsd / perguntas)) : 'sem perguntas'}
        />
        <Resumo titulo="Pacotes pagos" valor={formatBRL(totals.packRevenueCents)} detalhe={totals.packsPaid === 1 ? '1 pacote' : `${totals.packsPaid} pacotes`} />
        <Resumo
          titulo="Pacotes − custo"
          valor={formatBRL(saldo)}
          detalhe="o resto do custo sai da mensalidade"
          tom={saldo < 0 ? 'atencao' : undefined}
        />
      </div>

      <p className="text-xs text-muted">
        Real a {new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2 }).format(dados.usdBrl)} por dólar (variável
        USD_BRL do servidor; é referência, não o câmbio do dia). O mês da franquia segue o fuso de cada oficina; o pacote
        entra no mês em que foi pago.
      </p>

      {totals.uncosted > 0 && (
        <Alert variant="warning">
          {totals.uncosted} pergunta(s) usaram um modelo sem preço na tabela da API, e o custo delas não está somado aqui.
          Atualize a tabela em <code>assistant.quota.ts</code>.
        </Alert>
      )}

      <Card>
        <CardHeader title="Por oficina" description="Quem gastou mais primeiro. Só aparece quem usou o assistente ou comprou pacote no mês." />
        {dados.rows.length === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">Nenhuma oficina usou o assistente neste mês.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-5 py-2 font-medium">Oficina</th>
                  <th className="px-3 py-2 font-medium">Franquia usada</th>
                  <th className="px-3 py-2 text-right font-medium">Pacote</th>
                  <th className="px-3 py-2 text-right font-medium">Falhas</th>
                  <th className="px-3 py-2 text-right font-medium">Tokens (entrada / saída)</th>
                  <th className="px-3 py-2 text-right font-medium">Custo</th>
                  <th className="px-3 py-2 text-right font-medium">Por pergunta</th>
                  <th className="px-5 py-2 text-right font-medium">Pacotes pagos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dados.rows.map((linha) => (
                  <Linha key={linha.organizationId} linha={linha} incluidas={dados.included} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {dados.models.length > 0 && (
        <Card>
          <CardHeader title="Por modelo" description="Útil quando o modelo do assistente for trocado no meio do mês." />
          <ul className="divide-y divide-border text-sm">
            {dados.models.map((m) => (
              <li key={m.model} className="flex flex-wrap justify-between gap-2 px-5 py-2.5">
                <code className="text-xs">{m.model}</code>
                <span className="tabular-nums text-muted">
                  {inteiro(m.questions)} perguntas · {dolar(m.costMicroUsd)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Linha({ linha, incluidas }: { linha: AssistantCostRow; incluidas: number }) {
  const perguntas = linha.questionsPlan + linha.questionsPack;
  const proporcao = Math.min(100, Math.round((linha.questionsPlan / incluidas) * 100));
  return (
    <tr>
      <td className="px-5 py-2.5">
        <span className="font-medium">{linha.name}</span>
        {linha.plan && (
          <Badge tone="neutral" className="ml-2">
            {linha.plan}
          </Badge>
        )}
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2">
          <div
            className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-muted"
            role="progressbar"
            aria-label={`Franquia usada por ${linha.name}`}
            aria-valuemin={0}
            aria-valuemax={incluidas}
            aria-valuenow={linha.questionsPlan}
          >
            <div
              className={cn('h-full rounded-full', proporcao >= 100 ? 'bg-danger' : proporcao >= 80 ? 'bg-warning' : 'bg-accent')}
              style={{ width: `${Math.max(2, proporcao)}%` }}
            />
          </div>
          <span className="tabular-nums text-xs">
            {inteiro(linha.questionsPlan)}/{inteiro(incluidas)}
          </span>
        </div>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">{inteiro(linha.questionsPack)}</td>
      <td className={cn('px-3 py-2.5 text-right tabular-nums', linha.failed > 0 && 'text-warning')}>{inteiro(linha.failed)}</td>
      <td className="px-3 py-2.5 text-right tabular-nums text-muted">
        {tokens(linha.inputTokens + linha.cacheReadTokens + linha.cacheWriteTokens)} / {tokens(linha.outputTokens)}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {formatBRL(linha.costBrlCents)}
        <span className="block text-[11px] text-muted">{dolar(linha.costMicroUsd)}</span>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {perguntas ? formatBRL(Math.round(linha.costBrlCents / perguntas)) : '—'}
      </td>
      <td className="px-5 py-2.5 text-right whitespace-nowrap tabular-nums">
        {linha.packsPaid ? `${linha.packsPaid} · ${formatBRL(linha.packRevenueCents)}` : '—'}
      </td>
    </tr>
  );
}

function Resumo({ titulo, valor, detalhe, tom }: { titulo: string; valor: string; detalhe?: string; tom?: 'atencao' }) {
  return (
    <Card className="p-4">
      <p className="text-xs tracking-wide text-muted uppercase">{titulo}</p>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums', tom === 'atencao' && 'text-warning')}>{valor}</p>
      {detalhe && <p className="mt-0.5 text-xs text-muted">{detalhe}</p>}
    </Card>
  );
}
