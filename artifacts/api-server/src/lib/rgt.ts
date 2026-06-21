import { readFileSync } from "node:fs";
import path from "node:path";

const workspaceRoot = process.cwd().endsWith(path.join("artifacts", "api-server"))
  ? path.resolve(process.cwd(), "../..")
  : process.cwd();

const dataDir = path.resolve(workspaceRoot, "artifacts/api-server/src/data");

export interface CatalogEntry {
  name: string;
  category: string;
  msb: number;
  lsb: number;
  pc: number;
}

export interface EffectEntry {
  name: string;
  category: string;
}

export interface Catalog {
  voices: CatalogEntry[];
  styles: CatalogEntry[];
  effects: EffectEntry[];
}

let catalogCache: Catalog | null = null;

export function getCatalog(): Catalog {
  if (!catalogCache) {
    const raw = readFileSync(path.join(dataDir, "yamaha_catalog.json"), "utf-8");
    catalogCache = JSON.parse(raw) as Catalog;
  }
  return catalogCache;
}

// The genuine, clean registration bank bundled with the app. Used as the
// default export template so users don't have to upload their own each time.
export const DEFAULT_TEMPLATE_FILENAME = "RGT-Automator-Default.rgt";

let defaultTemplateCache: Buffer | null = null;

export function getDefaultTemplateBuffer(): Buffer {
  if (!defaultTemplateCache) {
    defaultTemplateCache = readFileSync(path.join(dataDir, "default_template.rgt"));
  }
  return defaultTemplateCache;
}

function findVoice(catalog: Catalog, name: string): CatalogEntry {
  const match = catalog.voices.find((v) => v.name === name);
  if (!match) {
    throw new Error(`Voice not found in catalog: ${name}`);
  }
  return match;
}

function findStyle(catalog: Catalog, name: string): CatalogEntry {
  const match = catalog.styles.find((s) => s.name === name);
  if (!match) {
    throw new Error(`Style not found in catalog: ${name}`);
  }
  return match;
}

// ---------------------------------------------------------------------------
// Input: real measured features extracted from the uploaded audio (client-side
// via the Web Audio API). The backend's job is the musical translation —
// turning measured energy/brightness/tempo/key into concrete Yamaha settings.
// ---------------------------------------------------------------------------

export interface AnalyzedSection {
  startSec: number;
  durationSec: number;
  energy: number; // 0-100
  brightness: number; // 0-100
  dynamics: number; // 0-100
}

export interface AudioAnalysis {
  filename: string;
  durationSec: number;
  tempoBpm: number;
  musicalKey: string;
  mode: string;
  sections: AnalyzedSection[];
}

export interface VoiceLayer {
  voice: CatalogEntry;
  enabled: boolean;
  volume: number;
  octave: number;
}

export interface ButtonConfig {
  buttonNumber: number;
  sectionName: string;
  energy: number;
  brightness: number;
  startSec: number;
  durationSec: number;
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
  tempoBpm: number;
  musicalKey: string;
  mode: string;
  durationSec: number;
  buttons: ButtonConfig[];
}

type EnergyClass = "low" | "mid" | "high" | "peak";

function energyClass(energy: number): EnergyClass {
  if (energy < 28) return "low";
  if (energy < 52) return "mid";
  if (energy < 76) return "high";
  return "peak";
}

// Section label ladders for each supported section count (2-8). Each ladder is
// ordered from lowest to highest energy, so once sections are ranked by energy
// the calmest part becomes the "Intro" and the loudest the "Finale"/"Climax".
const SECTION_LABELS: Record<number, string[]> = {
  2: ["Verse", "Chorus"],
  3: ["Intro", "Verse", "Chorus"],
  4: ["Intro", "Verse", "Chorus", "Solo"],
  5: ["Intro", "Verse", "Bridge", "Chorus", "Solo"],
  6: ["Intro", "Verse", "Bridge", "Chorus", "Solo", "Finale"],
  7: ["Intro", "Verse", "Pre-Chorus", "Bridge", "Chorus", "Solo", "Finale"],
  8: ["Intro", "Verse", "Pre-Chorus", "Bridge", "Chorus", "Solo", "Climax", "Finale"],
};

// Section roles are inferred from each section's energy *rank* within the song,
// not from its absolute value — so a quiet song and a loud song are both
// described relative to their own dynamics. Works for any section count 2-8.
function sectionNames(energies: number[]): string[] {
  const order = energies
    .map((energy, index) => ({ energy, index }))
    .sort((a, b) => a.energy - b.energy);

  const names = new Array<string>(energies.length);

  const ladder = SECTION_LABELS[energies.length];
  if (ladder) {
    order.forEach((item, rank) => {
      names[item.index] = ladder[rank];
    });
    return names;
  }

  // Fallback for any unexpected section count: name by absolute energy class.
  const classLabel: Record<EnergyClass, string> = {
    low: "Intro",
    mid: "Verse",
    high: "Chorus",
    peak: "Solo",
  };
  energies.forEach((energy, index) => {
    names[index] = classLabel[energyClass(energy)];
  });
  return names;
}

