import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, Play, Square, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { previewVoice, stopPreview, subscribeStop } from "@/lib/voicePreview";

interface VoicePickerProps {
  value: string;
  keepValue: string;
  options: string[];
  disabled?: boolean;
  octave?: number;
  volume?: number;
  onChange: (value: string) => void;
  testId?: string;
}

export function VoicePicker({
  value,
  keepValue,
  options,
  disabled,
  octave,
  volume,
  onChange,
  testId,
}: VoicePickerProps) {
  const [open, setOpen] = useState(false);
  const [loadingName, setLoadingName] = useState<string | null>(null);
  const [playingName, setPlayingName] = useState<string | null>(null);

  const label = value === keepValue ? "Keep template voice" : value;

  // Clear our play indicator whenever another control takes over playback.
  useEffect(() => subscribeStop(() => setPlayingName(null)), []);

  async function handlePreview(name: string) {
    if (playingName === name) {
      stopPreview();
      setPlayingName(null);
      return;
    }
    setLoadingName(name);
    try {
      const played = await previewVoice(name, { octave, volume });
      if (played) setPlayingName(name);
    } catch {
      setPlayingName(null);
    } finally {
      setLoadingName(null);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          stopPreview();
          setPlayingName(null);
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="flex-1 justify-between font-mono text-xs"
          data-testid={testId}
        >
          <span className="truncate">
            {disabled ? "Not in this slot" : label}
          </span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="end">
        <Command>
          <CommandInput placeholder="Search voices..." className="text-xs" />
          <CommandList>
            <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
              No voices found.
            </CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="Keep template voice"
                onSelect={() => {
                  onChange(keepValue);
                  setOpen(false);
                }}
                className="text-xs"
              >
                <Check
                  className={cn(
                    "mr-2 h-3.5 w-3.5",
                    value === keepValue ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="flex-1 truncate italic text-muted-foreground">
                  Keep template voice
                </span>
              </CommandItem>
              {options.map((name) => {
                const isLoading = loadingName === name;
                const isPlaying = playingName === name;
                return (
                  <CommandItem
                    key={name}
                    value={name}
                    onSelect={() => {
                      onChange(name);
                      setOpen(false);
                    }}
                    className="text-xs"
                  >
                    <Check
                      className={cn(
                        "mr-2 h-3.5 w-3.5",
                        value === name ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span className="flex-1 truncate font-mono">{name}</span>
                    <span
                      role="button"
                      tabIndex={-1}
                      aria-label={isPlaying ? `Stop ${name}` : `Play ${name}`}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void handlePreview(name);
                      }}
                      className="ml-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
                      data-testid={testId ? `${testId}-play-${name}` : undefined}
                    >
                      {isLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isPlaying ? (
                        <Square className="h-3.5 w-3.5 fill-current" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
