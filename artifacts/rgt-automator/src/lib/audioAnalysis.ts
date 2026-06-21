// Real audio analysis that runs in the browser. The file is decoded with the
// Web Audio API (which natively handles mp3/wav/ogg/flac/m4a) and a set of
// musical features is measured from the actual samples:
//   - tempo (BPM) via an onset/spectral-flux autocorrelation
//   - musical key + mode via chroma + Krumhansl-Schmuckler profiles
//   - structural sections via optimal energy-based segmentation, each with a
//     measured energy / brightness / dynamics value (normalized 0-100)
// The result is sent to the backend, which maps it to Yamaha settings.

export interface AnalyzedSection {
  startSec: number;
  durationSec: number;
  energy: number;
  brightness: number;
  dynamics: number;
}

export interface AudioAnalysis {
  filename: string;
  durationSec: number;
  tempoBpm: number;
  musicalKey: string;
  mode: string;
  sections: AnalyzedSection[];
}

const FFT_SIZE = 2048;
const HOP = 1024;
const TARGET_SR = 22050;
// The PSR-SX900 has 8 registration buttons per bank. We map each detected song
// section to one button, so the section count is bounded to [2, 8].
const MIN_SECTIONS = 2;
const MAX_SECTIONS = 8;
// Soft cap on how many sections we expect per unit of song length. A 25-second
// minimum per section keeps short clips from being chopped into too many slots.
const SECONDS_PER_SECTION = 25;
// Minimum extra explained-variance a finer split must add to be worth another
// button (the "elbow" threshold for choosing the section count).
const SECTION_GAIN_THRESHOLD = 0.04;
const WINDOW_SEC = 0.5; // resolution of the segmentation grid

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

async function decode(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const Ctx: typeof OfflineAudioContext =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const ctx = new Ctx(1, 1, 44100);
  // Some Safari versions only support the callback form of decodeAudioData.
  return await new Promise<AudioBuffer>((resolve, reject) => {
    const maybePromise = ctx.decodeAudioData(
      arrayBuffer,
      (buffer) => resolve(buffer),
      (err) => reject(err ?? new Error("Could not decode audio")),
    );
    if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === "function") {
      (maybePromise as Promise<AudioBuffer>).then(resolve, reject);
    }
  });
}

function toMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const mono = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i] += data[i];
  }
  if (channels > 1) {
    for (let i = 0; i < length; i++) mono[i] /= channels;
  }
  return mono;
}

// Cheap averaging decimation to TARGET_SR to keep analysis fast for long songs.
function downsample(samples: Float32Array, fromSr: number): { data: Float32Array; sr: number } {
  if (fromSr <= TARGET_SR) return { data: samples, sr: fromSr };
  const factor = Math.round(fromSr / TARGET_SR);
  const outLen = Math.floor(samples.length / factor);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    const base = i * factor;
    for (let j = 0; j < factor; j++) sum += samples[base + j];
    out[i] = sum / factor;
  }
  return { data: out, sr: fromSr / factor };
}

// ---------------------------------------------------------------------------
// FFT (iterative radix-2, in place)
// ---------------------------------------------------------------------------

function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curR = 1;
      let curI = 0;
      for (let k = 0; k < len / 2; k++) {
        const aR = re[i + k];
        const aI = im[i + k];
        const bR = re[i + k + len / 2] * curR - im[i + k + len / 2] * curI;
        const bI = re[i + k + len / 2] * curI + im[i + k + len / 2] * curR;
        re[i + k] = aR + bR;
        im[i + k] = aI + bI;
        re[i + k + len / 2] = aR - bR;
        im[i + k + len / 2] = aI - bI;
        const nextR = curR * wr - curI * wi;
        curI = curR * wi + curI * wr;
        curR = nextR;
      }
    }
  }
}

const hann = (() => {
  const w = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  }
  return w;
})();

interface Frames {
  rmsDb: Float32Array; // per-frame loudness in dB
  centroid: Float32Array; // per-frame spectral centroid (Hz)
  flux: Float32Array; // per-frame spectral flux (onset strength)
  chroma: Float32Array; // 12-bin chroma accumulated over the whole song
  fps: number; // frames per second
  count: number;
}

