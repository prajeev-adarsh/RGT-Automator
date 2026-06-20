import { Soundfont } from "smplr";

export type VoiceCategory =
  | "Piano"
  | "E.Piano"
  | "Organ"
  | "Strings"
  | "Brass"
  | "Sax"
  | "Guitar"
  | "Synth Lead"
  | "Synth Pad"
  | "Accordion"
  | "Choir"
  | "Wind"
  | "Mallet"
  | "Bass";

const GM_INSTRUMENT: Record<VoiceCategory, string> = {
  Piano: "acoustic_grand_piano",
  "E.Piano": "electric_piano_1",
  Organ: "drawbar_organ",
  Strings: "string_ensemble_1",
  Brass: "brass_section",
  Sax: "alto_sax",
  Guitar: "acoustic_guitar_steel",
  "Synth Lead": "lead_2_sawtooth",
  "Synth Pad": "pad_2_warm",
  Accordion: "accordion",
  Choir: "choir_aahs",
  Wind: "flute",
  Mallet: "glockenspiel",
  Bass: "acoustic_bass",
};

const SUSTAINED: ReadonlySet<VoiceCategory> = new Set<VoiceCategory>([
  "Strings",
  "Organ",
  "Brass",
  "Sax",
  "Synth Pad",
  "Choir",
  "Wind",
  "Accordion",
]);

const KEYWORD_RULES: { match: RegExp; category: VoiceCategory }[] = [
  { match: /(rhodes|suitcase|wurli|wurlitzer|dyno|galaxy|e\.?\s*piano|elec.*piano|ep\b)/i, category: "E.Piano" },
  { match: /(grand|piano|upright|klavier)/i, category: "Piano" },
  { match: /(organ|drawbar|hammond|b3|tonewheel|leslie)/i, category: "Organ" },
  { match: /(string|strings|spiccato|orchestr|violin|viola|cello|romance|symphon|pizz)/i, category: "Strings" },
  { match: /(brass|trumpet|trombone|\bhorn\b|tuba|cornet|flugel)/i, category: "Brass" },
  { match: /(\bsax\b|tenor|\balto\b|soprano|baritone)/i, category: "Sax" },
  { match: /(accordion|bandoneon|musette|tango|harmonica)/i, category: "Accordion" },
  { match: /(choir|\bvox\b|voices?|\baah|\booh|gospel)/i, category: "Choir" },
  { match: /(flute|\bpan\b|whistle|recorder|nadaswaram|shakuhachi|clarinet|oboe|bassoon|\bpipe\b)/i, category: "Wind" },
  { match: /(bell|glocken|celesta|celeste|vibraphone|vibes|marimba|mallet|kalimba|music\s*box)/i, category: "Mallet" },
  { match: /(\bbass\b|fingered|slap|fretless|upright\s*bass)/i, category: "Bass" },
  { match: /(guitar|nylon|steel|strat|telecaster|les\s*paul|jazz\s*gt|clean\s*gt|distortion)/i, category: "Guitar" },
  { match: /(pad|atmosphere|ambient|warm|sweep|halo|aura|heaven|new\s*age|texture)/i, category: "Synth Pad" },
  { match: /(lead|\bsaw\b|square|\bsynth\b|dance|edm|trance|super\s*saw)/i, category: "Synth Lead" },
];

/** Infer a playable instrument category from a Yamaha voice name. */
export function inferCategory(voiceName: string): VoiceCategory {
  const name = voiceName.replace(/\.[A-Za-z]\d+\.[a-z]+$/i, "");
  for (const rule of KEYWORD_RULES) {
    if (rule.match.test(name)) return rule.category;
  }
  return "Piano";
}

/** Map a catalog category string to one of our playable categories. */
export function normalizeCategory(category: string): VoiceCategory {
  const c = category.trim().toLowerCase();
  if (c.startsWith("e.piano") || c.startsWith("e piano") || c.includes("electric pi")) return "E.Piano";
  if (c.startsWith("piano")) return "Piano";
  if (c.startsWith("organ")) return "Organ";
  if (c.startsWith("string")) return "Strings";
  if (c.startsWith("brass")) return "Brass";
  if (c.startsWith("sax")) return "Sax";
  if (c.startsWith("guitar")) return "Guitar";
  if (c.includes("pad")) return "Synth Pad";
  if (c.includes("lead")) return "Synth Lead";
  if (c.includes("accordion")) return "Accordion";
  if (c.includes("choir")) return "Choir";
  if (c.includes("flute") || c.includes("wind") || c.includes("pipe")) return "Wind";
  if (c.includes("bass")) return "Bass";
  return "Piano";
}

let audioCtx: AudioContext | null = null;
const instrumentCache = new Map<string, Promise<Soundfont>>();
let activeStops: Array<() => void> = [];
let pruneTimer: ReturnType<typeof setTimeout> | null = null;
// Monotonic token: only the most recent preview request may schedule audio
// or report success. Stale async completions (slow instrument loads, rapid
// clicks) are ignored.
let requestToken = 0;
const stopListeners = new Set<() => void>();

function getCtx(): AudioContext {
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    audioCtx = new Ctor();
  }
  return audioCtx;
}

