import { cn } from "@/lib/utils";

interface PianoKeysProps {
  /** Number of white keys to render. */
  keys?: number;
  className?: string;
}

/**
 * Decorative piano keybed: a row of white keys with black keys overlaid in the
 * correct (2-then-3) pattern. Purely visual — used to give the app its keyboard
 * character. Hidden from assistive tech.
 */
export function PianoKeys({ keys = 14, className }: PianoKeysProps) {
  const whites = Array.from({ length: keys });
  // Black keys sit after every white key except the 3rd and 7th of each octave.
  const hasBlackAfter = (i: number) => {
    const pos = i % 7;
    return pos !== 2 && pos !== 6;
  };

  return (
    <div
      className={cn("relative flex w-full select-none overflow-hidden", className)}
      aria-hidden="true"
    >
      {whites.map((_, i) => (
        <div
          key={i}
          className="relative flex-1 border-r border-slate-900/10 bg-gradient-to-b from-white to-slate-100 last:border-r-0"
        >
          {i < whites.length - 1 && hasBlackAfter(i) && (
            <div className="absolute right-0 top-0 z-10 h-[62%] w-[56%] translate-x-1/2 rounded-b-[3px] bg-gradient-to-b from-slate-700 via-slate-900 to-slate-950 shadow-[0_2px_4px_rgba(0,0,0,0.35)]" />
          )}
        </div>
      ))}
    </div>
  );
}