function extractFrames(samples: Float32Array, sr: number): Frames {
  const count = Math.max(1, Math.floor((samples.length - FFT_SIZE) / HOP) + 1);
  const rmsDb = new Float32Array(count);
  const centroid = new Float32Array(count);
  const flux = new Float32Array(count);
  const chroma = new Float32Array(12);

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const half = FFT_SIZE / 2;
  let prevMag = new Float32Array(half);
  const binFreq = sr / FFT_SIZE;

  for (let f = 0; f < count; f++) {
    const start = f * HOP;
    let sumSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = samples[start + i] || 0;
      sumSq += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    const rms = Math.sqrt(sumSq / FFT_SIZE);
    rmsDb[f] = 20 * Math.log10(rms + 1e-9);

    fft(re, im);

    let magSum = 0;
    let weighted = 0;
    let fluxSum = 0;
    const mag = new Float32Array(half);
    for (let k = 1; k < half; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      mag[k] = m;
      magSum += m;
      weighted += m * k * binFreq;
      const d = m - prevMag[k];
      if (d > 0) fluxSum += d;

      const freq = k * binFreq;
      if (freq >= 27.5 && freq <= 5000 && m > 0) {
        const midi = 69 + 12 * Math.log2(freq / 440);
        const pc = ((Math.round(midi) % 12) + 12) % 12;
        chroma[pc] += m;
      }
    }
    centroid[f] = magSum > 0 ? weighted / magSum : 0;
    flux[f] = fluxSum;
    prevMag = mag;
  }

  return { rmsDb, centroid, flux, chroma, fps: sr / HOP, count };
}

// ---------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------

function estimateTempo(flux: Float32Array, fps: number): number {
  const n = flux.length;
  if (n < 8) return 120;
  // Smooth + half-wave rectify the onset envelope.
  const env = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += flux[i];
  mean /= n;
  for (let i = 0; i < n; i++) env[i] = Math.max(0, flux[i] - mean);

  const minBpm = 60;
  const maxBpm = 180;
  const minLag = Math.floor((60 * fps) / maxBpm);
  const maxLag = Math.ceil((60 * fps) / minBpm);

  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag && lag < n; lag++) {
    let score = 0;
    for (let i = lag; i < n; i++) score += env[i] * env[i - lag];
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  let bpm = (60 * fps) / bestLag;
  while (bpm < minBpm) bpm *= 2;
  while (bpm > maxBpm) bpm /= 2;
  return Math.round(bpm);
}

// ---------------------------------------------------------------------------
// Key (Krumhansl-Schmuckler)
// ---------------------------------------------------------------------------

const KEY_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlate(a: number[], b: number[]): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den === 0 ? 0 : num / den;
}

function estimateKey(chroma: Float32Array): { key: string; mode: string } {
  const c = Array.from(chroma);
  let best = { score: -Infinity, key: "C", mode: "major" };
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = c.map((_, i) => c[(i + tonic) % 12]);
    const maj = correlate(rotated, MAJOR_PROFILE);
    const min = correlate(rotated, MINOR_PROFILE);
    if (maj > best.score) best = { score: maj, key: KEY_NAMES[tonic], mode: "major" };
    if (min > best.score) best = { score: min, key: KEY_NAMES[tonic], mode: "minor" };
  }
  return { key: best.key, mode: best.mode };
}

// ---------------------------------------------------------------------------
// Segmentation (optimal contiguous K-segmentation minimizing energy variance)
// ---------------------------------------------------------------------------

interface Window {
  energyDb: number;
  centroid: number;
  start: number; // frame index
  end: number; // frame index (exclusive)
}

function buildWindows(frames: Frames): Window[] {
  const framesPerWindow = Math.max(1, Math.round(WINDOW_SEC * frames.fps));
  const windows: Window[] = [];
  for (let start = 0; start < frames.count; start += framesPerWindow) {
    const end = Math.min(frames.count, start + framesPerWindow);
    let eSum = 0;
    let cSum = 0;
    for (let i = start; i < end; i++) {
      eSum += frames.rmsDb[i];
      cSum += frames.centroid[i];
    }
    const len = end - start;
    windows.push({ energyDb: eSum / len, centroid: cSum / len, start, end });
  }
  return windows;
}

