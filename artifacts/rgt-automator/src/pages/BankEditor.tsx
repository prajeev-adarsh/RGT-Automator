import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useParseTemplate,
  useComposeTemplate,
  getDefaultTemplate,
} from "@workspace/api-client-react";
import type {
  TemplateParseResponse,
  DefaultTemplateResponse,
} from "@workspace/api-client-react";
import {
  FileUp,
  Layers,
  Loader2,
  X,
  ChevronDown,
  ChevronRight,
  Piano,
  Download,
  Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { VoicePlayButton } from "@/components/VoicePlayButton";
import { SlotPlayButton } from "@/components/SlotPlayButton";
import type { LayerSpec } from "@/lib/voicePreview";
import {
  EditorVoicePicker,
  type VoiceSelection,
  type BankVoiceGroup,
} from "@/components/EditorVoicePicker";
import {
  loadEditorState,
  saveEditorState,
  clearEditorState,
} from "@/lib/editorState";
import { MAX_RGT_BYTES, MAX_BANKS, formatBytes } from "@/lib/rgtLimits";

// --- helpers ---------------------------------------------------------------
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "application/octet-stream" });
}

type PartKey = "R1" | "R2" | "R3" | "L";

const PARTS: { key: PartKey; label: string; octave: number }[] = [
  { key: "R1", label: "Right 1", octave: 0 },
  { key: "R2", label: "Right 2", octave: 0 },
  { key: "R3", label: "Right 3", octave: 0 },
  { key: "L", label: "Left", octave: -1 },
];

interface LoadedBank {
  id: string;
  filename: string;
  dataBase64: string;
  data: TemplateParseResponse;
}

// slotIndex -> part -> selection (absent = keep base voice)
type Assignments = Record<number, Partial<Record<PartKey, VoiceSelection>>>;

