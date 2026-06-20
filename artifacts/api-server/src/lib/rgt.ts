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

export interface Catalog {
  voices: CatalogEntry[];
  styles: CatalogEntry[];
}

interface MockSection {
  buttonNumber: number;
  name: string;
  energy: number;
}

interface MockSong {
  songTitle: string;
  sections: MockSection[];
}

let catalogCache: Catalog | null = null;
let mockSongCache: MockSong | null = null;

export function getCatalog(): Catalog {
  if (!catalogCache) {
    const raw = readFileSync(path.join(dataDir, "yamaha_catalog.json"), "utf-8");
    catalogCache = JSON.parse(raw) as Catalog;
  }
  return catalogCache;
}

function getMockSong(): MockSong {
  if (!mockSongCache) {
    const raw = readFileSync(path.join(dataDir, "mock_song.json"), "utf-8");
    mockSongCache = JSON.parse(raw) as MockSong;
  }
  return mockSongCache;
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

interface VoiceLayerRule {
  voiceName: string;
  enabled: boolean;
}

interface MappingRule {
  section: string;
  styleName: string;
  variation: "A" | "B" | "C" | "D";
  voiceName: string;
  rightHandVoice2: VoiceLayerRule;
  leftHandVoice: VoiceLayerRule;
  effects: string[];
}

// Translates each detected song section into a Yamaha Registration button config.
// Variation A-D escalates with section energy; voice/style/DSP are chosen to suit
// the musical role of the section. Right 1 is always on; Right 2 and Left are
// optional layers with sensible default voices the performer can toggle.
const MAPPING_RULES: Record<string, MappingRule> = {
  Intro: {
    section: "Intro",
    styleName: "EpicBallad",
    variation: "A",
    voiceName: "Live! Concert Grand",
    rightHandVoice2: { voiceName: "Concert Strings", enabled: false },
    leftHandVoice: { voiceName: "Warm Pad", enabled: true },
    effects: ["Reverb: Concert Hall", "DSP: Soft EQ"],
  },
  Verse: {
    section: "Verse",
    styleName: "Cool8Beat",
    variation: "B",
    voiceName: "Stage E.Piano",
    rightHandVoice2: { voiceName: "Warm Pad", enabled: false },
    leftHandVoice: { voiceName: "Jazz Organ", enabled: false },
    effects: ["Chorus: Symphonic", "Reverb: Room"],
  },
  Chorus: {
    section: "Chorus",
    styleName: "PowerRock",
    variation: "C",
    voiceName: "Power Brass",
    rightHandVoice2: { voiceName: "Live! Strings", enabled: true },
    leftHandVoice: { voiceName: "Gospel Organ", enabled: false },
    effects: ["DSP: Compressor", "Reverb: Large Hall", "Harmony: On"],
  },
  Solo: {
    section: "Solo",
    styleName: "BigBandFast",
    variation: "D",
    voiceName: "Cool! Distortion Lead",
    rightHandVoice2: { voiceName: "Sweep Pad", enabled: false },
    leftHandVoice: { voiceName: "Cool! Rotor Organ", enabled: false },
    effects: ["DSP: Amp Simulator", "Delay: Tempo Sync", "Reverb: Plate"],
  },
};

export interface VoiceLayer {
  voice: CatalogEntry;
  enabled: boolean;
}

export interface ButtonConfig {
  buttonNumber: number;
  sectionName: string;
  energy: number;
  style: CatalogEntry;
  variation: string;
  rightHandVoice: CatalogEntry;
  rightHandVoice2: VoiceLayer;
  leftHandVoice: VoiceLayer;
  effects: string[];
}

export interface RegistrationResult {
  songTitle: string;
  sourceFilename: string;
  buttons: ButtonConfig[];
}

function deriveSongTitle(filename: string): string {
  const base = filename.replace(/\.[^./\\]+$/, "");
  const cleaned = base.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return getMockSong().songTitle;
  }
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function buildRegistration(filename: string): RegistrationResult {
  const catalog = getCatalog();
  const song = getMockSong();

  const buttons: ButtonConfig[] = song.sections.map((section) => {
    const rule = MAPPING_RULES[section.name];
    if (!rule) {
      throw new Error(`No mapping rule for section: ${section.name}`);
    }
    return {
      buttonNumber: section.buttonNumber,
      sectionName: section.name,
      energy: section.energy,
      style: findStyle(catalog, rule.styleName),
      variation: rule.variation,
      rightHandVoice: findVoice(catalog, rule.voiceName),
      rightHandVoice2: {
        voice: findVoice(catalog, rule.rightHandVoice2.voiceName),
        enabled: rule.rightHandVoice2.enabled,
      },
      leftHandVoice: {
        voice: findVoice(catalog, rule.leftHandVoice.voiceName),
        enabled: rule.leftHandVoice.enabled,
      },
      effects: rule.effects,
    };
  });

  return {
    songTitle: deriveSongTitle(filename),
    sourceFilename: filename,
    buttons,
  };
}