// Dynamic-programming segmentation of the energy series into K contiguous
// segments that minimize total within-segment squared error.
function segmentBoundaries(values: number[], k: number): number[] {
  const n = values.length;
  const segments = Math.min(k, n);
  const prefix = new Float64Array(n + 1);
  const prefixSq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + values[i];
    prefixSq[i + 1] = prefixSq[i] + values[i] * values[i];
  }
  const cost = (i: number, j: number): number => {
    // squared error of values[i..j-1]
    const len = j - i;
    if (len <= 0) return 0;
    const sum = prefix[j] - prefix[i];
    const sumSq = prefixSq[j] - prefixSq[i];
    return sumSq - (sum * sum) / len;
  };

  const dp: number[][] = Array.from({ length: segments + 1 }, () =>
    new Array<number>(n + 1).fill(Infinity),
  );
  const arg: number[][] = Array.from({ length: segments + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  dp[0][0] = 0;
  for (let s = 1; s <= segments; s++) {
    for (let j = s; j <= n; j++) {
      for (let i = s - 1; i < j; i++) {
        const c = dp[s - 1][i] + cost(i, j);
        if (c < dp[s][j]) {
          dp[s][j] = c;
          arg[s][j] = i;
        }
      }
    }
  }

  const bounds: number[] = [];
  let j = n;
  for (let s = segments; s >= 1; s--) {
    const i = arg[s][j];
    bounds.unshift(i);
    j = i;
  }
  bounds.push(n);
  return bounds; // length segments+1, e.g. [0, b1, b2, b3, n]
}

interface FrameRange {
  start: number;
  end: number;
}

// Residual within-segment squared error (SSE) for the optimal segmentation of
// `values` into 1..maxSeg contiguous segments. costs[k-1] is the SSE for k
// segments; costs[0] is the total SSE (single segment).
function segmentationCosts(values: number[], maxSeg: number): number[] {
  const n = values.length;
  const segments = Math.max(1, Math.min(maxSeg, n));
  const prefix = new Float64Array(n + 1);
  const prefixSq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + values[i];
    prefixSq[i + 1] = prefixSq[i] + values[i] * values[i];
  }
  const cost = (i: number, j: number): number => {
    const len = j - i;
    if (len <= 0) return 0;
    const sum = prefix[j] - prefix[i];
    const sumSq = prefixSq[j] - prefixSq[i];
    return sumSq - (sum * sum) / len;
  };
  const dp: number[][] = Array.from({ length: segments + 1 }, () =>
    new Array<number>(n + 1).fill(Infinity),
  );
  dp[0][0] = 0;
  for (let s = 1; s <= segments; s++) {
    for (let j = s; j <= n; j++) {
      for (let i = s - 1; i < j; i++) {
        const c = dp[s - 1][i] + cost(i, j);
        if (c < dp[s][j]) dp[s][j] = c;
      }
    }
  }
  const out: number[] = [];
  for (let s = 1; s <= segments; s++) out.push(dp[s][n]);
  return out;
}

// Choose how many sections (registration buttons) the song should produce. The
// upper bound comes from the song length (~one section per SECONDS_PER_SECTION),
// then the energy curve's "elbow" decides the exact count: we keep adding a
// section while it meaningfully reduces the unexplained energy variance. Result
// is always clamped to [MIN_SECTIONS, MAX_SECTIONS].
function chooseSectionCount(values: number[], durationSec: number): number {
  const durationCap = Math.max(
    MIN_SECTIONS,
    Math.min(MAX_SECTIONS, Math.round(durationSec / SECONDS_PER_SECTION)),
  );
  const maxK = Math.min(durationCap, values.length);
  if (maxK <= MIN_SECTIONS) return Math.max(MIN_SECTIONS, maxK);

  const costs = segmentationCosts(values, maxK);
  const totalSse = costs[0];
  if (!(totalSse > 0)) return MIN_SECTIONS;

  const explained = (k: number) => 1 - costs[k - 1] / totalSse;
  let chosen = MIN_SECTIONS;
  for (let k = MIN_SECTIONS + 1; k <= maxK; k++) {
    if (explained(k) - explained(k - 1) >= SECTION_GAIN_THRESHOLD) {
      chosen = k;
    } else {
      break;
    }
  }
  return chosen;
}

