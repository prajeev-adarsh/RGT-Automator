import { useEffect, useState } from "react";
import { Play, Square, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  previewLayers,
  stopPreview,
  subscribeStop,
  type LayerSpec,
} from "@/lib/voicePreview";

interface SlotPlayButtonProps {
  /** The active parts of the slot, layered together when played. */
  layers: LayerSpec[];
  label?: string;
  className?: string;
  testId?: string;
}

/**
 * A play/stop toggle that auditions a whole registration slot by layering its
 * active parts together (R1/R2/R3/L, respecting each part's octave shift) via
 * the shared GM-approximation preview engine.
 */
export function SlotPlayButton({
  layers,
  label = "slot",
  className,
  testId,
}: SlotPlayButtonProps) {
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);

  // Clear our indicator when any other preview takes over.
  useEffect(() => subscribeStop(() => setPlaying(false)), []);

  const disabled = layers.length === 0;

  async function toggle() {
    if (playing) {
      stopPreview();
      setPlaying(false);
      return;
    }
    if (disabled) return;
    setLoading(true);
    try {
      const ok = await previewLayers(layers);
      if (ok) setPlaying(true);
    } catch {
      setPlaying(false);
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={disabled}
      aria-label={playing ? `Stop ${label}` : `Play ${label}`}
      data-testid={testId}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 shrink-0 rounded-md border border-border bg-black/30 px-2 text-[10px] font-mono uppercase tracking-wide text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors disabled:opacity-40 disabled:pointer-events-none",
        className,
      )}
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : playing ? (
        <Square className="h-3.5 w-3.5 fill-current text-primary" />
      ) : (
        <Play className="h-3.5 w-3.5" />
      )}
      {playing ? "Stop" : "Play slot"}
    </button>
  );
}