function loadInstrument(category: VoiceCategory): Promise<Soundfont> {
  const gm = GM_INSTRUMENT[category];
  let pending = instrumentCache.get(gm);
  if (!pending) {
    const inst = new Soundfont(getCtx(), { instrument: gm });
    pending = inst.load.then(() => inst);
    instrumentCache.set(gm, pending);
  }
  return pending;
}

/**
 * Subscribe to "playback stopped/superseded" events. UI controls use this to
 * clear their own play/stop indicator when another control takes over.
 * Returns an unsubscribe function.
 */
export function subscribeStop(listener: () => void): () => void {
  stopListeners.add(listener);
  return () => stopListeners.delete(listener);
}

function notifyStopped(): void {
  for (const l of stopListeners) {
    try {
      l();
    } catch {
      /* noop */
    }
  }
}

/** Stop everything currently sounding and notify subscribers. */
export function stopPreview(): void {
  // Invalidate any in-flight preview request so a slow instrument load that
  // resolves after a manual stop/close can no longer schedule audio.
  requestToken++;
  if (pruneTimer) {
    clearTimeout(pruneTimer);
    pruneTimer = null;
  }
  for (const stop of activeStops) {
    try {
      stop();
    } catch {
      /* noop */
    }
  }
  activeStops = [];
  notifyStopped();
}

/** Drop stale stop handles once a preview has finished sounding. */
function scheduleAutoPrune(token: number, afterSec: number): void {
  if (pruneTimer) clearTimeout(pruneTimer);
  pruneTimer = setTimeout(
    () => {
      if (token === requestToken) {
        activeStops = [];
        pruneTimer = null;
      }
    },
    afterSec * 1000 + 400,
  );
}

function velocityFromVolume(volume: number): number {
  return Math.max(30, Math.min(127, Math.round(volume)));
}

interface PlaySpec {
  category: VoiceCategory;
  /** Octave offset relative to the default register (e.g. -1 for left hand). */
  octave?: number;
  /** MIDI-ish volume 0-127. */
  volume?: number;
}

function playSpecs(
  inst: Soundfont,
  spec: PlaySpec,
  startAt: number,
  asLayer: boolean,
): void {
  const root = 60 + (spec.octave ?? 0) * 12; // C4 = 60
  const velocity = velocityFromVolume(spec.volume ?? 100);
  const sustained = SUSTAINED.has(spec.category);
  const chord = [0, 4, 7, 12];

  if (asLayer) {
    // Final blend: everyone plays the chord together so layers stack.
    for (const semi of chord) {
      activeStops.push(
        inst.start({
          note: root + semi,
          time: startAt,
          duration: 2.4,
          velocity,
        }),
      );
    }
    return;
  }

  if (sustained) {
    // Pads/strings/organ: a held chord swell reads better than an arpeggio.
    for (const semi of chord) {
      activeStops.push(
        inst.start({ note: root + semi, time: startAt, duration: 2.0, velocity }),
      );
    }
  } else {
    // Percussive voices: light arpeggio then a held chord.
    const step = 0.16;
    chord.forEach((semi, i) => {
      activeStops.push(
        inst.start({
          note: root + semi,
          time: startAt + i * step,
          duration: 0.7,
          velocity,
        }),
      );
    });
    for (const semi of chord) {
      activeStops.push(
        inst.start({
          note: root + semi,
          time: startAt + chord.length * step + 0.05,
          duration: 1.6,
          velocity,
        }),
      );
    }
  }
}

/**
 * Preview a single voice by name. Resolves to `true` if this request actually
 * scheduled audio, or `false` if it was superseded by a newer request.
 */
export async function previewVoice(
  voiceName: string,
  opts: { octave?: number; volume?: number; category?: string } = {},
): Promise<boolean> {
  stopPreview();
  const token = requestToken;
  const ctx = getCtx();
  if (ctx.state === "suspended") await ctx.resume();
  if (token !== requestToken) return false;
  const category = opts.category
    ? normalizeCategory(opts.category)
    : inferCategory(voiceName);
  const inst = await loadInstrument(category);
  if (token !== requestToken) return false;
  playSpecs(
    inst,
    { category, octave: opts.octave, volume: opts.volume },
    ctx.currentTime + 0.05,
    false,
  );
  scheduleAutoPrune(token, 2.5);
  return true;
}

export interface LayerSpec {
  voiceName: string;
  octave?: number;
  volume?: number;
  category?: string;
}

/**
 * Preview several voices layered together (the final per-section sound).
 * Resolves to `true` if this request scheduled audio, or `false` if a newer
 * request superseded it.
 */
export async function previewLayers(layers: LayerSpec[]): Promise<boolean> {
  stopPreview();
  const token = requestToken;
  if (layers.length === 0) return false;
  const ctx = getCtx();
  if (ctx.state === "suspended") await ctx.resume();
  if (token !== requestToken) return false;
  const resolved = await Promise.all(
    layers.map(async (layer) => {
      const category = layer.category
        ? normalizeCategory(layer.category)
        : inferCategory(layer.voiceName);
      const inst = await loadInstrument(category);
      return { inst, category, layer };
    }),
  );
  if (token !== requestToken) return false;
  const startAt = ctx.currentTime + 0.08;
  for (const { inst, category, layer } of resolved) {
    playSpecs(
      inst,
      { category, octave: layer.octave, volume: layer.volume },
      startAt,
      true,
    );
  }
  scheduleAutoPrune(token, 2.9);
  return true;
}