// Convert segmentation results into exactly `sectionCount` frame ranges. When the
// DP produced fewer segments than sectionCount (very short audio), the frame
// range is split into sectionCount contiguous near-equal parts instead, so the
// output is always a complete registration.
function buildSectionRanges(
  frameCount: number,
  windows: Window[],
  bounds: number[],
  sectionCount: number,
): FrameRange[] {
  if (windows.length >= sectionCount && bounds.length === sectionCount + 1) {
    const ranges: FrameRange[] = [];
    for (let s = 0; s < sectionCount; s++) {
      const wStart = bounds[s];
      const wEnd = bounds[s + 1];
      ranges.push({ start: windows[wStart].start, end: windows[wEnd - 1].end });
    }
    return ranges;
  }

  const total = Math.max(1, frameCount);
  const ranges: FrameRange[] = [];
  for (let s = 0; s < sectionCount; s++) {
    const start = Math.floor((s * total) / sectionCount);
    let end = Math.floor(((s + 1) * total) / sectionCount);
    if (end <= start) end = start + 1;
    ranges.push({ start, end });
  }
  return ranges;
}

function clamp01to100(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

export async function analyzeAudioFile(file: File): Promise<AudioAnalysis> {
  const buffer = await decode(file);
  const mono = toMono(buffer);
  const { data, sr } = downsample(mono, buffer.sampleRate);
  const frames = extractFrames(data, sr);

  const tempoBpm = estimateTempo(frames.flux, frames.fps);
  const { key, mode } = estimateKey(frames.chroma);

  const windows = buildWindows(frames);
  const energySeries = windows.map((w) => w.energyDb);
  // Decide how many sections this song should map to (2-8 buttons), then segment
  // the energy curve into that many contiguous parts.
  const sectionCount = chooseSectionCount(energySeries, buffer.duration);
  const bounds = segmentBoundaries(energySeries, sectionCount);
  // Always emit exactly sectionCount sections so the result is a complete
  // registration even for very short or degenerate audio.
  const ranges = buildSectionRanges(frames.count, windows, bounds, sectionCount);

  // Normalization references from the per-frame energy distribution.
  const dbSorted = Array.from(frames.rmsDb).sort((a, b) => a - b);
  const dbLo = percentile(dbSorted, 5);
  const dbHi = percentile(dbSorted, 95);
  const dbRange = Math.max(1e-3, dbHi - dbLo);

  const centroids = windows.map((w) => w.centroid);
  const cLo = Math.min(...centroids);
  const cHi = Math.max(...centroids);
  const cRange = Math.max(1, cHi - cLo);

  const secPerFrame = HOP / sr;
  const sections: AnalyzedSection[] = [];

  for (let s = 0; s < ranges.length; s++) {
    const frameStart = Math.min(ranges[s].start, Math.max(0, frames.count - 1));
    const frameEnd = Math.min(Math.max(ranges[s].end, frameStart + 1), frames.count);

    let eSum = 0;
    let eSqSum = 0;
    let cSum = 0;
    let nFrames = 0;
    for (let i = frameStart; i < frameEnd; i++) {
      eSum += frames.rmsDb[i];
      eSqSum += frames.rmsDb[i] * frames.rmsDb[i];
      cSum += frames.centroid[i];
      nFrames++;
    }
    nFrames = Math.max(1, nFrames);
    const meanDb = eSum / nFrames;
    const variance = Math.max(0, eSqSum / nFrames - meanDb * meanDb);
    const stdDb = Math.sqrt(variance);
    const meanCentroid = cSum / nFrames;

    const energy = clamp01to100(((meanDb - dbLo) / dbRange) * 100);
    const brightness =
      cRange > 200
        ? clamp01to100(((meanCentroid - cLo) / cRange) * 100)
        : clamp01to100((meanCentroid / 4000) * 100);
    const dynamics = clamp01to100((stdDb / 12) * 100);

    sections.push({
      startSec: +(frameStart * secPerFrame).toFixed(2),
      durationSec: +((frameEnd - frameStart) * secPerFrame).toFixed(2),
      energy,
      brightness,
      dynamics,
    });
  }

  return {
    filename: file.name,
    durationSec: +buffer.duration.toFixed(2),
    tempoBpm,
    musicalKey: key,
    mode,
    sections,
  };
}
