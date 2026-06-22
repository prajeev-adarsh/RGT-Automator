import React, { useState, useRef, useCallback, useMemo, useEffect } from "react";
import {
  useProcessAudio,
  useGetCatalog,
  useParseTemplate,
  useBuildTemplate,
  getDefaultTemplate,
} from "@workspace/api-client-react";
import type {
  TemplateParseResponse,
  DefaultTemplateResponse,
} from "@workspace/api-client-react";
import { Upload, Activity, Cpu, Music, RefreshCw, Download, Settings2, ShieldCheck, Plus, X, Save, FolderOpen, Trash2, FileUp, Piano, Square, Loader2, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VoicePicker } from "@/components/VoicePicker";
import { previewLayers, stopPreview, subscribeStop } from "@/lib/voicePreview";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import {
  loadSetups,
  saveSetup,
  deleteSetup,
  isRegistrationResult,
  type SavedSetup,
} from "@/lib/savedSetups";
import { analyzeAudioFile } from "@/lib/audioAnalysis";
import { MAX_RGT_BYTES, formatBytes } from "@/lib/rgtLimits";

// --- Real .rgt template helpers -------------------------------------------
// Sentinel value for "do not change this slot's right-hand voice".
const KEEP_TEMPLATE_VOICE = "__keep__";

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

function normalizeVoice(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function longestCommonSubstr(a: string, b: string): number {
  if (!a || !b) return 0;
  let best = 0;
  const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diagPrev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      if (a[i - 1] === b[j - 1]) {
        prev[j] = diagPrev + 1;
        if (prev[j] > best) best = prev[j];
      } else {
        prev[j] = 0;
      }
      diagPrev = tmp;
    }
  }
  return best;
}

// Group voices into instrument families. The Song-to-Bank engine recommends
// real Yamaha voice names (e.g. "Stage E.Piano", "Power Brass"), but the loaded
// bank often uses a completely different naming convention (e.g. "SuitcaseHard",
// "80sStackBrass"). Matching by raw text alone then picks the wrong instrument
// (an e-piano becomes a lead because both contain "stage"). Categorising both
// names first lets us match the closest *kind* of voice that actually exists in
// the bank. Rules are checked in order, so the first match wins.
// Indian instruments are folded into the closest Western family so that a
// recommendation (always a Western family) can land on an Indian voice when the
// loaded bank has one: plucked drones/leads (sitar, veena, sarod) -> guitar,
// bowed (sarangi, dilruba, esraj) and hammered (santoor) -> strings, reed/flute
// (bansuri, shehnai, nadaswaram, venu) -> wind, harmonium -> organ, tanpura
// drone -> pad. Percussion (tabla, dholak...) gets its own family so it never
// lands on a melodic R1/R2/L slot.
const VOICE_CATEGORY_RULES: Array<[string, string[]]> = [
  ["epiano", ["epiano", "rhodes", "suitcase", "wurli", "wurlitzer", "dx7", "fmpiano", "electricpiano"]],
  ["piano", ["grand", "piano", "klavier", "honkytonk"]],
  ["organ", ["organ", "hammond", "drawbar", "leslie", "harmonium", "harmoni", "hamonium", "hamoium", "shruti"]],
  ["guitar", ["guitar", "gtr", "strat", "lespaul", "telecaster", "nylon", "steel", "amp", "sitar", "veena", "vichitra", "sarod", "mandolin", "banjo", "benjo"]],
  ["brass", ["brass", "trumpet", "trombone", "horn", "sax", "saxophone", "tuba", "flugel"]],
  ["strings", ["strings", "violin", "cello", "viola", "orchestra", "spiccato", "quartet", "pizz", "ensemble", "fiddle", "santoor", "santur", "sarangi", "dilruba", "esraj", "dulcimer", "hackbrett", "cimbalom"]],
  ["accordion", ["accordion", "musette", "bandoneon", "bayan"]],
  ["wind", ["flute", "bansuri", "venu", "panflute", "nadaswaram", "nagaswaram", "shehnai", "shenai", "pungi", "algoza", "shakuhachi", "clarinet", "oboe", "whistle", "recorder"]],
  ["choir", ["choir", "vocal", "voice", "aah", "ooh"]],
  ["bass", ["bass"]],
  ["percussion", ["tabla", "dholak", "mridangam", "mridang", "pakhawaj", "ghatam", "kanjira", "tavil", "dhol", "conga", "bongo", "djembe"]],
  ["lead", ["lead", "saw", "square", "synth", "tranc", "chordz", "pulse", "distortion"]],
  ["pad", ["pad", "atmos", "atmosphere", "sweep", "warm", "heaven", "ambient", "newage", "tanpura", "tambura", "tanpoora", "drone"]],
];

// When the bank has no voice of the exact same family, fall back to a musically
// related family before giving up to raw text similarity. This is what lets a
// Western recommendation map gracefully onto an Indian-only bank, e.g. a peak
// "Distortion Lead" -> Sitar, "Power Brass" -> Bansuri/Shehnai, "Concert Grand"
// -> Harmonium/Santoor.
const VOICE_CATEGORY_AFFINITY: Record<string, string[]> = {
  piano: ["epiano", "organ", "strings"],
  epiano: ["piano", "organ"],
  organ: ["accordion", "pad", "piano"],
  guitar: ["strings", "lead"],
  lead: ["guitar", "wind", "brass"],
  brass: ["wind", "lead"],
  strings: ["pad", "guitar", "wind"],
  pad: ["strings", "organ"],
  wind: ["lead", "strings", "brass"],
  accordion: ["organ"],
  choir: ["pad", "strings"],
};

function voiceCategory(name: string): string {
  const n = normalizeVoice(name);
  for (const [category, keys] of VOICE_CATEGORY_RULES) {
    for (const key of keys) {
      if (n.includes(key)) return category;
    }
  }
  return "other";
}

// Pick the template voice whose name best matches a desired voice name. Exact
// and substring name matches win first; otherwise we prefer a voice of the same
// instrument family, then a musically related family (affinity), with
// longest-common-substring as a final tiebreak.
function nearestVoice(target: string, options: string[]): string {
  if (options.length === 0) return "";
  const t = normalizeVoice(target);
  const targetCat = voiceCategory(target);
  const related = targetCat !== "other" ? (VOICE_CATEGORY_AFFINITY[targetCat] ?? []) : [];
  let best = options[0];
  let bestScore = -1;
  for (const option of options) {
    const n = normalizeVoice(option);
    let score: number;
    if (n === t) score = 10000;
    else if (n.includes(t) || t.includes(n)) score = 5000 + Math.min(n.length, t.length);
    else {
      const sub = longestCommonSubstr(t, n);
      const optionCat = voiceCategory(option);
      if (optionCat === "percussion" && targetCat !== "percussion") {
        // Percussion (tabla, dholak, ...) must never be picked for a melodic
        // R1/R2/L slot. Score below every other option so it's only ever used as
        // an absolute last resort (i.e. the bank has nothing but percussion).
        score = -1;
      } else if (targetCat !== "other" && optionCat === targetCat) score = 2000 + sub;
      else if (related.includes(optionCat)) score = 1000 + sub;
      else score = sub;
    }
    if (score > bestScore) {
      bestScore = score;
      best = option;
    }
  }
  return best;
}

