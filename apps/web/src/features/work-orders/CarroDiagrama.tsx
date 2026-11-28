import { DAMAGE_ZONE_LABELS, type DamageZone } from '@oficinaos/shared';
import { cn } from '../../lib/cn';

/**
 * O carro visto de cima, para marcar avaria tocando no lugar (relatório de
 * testes, 27/11). Escolher "Dianteira esquerda" numa lista de quatorze nomes
 * é lento e confunde lado do motorista com lado do passageiro; tocar no
 * desenho não. São botões de verdade (teclado e leitor de tela funcionam), em
 * grade no formato de um carro.
 *
 * A frente fica em cima. Esquerda e direita são as do motorista sentado.
 */
const GRADE: (DamageZone | null)[][] = [
  ['FRONT_LEFT', 'FRONT_BUMPER', 'FRONT_RIGHT'],
  [null, 'HOOD', null],
  [null, 'WINDSHIELD', null],
  ['LEFT_SIDE', 'ROOF', 'RIGHT_SIDE'],
  ['REAR_LEFT', 'TRUNK', 'REAR_RIGHT'],
  [null, 'REAR_BUMPER', null],
];

/** Rótulo curto, para caber no desenho; o completo vai no aria-label. */
const CURTO: Partial<Record<DamageZone, string>> = {
  FRONT_BUMPER: 'Para-choque',
  REAR_BUMPER: 'Para-choque',
  FRONT_LEFT: 'Diant. esq.',
  FRONT_RIGHT: 'Diant. dir.',
  REAR_LEFT: 'Tras. esq.',
  REAR_RIGHT: 'Tras. dir.',
  LEFT_SIDE: 'Lateral esq.',
  RIGHT_SIDE: 'Lateral dir.',
  TRUNK: 'Porta-malas',
};

export function CarroDiagrama({
  selecionada,
  contagem,
  onEscolher,
}: {
  selecionada: DamageZone;
  /** quantas avarias já marcadas em cada lugar */
  contagem: Partial<Record<DamageZone, number>>;
  onEscolher(zona: DamageZone): void;
}) {
  const botao = (zona: DamageZone, classe?: string) => {
    const quantas = contagem[zona] ?? 0;
    const ativa = zona === selecionada;
    return (
      <button
        key={zona}
        type="button"
        aria-pressed={ativa}
        aria-label={`${DAMAGE_ZONE_LABELS[zona]}${quantas ? `: ${quantas} ${quantas === 1 ? 'avaria' : 'avarias'}` : ''}`}
        onClick={() => onEscolher(zona)}
        className={cn(
          'relative flex min-h-9 items-center justify-center rounded-md border px-1 text-[11px] leading-tight transition-colors',
          ativa
            ? 'border-accent bg-accent-soft font-semibold text-foreground dark:border-accent-bright'
            : quantas
              ? 'border-danger/60 bg-danger/10 text-foreground'
              : 'border-border bg-surface text-muted hover:text-foreground',
          classe,
        )}
      >
        {CURTO[zona] ?? DAMAGE_ZONE_LABELS[zona]}
        {quantas > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-danger text-[10px] font-bold text-white"
          >
            {quantas}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-xs text-muted" aria-hidden="true">
        frente ↑
      </p>
      <div
        role="group"
        aria-label="Desenho do carro visto de cima: toque onde está a avaria"
        className="grid w-64 grid-cols-[1fr_1.4fr_1fr] gap-1.5 rounded-[2.5rem] border-2 border-border p-3"
      >
        {GRADE.flatMap((linha, i) =>
          linha.map((zona, j) => (zona ? botao(zona) : <span key={`vazio-${i}-${j}`} aria-hidden="true" />)),
        )}
      </div>
      <div className="flex gap-1.5">
        {botao('WHEELS', 'px-3')}
        {botao('INTERIOR', 'px-3')}
      </div>
    </div>
  );
}