export default function BankEditor() {
  const { toast } = useToast();
  const parseTemplateMutation = useParseTemplate();
  const composeMutation = useComposeTemplate();

  // Restore any working session persisted before a refresh / accidental
  // navigation so the user never loses loaded banks and pending assignments.
  const [restored] = useState(() => loadEditorState());

  const [banks, setBanks] = useState<LoadedBank[]>(
    () => restored?.banks ?? [],
  );
  const [baseBankId, setBaseBankId] = useState<string | null>(
    () => restored?.baseBankId ?? null,
  );
  const [assignments, setAssignments] = useState<Assignments>(
    () => restored?.assignments ?? {},
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>(
    () => restored?.expanded ?? {},
  );
  const [outputName, setOutputName] = useState(
    () => restored?.outputName ?? "composed",
  );
  const [loadingDefault, setLoadingDefault] = useState(false);

  // When persistence fails (e.g. localStorage quota exceeded) we fall back to a
  // browser "leave site?" prompt so unsaved work is still protected.
  const [persistFailed, setPersistFailed] = useState(false);

  const uploadRef = useRef<HTMLInputElement>(null);

  const baseBank = useMemo(
    () => banks.find((b) => b.id === baseBankId) ?? null,
    [banks, baseBankId],
  );

  // Whether the user has work that would be lost on a refresh / navigation.
  const isDirty = banks.length > 0 || Object.keys(assignments).length > 0;

  // Persist the working session on every change so a refresh or accidental
  // navigation restores it. If persistence fails, flag it so the leave guard
  // below can warn the user instead.
  useEffect(() => {
    if (!isDirty) {
      clearEditorState();
      setPersistFailed(false);
      return;
    }
    const ok = saveEditorState({
      banks,
      baseBankId,
      assignments,
      expanded,
      outputName,
    });
    setPersistFailed(!ok);
  }, [isDirty, banks, baseBankId, assignments, expanded, outputName]);

  // Fallback only: when state could not be persisted, warn before unload so the
  // user does not silently lose their unsaved work.
  useEffect(() => {
    if (!isDirty || !persistFailed) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty, persistFailed]);

  // Voices available per part, grouped by source bank, for the cross-bank picker.
  const groupsByPart = useMemo(() => {
    const result: Record<PartKey, BankVoiceGroup[]> = {
      R1: [],
      R2: [],
      R3: [],
      L: [],
    };
    for (const part of PARTS) {
      for (const bank of banks) {
        const seen = new Set<string>();
        const voices: string[] = [];
        for (const v of bank.data.palette) {
          if (v.part === part.key && !seen.has(v.voiceName)) {
            seen.add(v.voiceName);
            voices.push(v.voiceName);
          }
        }
        if (voices.length > 0) {
          result[part.key].push({
            bankId: bank.id,
            bankName: bank.filename,
            voices,
          });
        }
      }
    }
    return result;
  }, [banks]);

  const addBank = useCallback(
    (bank: LoadedBank) => {
      setBanks((prev) => {
        const next = [...prev, bank];
        return next;
      });
      setBaseBankId((prev) => prev ?? bank.id);
      setExpanded((prev) => ({ ...prev, [bank.id]: true }));
    },
    [],
  );

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    // Reject oversized files up front so we never send a payload the keyboard
    // or server would refuse.
    const sized: File[] = [];
    for (const file of files) {
      if (file.size > MAX_RGT_BYTES) {
        toast({
          variant: "destructive",
          title: `"${file.name}" is too large`,
          description: `Registration Banks must be ${formatBytes(
            MAX_RGT_BYTES,
          )} or smaller. This file is ${formatBytes(
            file.size,
          )} and was not loaded.`,
        });
      } else {
        sized.push(file);
      }
    }

    let loaded = 0;
    for (const file of sized) {
      if (banks.length + loaded >= MAX_BANKS) {
        toast({
          variant: "destructive",
          title: "Bank limit reached",
          description: `You can work with up to ${MAX_BANKS} banks at once. "${file.name}" and any remaining files were not loaded.`,
        });
        break;
      }
      try {
        const buffer = await file.arrayBuffer();
        const base64 = arrayBufferToBase64(buffer);
        const result = await parseTemplateMutation.mutateAsync({
          data: { filename: file.name, dataBase64: base64 },
        });
        addBank({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          filename: file.name,
          dataBase64: base64,
          data: result,
        });
        loaded += 1;
      } catch (err) {
        toast({
          variant: "destructive",
          title: `Could not read "${file.name}"`,
          description:
            err instanceof Error
              ? err.message
              : "Make sure it is a Registration Bank (.rgt) from your PSR-SX900.",
        });
      }
    }
    if (loaded > 0) {
      toast({
        title: loaded === 1 ? "Bank loaded" : `${loaded} banks loaded`,
        description: "You can now inspect, swap, and compose voices.",
      });
    }
  };

  const handleAddDefault = async () => {
    setLoadingDefault(true);
    try {
      const result: DefaultTemplateResponse = await getDefaultTemplate();
      addBank({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        filename: result.filename,
        dataBase64: result.dataBase64,
        data: {
          registrations: result.registrations,
          palette: result.palette,
        },
      });
      toast({
        title: "Built-in template added",
        description: "It is a safe base for composing a new bank.",
      });
    } catch {
      toast({
        variant: "destructive",
        title: "Could not load the built-in template",
        description: "Try uploading one of your own .rgt banks instead.",
      });
    } finally {
      setLoadingDefault(false);
    }
  };

  const removeBank = (id: string) => {
    setBanks((prev) => prev.filter((b) => b.id !== id));
    // Drop any assignments that referenced the removed bank.
    setAssignments((prev) => {
      const next: Assignments = {};
      for (const [slot, parts] of Object.entries(prev)) {
        const kept: Partial<Record<PartKey, VoiceSelection>> = {};
        for (const part of PARTS) {
          const sel = parts[part.key];
          if (sel && sel.sourceBankId !== id) kept[part.key] = sel;
        }
        if (Object.keys(kept).length > 0) next[Number(slot)] = kept;
      }
      return next;
    });
    if (baseBankId === id) {
      const remaining = banks.filter((b) => b.id !== id);
      setBaseBankId(remaining[0]?.id ?? null);
      setAssignments({});
    }
  };

  const handleBaseChange = (id: string) => {
    setBaseBankId(id);
    // Slot skeleton changes with the base, so clear overrides.
    setAssignments({});
  };

  const setPartAssignment = (
    slotIndex: number,
    part: PartKey,
    selection: VoiceSelection | null,
  ) => {
    setAssignments((prev) => {
      const slot = { ...(prev[slotIndex] ?? {}) };
      if (selection === null) {
        delete slot[part];
      } else {
        slot[part] = selection;
      }
      const next = { ...prev };
      if (Object.keys(slot).length === 0) {
        delete next[slotIndex];
      } else {
        next[slotIndex] = slot;
      }
      return next;
    });
  };

  const bankNameById = useCallback(
    (id: string) => banks.find((b) => b.id === id)?.filename ?? "Unknown bank",
    [banks],
  );

  const handleExport = async () => {
    if (!baseBank) return;
    const composeAssignments = baseBank.data.registrations
      .map((_slot, idx) => {
        const sel = assignments[idx] ?? {};
        const parts = PARTS.filter((p) => sel[p.key]).map((p) => ({
          part: p.key,
          sourceBankId: sel[p.key]!.sourceBankId,
          voiceName: sel[p.key]!.voiceName,
        }));
        return { slotIndex: idx, parts };
      })
      .filter((a) => a.parts.length > 0);

    // Only send the base bank plus banks an assignment actually pulls a voice
    // from. Sending every loaded bank wastes payload and can hit the source cap
    // even when most banks are unused.
    const referenced = new Set<string>([baseBank.id]);
    for (const a of composeAssignments) {
      for (const p of a.parts) referenced.add(p.sourceBankId);
    }
    const sources = banks
      .filter((b) => referenced.has(b.id))
      .map((b) => ({ id: b.id, dataBase64: b.dataBase64 }));

    const safeName =
      outputName.trim().replace(/[^a-zA-Z0-9-_]+/g, "_") || "composed";

    try {
      const result = await composeMutation.mutateAsync({
        data: {
          baseBase64: baseBank.dataBase64,
          filename: `${safeName}.rgt`,
          sources,
          assignments: composeAssignments,
        },
      });
      const blob = base64ToBlob(result.dataBase64);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = result.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast({
        title: "Bank composed",
        description: `Copy "${result.filename}" to a USB stick and load it on your PSR-SX900.`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Compose failed",
        description:
          err instanceof Error ? err.message : "Could not build the .rgt file.",
      });
    }
  };

  return (
    <div className="min-h-[calc(100dvh-3rem)] w-full p-4 md:p-8 flex flex-col items-center">
      <div className="w-full max-w-6xl space-y-6">
        <header className="flex items-center gap-3 pb-4 border-b border-border/50">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-primary to-[hsl(230_75%_45%)] flex items-center justify-center shadow-sm shadow-primary/20">
            <Layers className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground m-0 leading-tight">
              Bank Editor
            </h1>
            <p className="text-xs text-muted-foreground font-mono">
              SWAP &amp; COMBINE VOICES ACROSS REGISTRATION BANKS
            </p>
          </div>
        </header>

        {/* Upload / loaded banks */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="file"
              ref={uploadRef}
              className="hidden"
              accept=".rgt"
              multiple
              onChange={handleUpload}
              data-testid="input-editor-upload"
            />
            <Button
              onClick={() => uploadRef.current?.click()}
              disabled={parseTemplateMutation.isPending}
              className="font-mono "
              data-testid="button-editor-upload"
            >
              {parseTemplateMutation.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <FileUp className="w-4 h-4 mr-2" />
              )}
              UPLOAD .RGT BANK(S)
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleAddDefault()}
              disabled={loadingDefault}
              className="font-mono"
              data-testid="button-editor-add-default"
            >
              {loadingDefault ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Plus className="w-4 h-4 mr-2" />
              )}
              ADD BUILT-IN TEMPLATE
            </Button>
          </div>

          {banks.length > 0 && (
            <div className="flex flex-wrap gap-2" data-testid="loaded-banks">
              {banks.map((bank) => (
                <span
                  key={bank.id}
                  className="inline-flex items-center gap-2 rounded-md border border-border bg-secondary/50 px-2.5 py-1 text-xs font-mono"
                  data-testid={`bank-chip-${bank.id}`}
                >
                  {bank.id === baseBankId && (
                    <Badge
                      variant="outline"
                      className="px-1 py-0 text-[9px] uppercase border-primary/40 text-primary"
                    >
                      Base
                    </Badge>
                  )}
                  <span className="truncate max-w-[200px]">{bank.filename}</span>
                  <button
                    type="button"
                    onClick={() => removeBank(bank.id)}
                    aria-label={`Remove ${bank.filename}`}
                    data-testid={`bank-remove-${bank.id}`}
                    className="text-muted-foreground hover:text-destructive transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {banks.length === 0 ? (
          <div className="flex flex-col items-center justify-center border-2 border-dashed border-border/60 rounded-lg p-12 text-center">
            <Layers className="w-10 h-10 text-muted-foreground mb-4" />
            <p className="text-sm text-muted-foreground max-w-md">
              Upload one or more Registration Banks (.rgt) exported from your
              PSR-SX900 to inspect their voices, swap voices between banks, and
              compose a brand-new bank. No bank handy? Add the built-in template
              to start from.
            </p>
          </div>
        ) : (
          <>
            {/* Per-bank inspectors */}
            <section className="space-y-3" data-testid="bank-inspectors">
              <h2 className="text-sm font-mono text-muted-foreground uppercase tracking-wider">
                Loaded banks
              </h2>
              {banks.map((bank) => {
                const isOpen = expanded[bank.id] ?? false;
                return (
                  <div
                    key={bank.id}
                    className="rounded-md border border-border bg-card"
                    data-testid={`inspector-${bank.id}`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((prev) => ({
                          ...prev,
                          [bank.id]: !isOpen,
                        }))
                      }
                      className="w-full flex items-center gap-2 p-3 text-left"
                      data-testid={`inspector-toggle-${bank.id}`}
                    >
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-muted-foreground" />
                      )}
                      <span className="font-mono text-sm truncate">
                        {bank.filename}
                      </span>
                      <Badge
                        variant="secondary"
                        className="ml-auto font-mono text-[10px]"
                      >
                        {bank.data.registrations.length} slots
                      </Badge>
                    </button>
                    {isOpen && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3 pt-0">
                        {bank.data.registrations.map((slot) => {
                          const slotLayers: LayerSpec[] = PARTS.flatMap(
                            (part) => {
                              const p = slot.parts.find(
                                (x) => x.part === part.key,
                              );
                              if (!p || !p.voiceName) return [];
                              return [
                                {
                                  voiceName: p.voiceName,
                                  octave: part.octave,
                                },
                              ];
                            },
                          );
                          return (
                          <div
                            key={slot.index}
                            className="rounded border border-border/60 bg-muted p-2.5 space-y-2"
                            data-testid={`inspect-slot-${bank.id}-${slot.index}`}
                          >
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className="font-mono text-[10px] shrink-0"
                              >
                                {slot.index}
                              </Badge>
                              <span className="text-xs font-medium truncate">
                                {slot.name || `Reg ${slot.index}`}
                              </span>
                              <SlotPlayButton
                                layers={slotLayers}
                                label={`${slot.name || `Reg ${slot.index}`} (all parts)`}
                                className="ml-auto"
                                testId={`inspect-play-slot-${bank.id}-${slot.index}`}
                              />
                            </div>
                            <div className="space-y-1">
                              {PARTS.map((part) => {
                                const p = slot.parts.find(
                                  (x) => x.part === part.key,
                                );
                                if (!p || !p.voiceName) return null;
                                return (
                                  <div
                                    key={part.key}
                                    className="flex items-center gap-2"
                                  >
                                    <span className="w-7 shrink-0 text-[10px] font-mono text-muted-foreground">
                                      {part.key}
                                    </span>
                                    <span className="flex-1 truncate text-[11px] font-mono">
                                      {p.voiceName}
                                    </span>
                                    <VoicePlayButton
                                      voiceName={p.voiceName}
                                      octave={part.octave}
                                      testId={`inspect-play-${bank.id}-${slot.index}-${part.key}`}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>

            {/* Compose */}
            <section className="space-y-4" data-testid="compose-section">
              <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-border/50">
                <div>
                  <h2 className="text-sm font-mono text-muted-foreground uppercase tracking-wider mb-2">
                    Compose new bank
                  </h2>
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="space-y-1">
                      <Label className="font-mono text-xs text-muted-foreground">
                        BASE BANK (skeleton, styles, effects)
                      </Label>
                      <Select
                        value={baseBankId ?? undefined}
                        onValueChange={handleBaseChange}
                      >
                        <SelectTrigger
                          className="w-64 font-mono text-xs"
                          data-testid="select-base-bank"
                        >
                          <SelectValue placeholder="Select base bank" />
                        </SelectTrigger>
                        <SelectContent>
                          {banks.map((bank) => (
                            <SelectItem
                              key={bank.id}
                              value={bank.id}
                              className="font-mono text-xs"
                            >
                              {bank.filename}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor="output-name"
                        className="font-mono text-xs text-muted-foreground"
                      >
                        OUTPUT NAME
                      </Label>
                      <div className="flex items-center">
                        <Input
                          id="output-name"
                          value={outputName}
                          onChange={(e) => setOutputName(e.target.value)}
                          className="w-44 font-mono text-xs rounded-r-none"
                          data-testid="input-output-name"
                        />
                        <span className="inline-flex h-9 items-center rounded-r-md border border-l-0 border-input bg-muted px-2 text-xs font-mono text-muted-foreground">
                          .rgt
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
                <Button
                  onClick={() => void handleExport()}
                  disabled={!baseBank || composeMutation.isPending}
                  className="font-mono "
                  data-testid="button-export-composed"
                >
                  {composeMutation.isPending ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4 mr-2" />
                  )}
                  EXPORT .RGT
                </Button>
              </div>

              {baseBank && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {baseBank.data.registrations.map((slot, idx) => {
                    const slotSel = assignments[idx] ?? {};
                    const composeLayers: LayerSpec[] = PARTS.flatMap((part) => {
                      const basePart = slot.parts.find(
                        (x) => x.part === part.key,
                      );
                      if (!basePart) return [];
                      const sel = slotSel[part.key];
                      const voiceName = sel?.voiceName ?? basePart.voiceName;
                      if (!voiceName) return [];
                      return [{ voiceName, octave: part.octave }];
                    });
                    return (
                      <div
                        key={idx}
                        className="rounded-md border border-border bg-card p-3 space-y-3"
                        data-testid={`compose-slot-${idx}`}
                      >
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="font-mono shrink-0">
                            BTN {slot.index}
                          </Badge>
                          <span className="text-sm font-medium truncate">
                            {slot.name || `Reg ${slot.index}`}
                          </span>
                          <SlotPlayButton
                            layers={composeLayers}
                            label={`${slot.name || `Reg ${slot.index}`} (all parts)`}
                            className="ml-auto"
                            testId={`compose-play-slot-${idx}`}
                          />
                        </div>
                        <div className="space-y-2">
                          {PARTS.map((part) => {
                            const basePart = slot.parts.find(
                              (x) => x.part === part.key,
                            );
                            const available = !!basePart;
                            const groups = groupsByPart[part.key];
                            const sel = slotSel[part.key] ?? null;
                            return (
                              <div
                                key={part.key}
                                className="flex items-center gap-3"
                              >
                                <span className="w-16 shrink-0 text-xs font-mono text-muted-foreground">
                                  {part.label}
                                </span>
                                <EditorVoicePicker
                                  value={available ? sel : null}
                                  baseVoiceName={basePart?.voiceName ?? null}
                                  groups={groups}
                                  octave={part.octave}
                                  disabled={!available || groups.length === 0}
                                  onChange={(s) =>
                                    setPartAssignment(idx, part.key, s)
                                  }
                                  testId={`compose-pick-${idx}-${part.key}`}
                                />
                                {sel && (
                                  <span
                                    className="text-[10px] font-mono text-primary/80 truncate max-w-[90px] hidden lg:inline"
                                    title={`from ${bankNameById(sel.sourceBankId)}`}
                                  >
                                    {bankNameById(sel.sourceBankId)}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-2 text-xs text-muted-foreground font-mono pt-1">
                <Piano className="w-4 h-4 shrink-0" />
                <span>
                  Voices can only fill parts the base slot already has. Previews
                  are General MIDI approximations, not the real Yamaha samples.
                </span>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