// Local types reflecting the prompt
export interface CatalogEntry {
  name: string;
  category: string;
  msb: number;
  lsb: number;
  pc: number;
}

export interface VoiceLayer {
  voice: CatalogEntry;
  enabled: boolean;
  volume: number;
  octave: number;
}

export interface EffectEntry {
  name: string;
  category: string;
}

export interface ButtonConfig {
  buttonNumber: number;
  sectionName: string;
  energy: number;
  brightness?: number;
  startSec?: number;
  durationSec?: number;
  style: CatalogEntry;
  variation: string;
  rightHandVoice: CatalogEntry;
  rightHandVolume: number;
  rightHandOctave: number;
  rightHandVoice2: VoiceLayer;
  leftHandVoice: VoiceLayer;
  effects: string[];
}

export interface RegistrationResult {
  songTitle: string;
  sourceFilename: string;
  tempoBpm?: number;
  musicalKey?: string;
  mode?: string;
  durationSec?: number;
  buttons: ButtonConfig[];
}

export default function Dashboard() {
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [registrationData, setRegistrationData] = useState<RegistrationResult | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);

  const [savedSetups, setSavedSetups] = useState<SavedSetup[]>([]);
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);
  const [setupName, setSetupName] = useState("");

  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [templateBase64, setTemplateBase64] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState<string>("");
  const [templateData, setTemplateData] = useState<TemplateParseResponse | null>(null);
  // Whether the currently loaded template is the bundled default (vs. an
  // uploaded custom bank).
  const [isDefaultTemplate, setIsDefaultTemplate] = useState(false);
  const [defaultTemplateLoading, setDefaultTemplateLoading] = useState(false);
  const [defaultTemplateError, setDefaultTemplateError] = useState(false);
  // buttonNumber -> chosen template voice name per part
  const [slotVoices, setSlotVoices] = useState<
    Record<number, { r1: string; r2: string; l: string }>
  >({});
  const [finalPlaying, setFinalPlaying] = useState<number | null>(null);
  const [finalLoading, setFinalLoading] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const templateInputRef = useRef<HTMLInputElement>(null);

  const { toast } = useToast();

  const catalogQuery = useGetCatalog();
  const processAudioMutation = useProcessAudio();
  const parseTemplateMutation = useParseTemplate();
  const buildTemplateMutation = useBuildTemplate();

  const paletteByPart = useMemo(() => {
    const groups: { R1: string[]; R2: string[]; L: string[] } = {
      R1: [],
      R2: [],
      L: [],
    };
    if (templateData) {
      for (const v of templateData.palette) {
        if (v.part === "R1" || v.part === "R2" || v.part === "L") {
          groups[v.part].push(v.voiceName);
        }
      }
    }
    return groups;
  }, [templateData]);

  useEffect(() => {
    setSavedSetups(loadSetups());
  }, []);

  // Clear the "final mix" play indicator when any other preview takes over.
  useEffect(() => subscribeStop(() => setFinalPlaying(null)), []);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const processFile = useCallback(async (file: File) => {
    setUploadedFile(file);
    setRegistrationData(null);
    setIsDecoding(true);
    let analysis;
    try {
      analysis = await analyzeAudioFile(file);
    } catch {
      setIsDecoding(false);
      setUploadedFile(null);
      toast({
        variant: "destructive",
        title: "Could not analyze audio",
        description: "That file couldn't be decoded. Try a standard MP3, WAV, or M4A file.",
      });
      return;
    }
    setIsDecoding(false);
    processAudioMutation.mutate(
      { data: analysis },
      {
        onSuccess: (data) => {
          setRegistrationData(data as RegistrationResult);
        },
        onError: () => {
          setUploadedFile(null);
          toast({
            variant: "destructive",
            title: "Mapping failed",
            description: "The analysis couldn't be mapped to a registration. Please try again.",
          });
        },
      }
    );
  }, [processAudioMutation, toast]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processFile(e.target.files[0]);
    }
  };

  const updateButton = useCallback((buttonNumber: number, updater: (b: ButtonConfig) => ButtonConfig) => {
    setRegistrationData(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        buttons: prev.buttons.map(b => (b.buttonNumber === buttonNumber ? updater(b) : b)),
      };
    });
  }, []);

  const handleVoiceChange = (buttonNumber: number, voiceName: string) => {
    if (!catalogQuery.data) return;
    const newVoice = catalogQuery.data.voices.find(v => v.name === voiceName);
    if (!newVoice) return;
    updateButton(buttonNumber, b => ({ ...b, rightHandVoice: newVoice }));
  };

  const handleLayerVoiceChange = (
    buttonNumber: number,
    layer: "rightHandVoice2" | "leftHandVoice",
    voiceName: string,
  ) => {
    if (!catalogQuery.data) return;
    const newVoice = catalogQuery.data.voices.find(v => v.name === voiceName);
    if (!newVoice) return;
    updateButton(buttonNumber, b => ({
      ...b,
      [layer]: { ...b[layer], voice: newVoice },
    }));
  };

  const handleLayerToggle = (
    buttonNumber: number,
    layer: "rightHandVoice2" | "leftHandVoice",
    enabled: boolean,
  ) => {
    updateButton(buttonNumber, b => ({
      ...b,
      [layer]: { ...b[layer], enabled },
    }));
  };

  const handleLayerVolumeChange = (
    buttonNumber: number,
    layer: "rightHandVoice2" | "leftHandVoice",
    volume: number,
  ) => {
    const clamped = Math.max(0, Math.min(127, Math.round(volume)));
    updateButton(buttonNumber, b => ({
      ...b,
      [layer]: { ...b[layer], volume: clamped },
    }));
  };

  const handleLayerOctaveChange = (
    buttonNumber: number,
    layer: "rightHandVoice2" | "leftHandVoice",
    octave: number,
  ) => {
    const clamped = Math.max(-2, Math.min(2, Math.round(octave)));
    updateButton(buttonNumber, b => ({
      ...b,
      [layer]: { ...b[layer], octave: clamped },
    }));
  };

  const handleRightHandVolumeChange = (buttonNumber: number, volume: number) => {
    const clamped = Math.max(0, Math.min(127, Math.round(volume)));
    updateButton(buttonNumber, b => ({ ...b, rightHandVolume: clamped }));
  };

  const handleRightHandOctaveChange = (buttonNumber: number, octave: number) => {
    const clamped = Math.max(-2, Math.min(2, Math.round(octave)));
    updateButton(buttonNumber, b => ({ ...b, rightHandOctave: clamped }));
  };

  const handleStyleChange = (buttonNumber: number, styleName: string) => {
    if (!catalogQuery.data) return;
    const newStyle = catalogQuery.data.styles.find(s => s.name === styleName);
    if (!newStyle) return;
    updateButton(buttonNumber, b => ({ ...b, style: newStyle }));
  };

  const handleVariationChange = (buttonNumber: number, variation: string) => {
    updateButton(buttonNumber, b => ({ ...b, variation }));
  };

  const handleEffectToggle = (buttonNumber: number, effect: string) => {
    updateButton(buttonNumber, b => ({
      ...b,
      effects: b.effects.includes(effect)
        ? b.effects.filter(e => e !== effect)
        : [...b.effects, effect],
    }));
  };

  const handleAddEffect = (buttonNumber: number, effect: string) => {
    const trimmed = effect.trim();
    if (!trimmed) return;
    updateButton(buttonNumber, b => (
      b.effects.includes(trimmed) ? b : { ...b, effects: [...b.effects, trimmed] }
    ));
  };

  const openExportDialog = () => {
    if (!registrationData) return;
    setIsExportDialogOpen(true);
  };

  const applyDefaultSlotVoices = useCallback(
    (data: TemplateParseResponse) => {
      if (!registrationData) return;
      const namesFor = (part: "R1" | "R2" | "L") =>
        data.palette.filter((v) => v.part === part).map((v) => v.voiceName);
      const r1Names = namesFor("R1");
      const r2Names = namesFor("R2");
      const lNames = namesFor("L");

      const pick = (desired: string | undefined, names: string[]) =>
        desired && names.length > 0 ? nearestVoice(desired, names) : KEEP_TEMPLATE_VOICE;

      const next: Record<number, { r1: string; r2: string; l: string }> = {};
      for (const btn of registrationData.buttons) {
        next[btn.buttonNumber] = {
          r1: pick(btn.rightHandVoice?.name, r1Names),
          r2: pick(
            btn.rightHandVoice2?.enabled ? btn.rightHandVoice2?.voice?.name : undefined,
            r2Names,
          ),
          l: pick(
            btn.leftHandVoice?.enabled ? btn.leftHandVoice?.voice?.name : undefined,
            lNames,
          ),
        };
      }
      setSlotVoices(next);
    },
    [registrationData],
  );

  const handleTemplateUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_RGT_BYTES) {
      toast({
        variant: "destructive",
        title: `"${file.name}" is too large`,
        description: `Registration Banks must be ${formatBytes(
          MAX_RGT_BYTES,
        )} or smaller. This file is ${formatBytes(file.size)}.`,
      });
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      const result = await parseTemplateMutation.mutateAsync({
        data: { filename: file.name, dataBase64: base64 },
      });
      setTemplateBase64(base64);
      setTemplateName(file.name);
      setTemplateData(result);
      setIsDefaultTemplate(false);
      applyDefaultSlotVoices(result);
      toast({
        title: "Template loaded",
        description: `Found ${result.registrations.length} slots and ${
          result.palette.filter((v) => v.part === "R1").length
        } right-hand voices in "${file.name}".`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Could not read that bank",
        description:
          err instanceof Error
            ? err.message
            : "Make sure you uploaded a Registration Bank (.rgt) exported from your PSR-SX900.",
      });
    }
  };

  // Load the bundled default template so the user can export without uploading
  // their own bank. Returns true on success.
  const loadDefaultTemplate = useCallback(async (): Promise<boolean> => {
    setDefaultTemplateLoading(true);
    setDefaultTemplateError(false);
    try {
      const result: DefaultTemplateResponse = await getDefaultTemplate();
      const parsed: TemplateParseResponse = {
        registrations: result.registrations,
        palette: result.palette,
      };
      setTemplateBase64(result.dataBase64);
      setTemplateName(result.filename);
      setTemplateData(parsed);
      setIsDefaultTemplate(true);
      applyDefaultSlotVoices(parsed);
      return true;
    } catch {
      setDefaultTemplateError(true);
      return false;
    } finally {
      setDefaultTemplateLoading(false);
    }
  }, [applyDefaultSlotVoices]);

  // Keep slot voice defaults in sync with the current song: when the analyzed
  // song changes while a template is loaded, re-derive the matched voices so we
  // never export stale assignments from a previous song.
  useEffect(() => {
    if (templateData && registrationData) {
      applyDefaultSlotVoices(templateData);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrationData]);

  const clearTemplate = () => {
    stopPreview();
    setFinalPlaying(null);
    setFinalLoading(null);
    setTemplateBase64(null);
    setTemplateName("");
    setTemplateData(null);
    setIsDefaultTemplate(false);
    setSlotVoices({});
    parseTemplateMutation.reset();
  };

  // When the export dialog opens without a template loaded, automatically pull
  // in the bundled default bank so the user can export without uploading.
  useEffect(() => {
    if (
      isExportDialogOpen &&
      !templateData &&
      !defaultTemplateLoading &&
      !defaultTemplateError &&
      !parseTemplateMutation.isPending
    ) {
      void loadDefaultTemplate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExportDialogOpen, templateData]);

  const handleRealExport = async () => {
    if (!registrationData || !templateBase64 || !templateData) return;
    const slotCount = templateData.registrations.length;
    const clean = (value?: string) =>
      value && value !== KEEP_TEMPLATE_VOICE ? value : undefined;
    const assignments = registrationData.buttons
      .map((btn, idx) => ({ btn, idx }))
      .filter(({ idx }) => idx < slotCount)
      .map(({ btn, idx }) => {
        const chosen = slotVoices[btn.buttonNumber];
        return {
          slotIndex: idx,
          name: (btn.sectionName || `Reg ${btn.buttonNumber}`).slice(0, 10),
          r1VoiceName: clean(chosen?.r1),
          r2VoiceName: clean(chosen?.r2),
          lVoiceName: clean(chosen?.l),
        };
      });

    try {
      const result = await buildTemplateMutation.mutateAsync({
        data: {
          templateBase64,
          filename: `${(registrationData.songTitle || "registration").replace(/[^a-zA-Z0-9-_]+/g, "_")}.rgt`,
          assignments,
        },
      });
      const blob = base64ToBlob(result.dataBase64);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = result.filename;
      a.click();
      URL.revokeObjectURL(url);
      setIsExportDialogOpen(false);
      toast({
        title: "Real .rgt exported",
        description: `Copy "${result.filename}" to a USB stick and load it on your PSR-SX900.`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Export failed",
        description:
          err instanceof Error ? err.message : "Could not build the .rgt file.",
      });
    }
  };

  const handleReset = () => {
    setUploadedFile(null);
    setRegistrationData(null);
    processAudioMutation.reset();
  };

  const openSaveDialog = () => {
    if (!registrationData) return;
    setSetupName(registrationData.songTitle);
    setIsSaveDialogOpen(true);
  };

  const handleSaveSetup = () => {
    if (!registrationData) return;
    const name = setupName.trim();
    if (!name) return;
    const updated = saveSetup(name, registrationData);
    setSavedSetups(updated);
    setIsSaveDialogOpen(false);
    toast({
      title: "Setup saved",
      description: `"${name}" is stored and will survive a refresh.`,
    });
  };

  const handleLoadSetup = (setup: SavedSetup) => {
    setRegistrationData(setup.registration);
    setUploadedFile(null);
    processAudioMutation.reset();
    toast({
      title: "Setup loaded",
      description: `Restored "${setup.name}".`,
    });
  };

  const handleDeleteSetup = (setup: SavedSetup) => {
    const updated = deleteSetup(setup.id);
    setSavedSetups(updated);
    toast({
      title: "Setup deleted",
      description: `Removed "${setup.name}".`,
    });
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!isRegistrationResult(parsed)) {
          throw new Error("Unrecognized file format");
        }
        setRegistrationData(parsed);
        setUploadedFile(null);
        processAudioMutation.reset();
        toast({
          title: "Configuration imported",
          description: `Loaded "${parsed.songTitle}" from ${file.name}.`,
        });
      } catch {
        toast({
          variant: "destructive",
          title: "Import failed",
          description: "That file isn't a valid song_data.rgt configuration.",
        });
      }
    };
    reader.onerror = () => {
      toast({
        variant: "destructive",
        title: "Import failed",
        description: "Could not read the selected file.",
      });
    };
    reader.readAsText(file);
  };

  const isAnalyzing = isDecoding || processAudioMutation.isPending || (processAudioMutation.isSuccess && !registrationData && !processAudioMutation.isError);

  return (
    <div className="min-h-[100dvh] w-full p-4 md:p-8 flex flex-col items-center">
      {/* Header */}
      <header className="w-full max-w-6xl flex items-center justify-between mb-8 pb-4 border-b border-border/50">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-primary to-[hsl(230_75%_45%)] flex items-center justify-center shadow-sm shadow-primary/20">
            <Settings2 className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground m-0 leading-tight">RGT-Automator</h1>
            <p className="text-xs text-muted-foreground">Song to keyboard registrations</p>
          </div>
        </div>
        <div className="flex items-center gap-2 md:gap-3">
          <input
            type="file"
            ref={importInputRef}
            className="hidden"
            accept=".rgt,application/json"
            onChange={handleImportFile}
            data-testid="input-import"
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="font-mono text-xs" data-testid="button-load">
                <FolderOpen className="w-4 h-4 mr-2" />
                LOAD
                {savedSetups.length > 0 && (
                  <Badge variant="secondary" className="ml-2 px-1.5 py-0 text-[10px] font-mono">
                    {savedSetups.length}
                  </Badge>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel className="font-mono text-xs">SAVED SETUPS</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {savedSetups.length === 0 ? (
                <div className="px-2 py-3 text-xs text-muted-foreground font-mono" data-testid="text-no-setups">
                  No saved setups yet.
                </div>
              ) : (
                savedSetups.map((setup) => (
                  <DropdownMenuItem
                    key={setup.id}
                    onSelect={() => handleLoadSetup(setup)}
                    className="flex items-center justify-between gap-2 cursor-pointer"
                    data-testid={`item-setup-${setup.id}`}
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="truncate font-medium text-sm">{setup.name}</span>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {new Date(setup.savedAt).toLocaleString()}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="shrink-0 text-muted-foreground hover:text-destructive transition-colors p-1"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleDeleteSetup(setup);
                      }}
                      aria-label={`Delete ${setup.name}`}
                      data-testid={`button-delete-${setup.id}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </DropdownMenuItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="outline"
            size="sm"
            onClick={() => importInputRef.current?.click()}
            className="font-mono text-xs"
            data-testid="button-import"
          >
            <FileUp className="w-4 h-4 mr-2" />
            IMPORT
          </Button>
          {registrationData && (
            <>
              <Button variant="outline" size="sm" onClick={openSaveDialog} className="font-mono text-xs" data-testid="button-save">
                <Save className="w-4 h-4 mr-2" />
                SAVE
              </Button>
              <Button variant="outline" size="sm" onClick={handleReset} className="font-mono text-xs" data-testid="button-reset">
                <RefreshCw className="w-4 h-4 mr-2" />
                RESET
              </Button>
              <Button onClick={openExportDialog} size="sm" className="font-mono text-xs " data-testid="button-export-keyboard">
                <Piano className="w-4 h-4 mr-2" />
                EXPORT TO KEYBOARD
              </Button>
            </>
          )}
        </div>
      </header>

      <Dialog open={isSaveDialogOpen} onOpenChange={setIsSaveDialogOpen}>
        <DialogContent data-testid="dialog-save">
          <DialogHeader>
            <DialogTitle>Save registration setup</DialogTitle>
            <DialogDescription>
              Give this configuration a name so you can reload it later. Saving over an existing name overwrites it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="setup-name" className="font-mono text-xs">SETUP NAME</Label>
            <Input
              id="setup-name"
              value={setupName}
              onChange={(e) => setSetupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSaveSetup();
              }}
              placeholder="e.g. Saturday Gig - Set 1"
              autoFocus
              data-testid="input-setup-name"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsSaveDialogOpen(false)} data-testid="button-cancel-save">
              Cancel
            </Button>
            <Button onClick={handleSaveSetup} disabled={!setupName.trim()} className="" data-testid="button-confirm-save">
              <Save className="w-4 h-4 mr-2" />
              Save Setup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isExportDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            stopPreview();
            setFinalPlaying(null);
            setFinalLoading(null);
          }
          setIsExportDialogOpen(open);
        }}
      >
        <DialogContent className="max-w-2xl" data-testid="dialog-export-keyboard">
          <DialogHeader>
            <DialogTitle>Export to your PSR-SX900</DialogTitle>
            <DialogDescription>
              We start from a built-in Registration Bank — no upload needed. We keep
              its styles, splits and effects, and swap the right-hand voice of each
              slot to match your song. Prefer your own bank? Upload one to use it
              instead. The result loads straight onto the keyboard.
            </DialogDescription>
          </DialogHeader>

          <input
            type="file"
            ref={templateInputRef}
            className="hidden"
            accept=".rgt"
            onChange={handleTemplateUpload}
            data-testid="input-template"
          />

          {!templateData ? (
            <div className="flex flex-col items-center justify-center border-2 border-dashed border-border/60 rounded-lg p-8 text-center">
              {defaultTemplateLoading ? (
                <>
                  <Loader2 className="w-10 h-10 text-muted-foreground mb-4 animate-spin" />
                  <p className="text-sm text-muted-foreground max-w-sm">
                    Loading the built-in template bank…
                  </p>
                </>
              ) : (
                <>
                  <Piano className="w-10 h-10 text-muted-foreground mb-4" />
                  <p className="text-sm text-muted-foreground max-w-sm mb-6">
                    {defaultTemplateError
                      ? "The built-in template couldn't be loaded. Export one Registration Bank from your keyboard to a USB stick and upload that .rgt file here instead."
                      : "On your keyboard, export one Registration Bank to a USB stick, then upload that .rgt file here as a template."}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {defaultTemplateError && (
                      <Button
                        variant="outline"
                        onClick={() => void loadDefaultTemplate()}
                        className="font-mono"
                        data-testid="button-retry-default-template"
                      >
                        <RefreshCw className="w-4 h-4 mr-2" />
                        RETRY BUILT-IN
                      </Button>
                    )}
                    <Button
                      onClick={() => templateInputRef.current?.click()}
                      disabled={parseTemplateMutation.isPending}
                      className="font-mono "
                      data-testid="button-upload-template"
                    >
                      <FileUp className="w-4 h-4 mr-2" />
                      {parseTemplateMutation.isPending ? "READING..." : "UPLOAD TEMPLATE BANK"}
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4 bg-secondary/50 p-3 rounded-md border border-border">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-xs text-muted-foreground font-mono">TEMPLATE</p>
                    {isDefaultTemplate && (
                      <span className="text-[10px] font-mono uppercase tracking-wide px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/30">
                        Built-in
                      </span>
                    )}
                  </div>
                  <p className="font-medium truncate" data-testid="text-template-name">
                    {templateName}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!isDefaultTemplate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void loadDefaultTemplate()}
                      disabled={defaultTemplateLoading}
                      className="font-mono text-xs"
                      data-testid="button-use-default-template"
                    >
                      <RefreshCw className="w-4 h-4 mr-1" />
                      Use built-in
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => templateInputRef.current?.click()}
                    disabled={parseTemplateMutation.isPending}
                    className="font-mono text-xs"
                    data-testid="button-change-template"
                  >
                    <FileUp className="w-4 h-4 mr-1" />
                    {isDefaultTemplate ? "Upload own" : "Change"}
                  </Button>
                </div>
              </div>

              <div className="space-y-3 max-h-[45vh] overflow-y-auto pr-1">
                {registrationData?.buttons.map((btn, idx) => {
                  const slot = templateData.registrations[idx];
                  if (!slot) return null;
                  const chosen = slotVoices[btn.buttonNumber] ?? {
                    r1: KEEP_TEMPLATE_VOICE,
                    r2: KEEP_TEMPLATE_VOICE,
                    l: KEEP_TEMPLATE_VOICE,
                  };
                  const slotHasPart = (part: "R1" | "R2" | "L") =>
                    slot.parts.some((p) => p.part === part);
                  const partRows: {
                    key: "r1" | "r2" | "l";
                    part: "R1" | "R2" | "L";
                    label: string;
                  }[] = [
                    { key: "r1", part: "R1", label: "Right 1" },
                    { key: "r2", part: "R2", label: "Right 2" },
                    { key: "l", part: "L", label: "Left" },
                  ];
                  return (
                    <div
                      key={btn.buttonNumber}
                      className="p-3 rounded-md border border-border bg-card"
                      data-testid={`row-slot-${btn.buttonNumber}`}
                    >
                      <div className="flex items-center gap-3 mb-3">
                        <Badge variant="outline" className="font-mono shrink-0">
                          BTN {btn.buttonNumber}
                        </Badge>
                        <p className="text-sm font-medium truncate">
                          {btn.sectionName || `Section ${btn.buttonNumber}`}
                        </p>
                      </div>
                      <div className="space-y-2">
                        {partRows.map(({ key, part, label }) => {
                          const options = paletteByPart[part];
                          const available = slotHasPart(part) && options.length > 0;
                          const octave =
                            key === "r2"
                              ? btn.rightHandVoice2.octave
                              : key === "l"
                                ? btn.leftHandVoice.octave
                                : 0;
                          const volume =
                            key === "r2"
                              ? btn.rightHandVoice2.volume
                              : key === "l"
                                ? btn.leftHandVoice.volume
                                : 100;
                          return (
                            <div key={key} className="flex items-center gap-3">
                              <span className="w-16 shrink-0 text-xs font-mono text-muted-foreground">
                                {label}
                              </span>
                              <VoicePicker
                                value={chosen[key] ?? KEEP_TEMPLATE_VOICE}
                                keepValue={KEEP_TEMPLATE_VOICE}
                                options={options}
                                disabled={!available}
                                octave={octave}
                                volume={volume}
                                testId={`select-${key}-${btn.buttonNumber}`}
                                onChange={(value) =>
                                  setSlotVoices((prev) => ({
                                    ...prev,
                                    [btn.buttonNumber]: {
                                      ...(prev[btn.buttonNumber] ?? {
                                        r1: KEEP_TEMPLATE_VOICE,
                                        r2: KEEP_TEMPLATE_VOICE,
                                        l: KEEP_TEMPLATE_VOICE,
                                      }),
                                      [key]: value,
                                    },
                                  }))
                                }
                              />
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3 flex justify-end">
                        <Button
                          variant="secondary"
                          size="sm"
                          className="font-mono text-xs"
                          data-testid={`button-final-${btn.buttonNumber}`}
                          disabled={finalLoading === btn.buttonNumber}
                          onClick={async () => {
                            if (finalPlaying === btn.buttonNumber) {
                              stopPreview();
                              setFinalPlaying(null);
                              return;
                            }
                            const layers = partRows
                              .filter(({ part }) => slotHasPart(part))
                              .map(({ key, part }) => {
                                const sel = chosen[key];
                                const tmpl = slot.parts.find(
                                  (p) => p.part === part,
                                )?.voiceName;
                                const voiceName =
                                  sel && sel !== KEEP_TEMPLATE_VOICE ? sel : tmpl;
                                if (!voiceName) return null;
                                const oct =
                                  key === "r2"
                                    ? btn.rightHandVoice2.octave
                                    : key === "l"
                                      ? btn.leftHandVoice.octave
                                      : 0;
                                const vol =
                                  key === "r2"
                                    ? btn.rightHandVoice2.volume
                                    : key === "l"
                                      ? btn.leftHandVoice.volume
                                      : 100;
                                return { voiceName, octave: oct, volume: vol };
                              })
                              .filter(
                                (l): l is { voiceName: string; octave: number; volume: number } =>
                                  l !== null,
                              );
                            if (layers.length === 0) return;
                            setFinalLoading(btn.buttonNumber);
                            try {
                              const played = await previewLayers(layers);
                              if (played) setFinalPlaying(btn.buttonNumber);
                            } catch {
                              setFinalPlaying(null);
                            } finally {
                              setFinalLoading(null);
                            }
                          }}
                        >
                          {finalLoading === btn.buttonNumber ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                          ) : finalPlaying === btn.buttonNumber ? (
                            <Square className="w-3.5 h-3.5 mr-1.5 fill-current" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5 mr-1.5" />
                          )}
                          {finalPlaying === btn.buttonNumber
                            ? "Stop"
                            : "Listen final mix"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="text-xs text-muted-foreground">
                Voices (right-hand main, layer and left-hand) are matched to your song
                automatically. Styles and effects stay exactly as they are in your
                template. Slots beyond the template's{" "}
                {templateData.registrations.length} are left untouched.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsExportDialogOpen(false)}
              data-testid="button-cancel-export"
            >
              Cancel
            </Button>
            <Button
              onClick={handleRealExport}
              disabled={!templateData || buildTemplateMutation.isPending}
              className=""
              data-testid="button-download-rgt"
            >
              <Download className="w-4 h-4 mr-2" />
              {buildTemplateMutation.isPending ? "BUILDING..." : "DOWNLOAD .RGT"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Main Content Area */}
      <main className="w-full max-w-6xl flex-1 flex flex-col">
        {!uploadedFile && !isAnalyzing && (
          <div 
            className={`flex-1 flex flex-col items-center justify-center border-2 border-dashed rounded-xl transition-all duration-200 p-12 text-center synth-panel ${
              isDragging ? "border-primary bg-primary/5 scale-[1.01]" : "border-border/50 hover:border-primary/30 hover:bg-muted/60"
            }`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            data-testid="dropzone-upload"
          >
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-primary/15 to-primary/5 border border-primary/20 flex items-center justify-center mb-6">
              <Upload className={`w-8 h-8 ${isDragging ? "text-primary animate-bounce" : "text-primary/70"}`} />
            </div>
            <h2 className="text-2xl font-semibold mb-2 tracking-tight">Upload a song to start</h2>
            <p className="text-muted-foreground max-w-md mb-8 leading-relaxed">
              Drop a backing track or reference audio here, or browse for a file. We'll read its tempo, key and sections, then suggest matching styles and voices.
            </p>
            <input 
              type="file" 
              ref={fileInputRef} 
              className="hidden" 
              accept="audio/*"
              onChange={handleFileChange}
              data-testid="input-file"
            />
            <Button size="lg" onClick={() => fileInputRef.current?.click()} className="font-mono ">
              <Music className="w-4 h-4 mr-2" />
              BROWSE AUDIO FILE
            </Button>
          </div>
        )}

        {isAnalyzing && (
          <div className="flex-1 flex flex-col items-center justify-center" data-testid="state-analyzing">
            <div className="relative w-32 h-32 flex items-center justify-center mb-8">
              <div className="absolute inset-0 border-4 border-primary/20 rounded-full animate-ping" style={{ animationDuration: '3s' }}></div>
              <div className="absolute inset-4 border-4 border-accent/40 rounded-full animate-spin" style={{ animationDirection: 'reverse', animationDuration: '4s' }}></div>
              <Activity className="w-12 h-12 text-primary animate-pulse" />
            </div>
            <h3 className="text-xl font-semibold text-foreground mb-2 tracking-tight">Analyzing your song</h3>
            <p className="text-muted-foreground text-sm">Reading tempo, key, and section boundaries…</p>
            <div className="w-64 h-1 bg-secondary mt-8 rounded overflow-hidden">
              <div className="h-full bg-primary animate-in fade-in slide-in-from-left-full duration-1000 repeat-infinite"></div>
            </div>
          </div>
        )}

        {registrationData && (
          <div className="animate-in fade-in slide-in-from-bottom-8 duration-700 w-full" data-testid="dashboard-results">
            <div className="mb-8 flex flex-wrap items-center gap-4 bg-secondary/50 p-4 rounded-lg border border-border">
              <ShieldCheck className="text-accent w-6 h-6 shrink-0" />
              <div className="mr-auto">
                <p className="text-sm text-muted-foreground font-mono">TARGET SONG</p>
                <p className="font-bold text-lg">{registrationData.songTitle}</p>
              </div>
              {(registrationData.tempoBpm ||
                registrationData.musicalKey ||
                registrationData.durationSec) && (
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-sm">
                  {registrationData.tempoBpm ? (
                    <div>
                      <span className="text-muted-foreground">TEMPO </span>
                      <span className="font-bold text-primary">{registrationData.tempoBpm} BPM</span>
                    </div>
                  ) : null}
                  {registrationData.musicalKey ? (
                    <div>
                      <span className="text-muted-foreground">KEY </span>
                      <span className="font-bold text-primary">
                        {registrationData.musicalKey}
                        {registrationData.mode ? ` ${registrationData.mode}` : ""}
                      </span>
                    </div>
                  ) : null}
                  {registrationData.durationSec ? (
                    <div>
                      <span className="text-muted-foreground">LENGTH </span>
                      <span className="font-bold text-primary">
                        {Math.floor(registrationData.durationSec / 60)}:
                        {String(Math.round(registrationData.durationSec % 60)).padStart(2, "0")}
                      </span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            <div
              className={`grid grid-cols-1 md:grid-cols-2 gap-6 ${
                registrationData.buttons.length <= 2
                  ? "lg:grid-cols-2"
                  : registrationData.buttons.length === 3
                    ? "lg:grid-cols-3"
                    : "lg:grid-cols-4"
              }`}
            >
              {registrationData.buttons.map((btn, idx) => (
                <RegistrationCard 
                  key={btn.buttonNumber} 
                  config={btn} 
                  catalog={catalogQuery.data} 
                  onVoiceChange={handleVoiceChange}
                  onLayerVoiceChange={handleLayerVoiceChange}
                  onLayerToggle={handleLayerToggle}
                  onLayerVolumeChange={handleLayerVolumeChange}
                  onLayerOctaveChange={handleLayerOctaveChange}
                  onRightHandVolumeChange={handleRightHandVolumeChange}
                  onRightHandOctaveChange={handleRightHandOctaveChange}
                  onStyleChange={handleStyleChange}
                  onVariationChange={handleVariationChange}
                  onEffectToggle={handleEffectToggle}
                  onAddEffect={handleAddEffect}
                  delayMs={idx * 150}
                />
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

const VARIATIONS = ["A", "B", "C", "D"];

// Compact badge showing whether a voice layer is active.
function LayerBadge({ label, active, title }: { label: string; active: boolean; title: string }) {
  return (
    <span
      title={title}
      aria-label={title}
      data-active={active}
      className={`px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-bold border leading-none transition-colors ${
        active
          ? "bg-accent/20 text-accent border-accent/50"
          : "bg-muted text-muted-foreground/50 border-border"
      }`}
    >
      {label}
    </span>
  );
}

// Subcomponent for the cards
function RegistrationCard({ 
  config, 
  catalog, 
  onVoiceChange,
  onLayerVoiceChange,
  onLayerToggle,
  onLayerVolumeChange,
  onLayerOctaveChange,
  onRightHandVolumeChange,
  onRightHandOctaveChange,
  onStyleChange,
  onVariationChange,
  onEffectToggle,
  onAddEffect,
  delayMs
}: { 
  config: ButtonConfig; 
  catalog?: { voices: CatalogEntry[], styles: CatalogEntry[], effects: EffectEntry[] }; 
  onVoiceChange: (btn: number, voice: string) => void;
  onLayerVoiceChange: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", voice: string) => void;
  onLayerToggle: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", enabled: boolean) => void;
  onLayerVolumeChange: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", volume: number) => void;
  onLayerOctaveChange: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", octave: number) => void;
  onRightHandVolumeChange: (btn: number, volume: number) => void;
  onRightHandOctaveChange: (btn: number, octave: number) => void;
  onStyleChange: (btn: number, style: string) => void;
  onVariationChange: (btn: number, variation: string) => void;
  onEffectToggle: (btn: number, effect: string) => void;
  onAddEffect: (btn: number, effect: string) => void;
  delayMs: number;
}) {
  const [newEffect, setNewEffect] = useState("");

  const submitNewEffect = () => {
    onAddEffect(config.buttonNumber, newEffect);
    setNewEffect("");
  };

  // Group the curated effects catalog by type (Reverb / Chorus / DSP / ...),
  // preserving the order categories first appear in the catalog.
  const effectGroups = useMemo(() => {
    const groups = new Map<string, EffectEntry[]>();
    (catalog?.effects ?? []).forEach((fx) => {
      const list = groups.get(fx.category) ?? [];
      list.push(fx);
      groups.set(fx.category, list);
    });
    return Array.from(groups.entries());
  }, [catalog?.effects]);

  // Curated effect names, so we can tell which active effects are custom (free-text).
  const catalogEffectNames = useMemo(
    () => new Set((catalog?.effects ?? []).map((fx) => fx.name)),
    [catalog?.effects]
  );

  // Strip the "Type: " prefix for a cleaner label under its group heading.
  const shortLabel = (name: string) => {
    const idx = name.indexOf(": ");
    return idx === -1 ? name : name.slice(idx + 2);
  };

  return (
    <Card 
      className="synth-panel border-border relative overflow-hidden group hover:border-primary/50 transition-colors animate-in fade-in zoom-in-95 fill-mode-both"
      style={{ animationDelay: `${delayMs}ms`, animationDuration: '500ms' }}
      data-testid={`card-button-${config.buttonNumber}`}
    >
      {/* Active Indicator Top Bar */}
      <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-primary/50 to-primary opacity-50 group-hover:opacity-100 transition-opacity"></div>
      
      <CardHeader className="pb-2 pt-6 relative">
        <div className="absolute top-4 right-4 text-6xl font-black font-mono text-foreground/[0.06] select-none pointer-events-none">
          {config.buttonNumber}
        </div>
        <CardTitle className="flex items-center justify-between gap-2 z-10 relative">
          <span className="text-sm font-mono text-muted-foreground">REG MEMORY {config.buttonNumber}</span>
          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Active voice layers"
            data-testid={`layer-summary-${config.buttonNumber}`}
          >
            <LayerBadge label="R1" active title="Right 1 voice (always on)" />
            <LayerBadge
              label="R2"
              active={config.rightHandVoice2.enabled}
              title={`Right 2 voice ${config.rightHandVoice2.enabled ? "active" : "off"}`}
            />
            <LayerBadge
              label="L"
              active={config.leftHandVoice.enabled}
              title={`Left voice ${config.leftHandVoice.enabled ? "active" : "off"}`}
            />
          </div>
        </CardTitle>
        <div className="mt-2 z-10 relative">
          <h3 className="text-2xl font-bold uppercase tracking-wide text-foreground">{config.sectionName}</h3>
        </div>
      </CardHeader>
      <CardContent className="space-y-6 relative z-10">
        
        {/* Style + Variation */}
        <div className="space-y-2 p-3 rounded bg-muted border border-border">
          <span className="text-xs font-mono text-muted-foreground">STYLE</span>
          <Select 
            value={config.style.name} 
            onValueChange={(val) => onStyleChange(config.buttonNumber, val)}
          >
            <SelectTrigger className="w-full bg-muted border-border font-medium font-mono text-sm h-9 focus:ring-primary" data-testid={`select-style-${config.buttonNumber}`}>
              <SelectValue placeholder="Select Style" />
            </SelectTrigger>
            <SelectContent className="max-h-[300px]">
              {catalog?.styles.map(style => (
                <SelectItem key={style.name} value={style.name} className="font-mono text-sm">
                  {style.name} <span className="text-muted-foreground ml-2 text-xs">({style.category})</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-mono text-muted-foreground">VARIATION</span>
            <div className="flex gap-1" role="group" aria-label="Style variation">
              {VARIATIONS.map(v => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onVariationChange(config.buttonNumber, v)}
                  aria-pressed={config.variation === v}
                  data-testid={`variation-${config.buttonNumber}-${v}`}
                  className={`w-7 h-7 rounded text-xs font-mono font-bold border transition-colors ${
                    config.variation === v
                      ? "bg-primary/20 text-primary border-primary/40"
                      : "bg-muted text-muted-foreground border-border hover:border-primary/30"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Voice Layers */}
        <div className="space-y-3">
          {/* Right 1 — always on */}
          <div className="space-y-1.5">
            <span className="text-xs font-mono text-accent">RIGHT 1 VOICE</span>
            <Select 
              value={config.rightHandVoice.name} 
              onValueChange={(val) => onVoiceChange(config.buttonNumber, val)}
            >
              <SelectTrigger className="w-full bg-muted border-border font-medium font-mono text-sm h-10 focus:ring-accent" data-testid={`select-voice-${config.buttonNumber}`}>
                <SelectValue placeholder="Select Voice" />
              </SelectTrigger>
              <SelectContent className="max-h-[300px]">
                {catalog?.voices.map(voice => (
                  <SelectItem key={voice.name} value={voice.name} className="font-mono text-sm">
                    {voice.name} <span className="text-muted-foreground ml-2 text-xs">({voice.category})</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <VoiceLevelControls
              idPrefix={`right1-${config.buttonNumber}`}
              volume={config.rightHandVolume}
              octave={config.rightHandOctave}
              onVolumeChange={(v) => onRightHandVolumeChange(config.buttonNumber, v)}
              onOctaveChange={(o) => onRightHandOctaveChange(config.buttonNumber, o)}
            />
          </div>

          {/* Right 2 — optional layer */}
          <VoiceLayerControl
            buttonNumber={config.buttonNumber}
            layerKey="rightHandVoice2"
            label="RIGHT 2 VOICE"
            layer={config.rightHandVoice2}
            catalog={catalog}
            onLayerVoiceChange={onLayerVoiceChange}
            onLayerToggle={onLayerToggle}
            onLayerVolumeChange={onLayerVolumeChange}
            onLayerOctaveChange={onLayerOctaveChange}
          />

          {/* Left — optional layer */}
          <VoiceLayerControl
            buttonNumber={config.buttonNumber}
            layerKey="leftHandVoice"
            label="LEFT VOICE"
            layer={config.leftHandVoice}
            catalog={catalog}
            onLayerVoiceChange={onLayerVoiceChange}
            onLayerToggle={onLayerToggle}
            onLayerVolumeChange={onLayerVolumeChange}
            onLayerOctaveChange={onLayerOctaveChange}
          />
        </div>

        {/* DSP Effects */}
        <div className="space-y-2 pt-2 border-t border-border/50">
          <span className="text-xs font-mono text-muted-foreground flex items-center gap-1">
            <Cpu className="w-3 h-3" /> ACTIVE DSP
          </span>
          <div className="flex flex-wrap gap-1.5" data-testid={`effects-${config.buttonNumber}`}>
            {config.effects.length === 0 && (
              <span className="text-xs font-mono text-muted-foreground/60 italic">No effects active</span>
            )}
            {config.effects.map(fx => (
              <Badge key={fx} variant="secondary" className="bg-secondary/80 text-xs font-mono px-1.5 py-0.5 rounded-sm flex items-center gap-1">
                {fx}
                <button
                  type="button"
                  onClick={() => onEffectToggle(config.buttonNumber, fx)}
                  aria-label={`Remove ${fx}`}
                  data-testid={`effect-remove-${config.buttonNumber}-${fx}`}
                  className="hover:text-destructive transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </Badge>
            ))}
          </div>

          {/* Curated effects catalog, grouped by type */}
          {effectGroups.length > 0 && (
            <div className="space-y-2 pt-1" data-testid={`effects-catalog-${config.buttonNumber}`}>
              {effectGroups.map(([category, items]) => (
                <div key={category} className="space-y-1">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground/70">
                    {category}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {items.map(fx => {
                      const active = config.effects.includes(fx.name);
                      return (
                        <button
                          key={fx.name}
                          type="button"
                          onClick={() => onEffectToggle(config.buttonNumber, fx.name)}
                          aria-pressed={active}
                          data-testid={`effect-toggle-${config.buttonNumber}-${fx.name}`}
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded-sm border transition-colors flex items-center gap-1 ${
                            active
                              ? "bg-primary/20 text-primary border-primary/40"
                              : "border-dashed border-border text-muted-foreground/70 hover:text-foreground hover:border-primary/40"
                          }`}
                        >
                          {active ? <X className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                          {shortLabel(fx.name)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add a custom effect (fallback for anything not in the catalog) */}
          <div className="flex items-center gap-1.5 pt-1">
            <Input
              value={newEffect}
              onChange={(e) => setNewEffect(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitNewEffect();
                }
              }}
              placeholder="Add custom effect..."
              data-testid={`effect-input-${config.buttonNumber}`}
              className="h-8 bg-muted border-border font-mono text-xs"
            />
            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={submitNewEffect}
              disabled={!newEffect.trim()}
              aria-label="Add effect"
              data-testid={`effect-add-custom-${config.buttonNumber}`}
              className="h-8 w-8 shrink-0"
            >
              <Plus className="w-4 h-4" />
            </Button>
          </div>
        </div>

      </CardContent>
    </Card>
  );
}

// Optional voice layer (Right 2 / Left) with an enable toggle and voice picker.
function VoiceLayerControl({
  buttonNumber,
  layerKey,
  label,
  layer,
  catalog,
  onLayerVoiceChange,
  onLayerToggle,
  onLayerVolumeChange,
  onLayerOctaveChange,
}: {
  buttonNumber: number;
  layerKey: "rightHandVoice2" | "leftHandVoice";
  label: string;
  layer: VoiceLayer;
  catalog?: { voices: CatalogEntry[]; styles: CatalogEntry[]; effects: EffectEntry[] };
  onLayerVoiceChange: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", voice: string) => void;
  onLayerToggle: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", enabled: boolean) => void;
  onLayerVolumeChange: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", volume: number) => void;
  onLayerOctaveChange: (btn: number, layer: "rightHandVoice2" | "leftHandVoice", octave: number) => void;
}) {
  return (
    <div className={`space-y-1.5 transition-opacity ${layer.enabled ? "opacity-100" : "opacity-50"}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-mono text-accent">{label}</span>
        <button
          type="button"
          role="switch"
          aria-checked={layer.enabled}
          aria-label={`Toggle ${label}`}
          onClick={() => onLayerToggle(buttonNumber, layerKey, !layer.enabled)}
          data-testid={`layer-toggle-${layerKey}-${buttonNumber}`}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
            layer.enabled
              ? "bg-accent/30 border-accent/50"
              : "bg-muted border-border"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
              layer.enabled ? "translate-x-4 bg-accent" : "translate-x-0.5 bg-muted-foreground"
            }`}
          />
        </button>
      </div>
      <Select
        value={layer.voice.name}
        onValueChange={(val) => onLayerVoiceChange(buttonNumber, layerKey, val)}
        disabled={!layer.enabled}
      >
        <SelectTrigger
          className="w-full bg-muted border-border font-medium font-mono text-sm h-10 focus:ring-accent disabled:cursor-not-allowed"
          data-testid={`select-layer-${layerKey}-${buttonNumber}`}
        >
          <SelectValue placeholder="Select Voice" />
        </SelectTrigger>
        <SelectContent className="max-h-[300px]">
          {catalog?.voices.map(voice => (
            <SelectItem key={voice.name} value={voice.name} className="font-mono text-sm">
              {voice.name} <span className="text-muted-foreground ml-2 text-xs">({voice.category})</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <VoiceLevelControls
        idPrefix={`${layerKey}-${buttonNumber}`}
        volume={layer.volume}
        octave={layer.octave}
        disabled={!layer.enabled}
        onVolumeChange={(v) => onLayerVolumeChange(buttonNumber, layerKey, v)}
        onOctaveChange={(o) => onLayerOctaveChange(buttonNumber, layerKey, o)}
      />
    </div>
  );
}

const OCTAVE_MIN = -2;
const OCTAVE_MAX = 2;

// Per-voice volume (0-127 MIDI) and octave shift (-2..+2) controls shared by
// the always-on Right 1 voice and the optional Right 2 / Left layers.
function VoiceLevelControls({
  idPrefix,
  volume,
  octave,
  disabled = false,
  onVolumeChange,
  onOctaveChange,
}: {
  idPrefix: string;
  volume: number;
  octave: number;
  disabled?: boolean;
  onVolumeChange: (volume: number) => void;
  onOctaveChange: (octave: number) => void;
}) {
  const safeVolume = Number.isFinite(volume) ? volume : 100;
  const safeOctave = Number.isFinite(octave) ? octave : 0;
  const octaveLabel = safeOctave > 0 ? `+${safeOctave}` : `${safeOctave}`;

  return (
    <div className={`flex items-center gap-3 pt-0.5 ${disabled ? "opacity-60" : ""}`}>
      <div className="flex-1 space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-mono text-muted-foreground">VOL</span>
          <span className="text-[10px] font-mono text-foreground tabular-nums" data-testid={`volume-value-${idPrefix}`}>
            {safeVolume}
          </span>
        </div>
        <Slider
          min={0}
          max={127}
          step={1}
          value={[safeVolume]}
          disabled={disabled}
          onValueChange={(vals) => onVolumeChange(vals[0])}
          aria-label="Volume"
          data-testid={`volume-slider-${idPrefix}`}
        />
      </div>
      <div className="space-y-1">
        <span className="text-[10px] font-mono text-muted-foreground block text-center">OCT</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={disabled || safeOctave <= OCTAVE_MIN}
            onClick={() => onOctaveChange(safeOctave - 1)}
            aria-label="Octave down"
            data-testid={`octave-down-${idPrefix}`}
            className="h-6 w-6 rounded border border-border bg-muted text-sm font-mono text-muted-foreground hover:border-accent/40 hover:text-accent disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
          >
            −
          </button>
          <span
            className="w-7 text-center text-xs font-mono font-bold text-foreground tabular-nums"
            data-testid={`octave-value-${idPrefix}`}
          >
            {octaveLabel}
          </span>
          <button
            type="button"
            disabled={disabled || safeOctave >= OCTAVE_MAX}
            onClick={() => onOctaveChange(safeOctave + 1)}
            aria-label="Octave up"
            data-testid={`octave-up-${idPrefix}`}
            className="h-6 w-6 rounded border border-border bg-muted text-sm font-mono text-muted-foreground hover:border-accent/40 hover:text-accent disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