function styleFor(cls: EnergyClass, tempo: number): string {
  // A slow tempo pulls non-peak sections toward a ballad feel regardless of
  // their energy class.
  if (tempo < 75 && cls !== "peak") {
    return cls === "low" ? "EpicBallad" : "PianoBallad";
  }
  switch (cls) {
    case "low":
      return "EpicBallad";
    case "mid":
      return tempo > 120 ? "PartyPop" : "Cool8Beat";
    case "high":
      return "PowerRock";
    case "peak":
      return tempo > 150 ? "BigBandFast" : "PowerRock";
  }
}

function variationFor(cls: EnergyClass): "A" | "B" | "C" | "D" {
  switch (cls) {
    case "low":
      return "A";
    case "mid":
      return "B";
    case "high":
      return "C";
    case "peak":
      return "D";
  }
}

function rightHandVoiceFor(cls: EnergyClass, brightness: number): string {
  switch (cls) {
    case "peak":
      return "Cool! Distortion Lead";
    case "high":
      return brightness > 55 ? "Power Brass" : "Cool! Overdrive Guitar";
    case "mid":
      return brightness > 55 ? "Stage E.Piano" : "Suitcase E.Piano";
    case "low":
      return brightness > 55 ? "Live! Pop Grand" : "Live! Concert Grand";
  }
}

function effectsFor(
  cls: EnergyClass,
  brightness: number,
  mode: string,
  tempo: number,
): string[] {
  const effects: string[] = [];

  const reverb: Record<EnergyClass, string> = {
    low: "Reverb: Concert Hall",
    mid: "Reverb: Room",
    high: "Reverb: Large Hall",
    peak: "Reverb: Plate",
  };
  effects.push(reverb[cls]);

  if (cls === "high" || cls === "peak") {
    effects.push("DSP: Compressor");
  }
  if (cls === "peak") {
    effects.push("DSP: Amp Simulator");
  }
  if (brightness > 65) {
    effects.push("Delay: Tempo Sync");
  }
  if (cls === "high") {
    effects.push("Harmony: On");
  }
  if (mode === "minor" && (cls === "low" || cls === "mid")) {
    effects.push("DSP: Soft EQ");
  }
  if (tempo >= 150 && (cls === "high" || cls === "peak")) {
    effects.push("DSP: Overdrive");
  }

  return effects;
}

// Right 1 is always on; its level rises with the section's energy class.
function rightHandLevelFor(cls: EnergyClass): { volume: number; octave: number } {
  const volume: Record<EnergyClass, number> = {
    low: 100,
    mid: 100,
    high: 110,
    peak: 115,
  };
  return { volume: volume[cls], octave: 0 };
}

function rightLayerFor(catalog: Catalog, cls: EnergyClass): VoiceLayer {
  const enabled = cls === "high" || cls === "peak";
  const voiceName = cls === "peak" ? "Sweep Pad" : "Live! Strings";
  const volume = cls === "peak" ? 85 : cls === "high" ? 95 : 80;
  const octave = cls === "high" ? 1 : 0;
  return { voice: findVoice(catalog, voiceName), enabled, volume, octave };
}

function leftLayerFor(catalog: Catalog, cls: EnergyClass): VoiceLayer {
  const enabled = cls === "low" || cls === "mid";
  const voiceName = cls === "low" ? "Warm Pad" : "Jazz Organ";
  const volume: Record<EnergyClass, number> = {
    low: 75,
    mid: 80,
    high: 90,
    peak: 85,
  };
  // Left-hand voices sit in the bass register, shifted down an octave.
  return { voice: findVoice(catalog, voiceName), enabled, volume: volume[cls], octave: -1 };
}

function deriveSongTitle(filename: string): string {
  const base = filename.replace(/\.[^./\\]+$/, "");
  const cleaned = base.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "Untitled Performance";
  }
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
}

// The PSR-SX900 exposes 8 registration buttons per bank, so we never emit more.
const MAX_REGISTRATION_BUTTONS = 8;

export function buildRegistration(analysis: AudioAnalysis): RegistrationResult {
  const catalog = getCatalog();
  const tempo = Math.round(analysis.tempoBpm);
  const mode = analysis.mode;

  // Clamp to the hardware's 8 buttons; analysis may, in theory, yield more.
  const sections = analysis.sections.slice(0, MAX_REGISTRATION_BUTTONS);
  const names = sectionNames(sections.map((s) => s.energy));

  const buttons: ButtonConfig[] = sections.map((section, index) => {
    const cls = energyClass(section.energy);
    const rightLevel = rightHandLevelFor(cls);
    return {
      buttonNumber: index + 1,
      sectionName: names[index],
      energy: Math.round(section.energy),
      brightness: Math.round(section.brightness),
      startSec: section.startSec,
      durationSec: section.durationSec,
      style: findStyle(catalog, styleFor(cls, tempo)),
      variation: variationFor(cls),
      rightHandVoice: findVoice(
        catalog,
        rightHandVoiceFor(cls, section.brightness),
      ),
      rightHandVolume: rightLevel.volume,
      rightHandOctave: rightLevel.octave,
      rightHandVoice2: rightLayerFor(catalog, cls),
      leftHandVoice: leftLayerFor(catalog, cls),
      effects: effectsFor(cls, section.brightness, mode, tempo),
    };
  });

  return {
    songTitle: deriveSongTitle(analysis.filename),
    sourceFilename: analysis.filename,
    tempoBpm: tempo,
    musicalKey: analysis.musicalKey,
    mode,
    durationSec: analysis.durationSec,
    buttons,
  };
}
