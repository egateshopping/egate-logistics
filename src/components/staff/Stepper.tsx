import { Check } from 'lucide-react';

// A compact progress line: done steps filled, the current one ringed, the rest muted.
// Used for an order's journey and a shipment's tracking.
export function Stepper({ steps, current, compact = false }: { steps: string[]; current: number; compact?: boolean }) {
  return (
    <ol className="flex w-full items-start" aria-label="Progress">
      {steps.map((label, i) => {
        const done = current > i || (current === steps.length - 1 && i === current);
        const now = i === current && !done;
        return (
          <li key={label} className="relative flex flex-1 flex-col items-center text-center" aria-current={now ? 'step' : undefined}>
            {i > 0 && (
              <span className={`absolute top-3 h-0.5 w-full -translate-y-1/2 ltr:-left-1/2 rtl:-right-1/2 ${current >= i ? 'bg-primary' : 'bg-border'}`} aria-hidden="true" />
            )}
            <span className={`relative z-10 flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-semibold
              ${done ? 'border-primary bg-primary text-primary-foreground' : now ? 'border-primary bg-background text-primary ring-4 ring-primary/15' : 'border-border bg-background text-muted-foreground'}`}>
              {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
            </span>
            {!compact && (
              <span className={`mt-1.5 px-0.5 text-[11px] leading-tight ${now || done ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>{label}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
