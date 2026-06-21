import { useEffect, useState } from "react";
import { Play, Square, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { previewVoice, stopPreview, subscribeStop } from "@/lib/voicePreview";

interface VoicePlayButtonProps {
  voiceName: string;
  octave?: number;
  volume?: number;
  className?: string;
  testId?: string;
}

/**
 * A standalone play/stop toggle that auditions a single voice using the shared
 * preview engine (GM approximation by inferred root instrument).
 */
export function VoicePlayButton({
  voiceName,
  octave,
  volume,
  className,
  testId,
}: VoicePlayButtonProps) {
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);

  // Clear our indicator when any other preview takes over.
  useEffect(() => subscribeStop(() => setPlaying(false)), []);

  async function toggle() {
    if (playing) {
      stopPreview();
      setPlaying(false);
      return;
    }
    setLoading(true);
    try {
      const ok = await previewVoice(voiceName, { octave, volume });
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
      aria-label={playing ? `Stop ${voiceName}` : `Play ${voiceName}`}
      data-testid={testId}
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-black/30 text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors",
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
    </button>
  );
}
