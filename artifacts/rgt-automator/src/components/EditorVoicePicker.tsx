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

export interface VoiceSelection {
  sourceBankId: string;
  voiceName: string;
}

export interface BankVoiceGroup {
  bankId: string;
  bankName: string;
  voices: string[];
}

interface EditorVoicePickerProps {
  /** Current cross-bank selection, or null to keep the base bank's own voice. */
  value: VoiceSelection | null;
  /** The base bank's own voice for this part (shown as the "keep" default). */
  baseVoiceName: string | null;
  /** Available voices grouped by source bank. */
  groups: BankVoiceGroup[];
  octave?: number;
  disabled?: boolean;
  onChange: (selection: VoiceSelection | null) => void;
  testId?: string;
}

export function EditorVoicePicker({
  value,
  baseVoiceName,
  groups,
  octave,
  disabled,
  onChange,
  testId,
}: EditorVoicePickerProps) {
  const [open, setOpen] = useState(false);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  useEffect(() => subscribeStop(() => setPlayingKey(null)), []);

  const keepLabel = baseVoiceName ? `Keep ${baseVoiceName}` : "Keep base voice";
  const label = value ? value.voiceName : keepLabel;

  async function handlePreview(key: string, name: string) {
    if (playingKey === key) {
      stopPreview();
      setPlayingKey(null);
      return;
    }
    setLoadingKey(key);
    try {
      const played = await previewVoice(name, { octave });
      if (played) setPlayingKey(key);
    } catch {
      setPlayingKey(null);
    } finally {
      setLoadingKey(null);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          stopPreview();
          setPlayingKey(null);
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
      <PopoverContent className="w-80 p-0" align="end">
        <Command>
          <CommandInput placeholder="Search voices..." className="text-xs" />
          <CommandList>
            <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
              No voices found.
            </CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={keepLabel}
                onSelect={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className="text-xs"
              >
                <Check
                  className={cn(
                    "mr-2 h-3.5 w-3.5",
                    value === null ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="flex-1 truncate italic text-muted-foreground">
                  {keepLabel}
                </span>
              </CommandItem>
            </CommandGroup>
            {groups.map((group) => (
              <CommandGroup
                key={group.bankId}
                heading={group.bankName}
                className="[&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider"
              >
                {group.voices.map((name) => {
                  const key = `${group.bankId}::${name}`;
                  const isLoading = loadingKey === key;
                  const isPlaying = playingKey === key;
                  const selected =
                    value?.sourceBankId === group.bankId &&
                    value?.voiceName === name;
                  return (
                    <CommandItem
                      key={key}
                      value={`${group.bankName} ${name}`}
                      onSelect={() => {
                        onChange({ sourceBankId: group.bankId, voiceName: name });
                        setOpen(false);
                      }}
                      className="text-xs"
                    >
                      <Check
                        className={cn(
                          "mr-2 h-3.5 w-3.5",
                          selected ? "opacity-100" : "opacity-0",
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
                          void handlePreview(key, name);
                        }}
                        className="ml-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground"
                        data-testid={
                          testId ? `${testId}-play-${name}` : undefined
                        }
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
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
