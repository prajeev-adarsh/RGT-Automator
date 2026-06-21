// ---------------------------------------------------------------------------
// Real Yamaha PSR-SX900 registration bank (.rgt) binary reader/writer.
//
// A real .rgt is a proprietary "SpfF / RGST" chunk container — NOT JSON. Format
// was reverse-engineered from a real PSR-SX900 bank and validated on hardware:
//   - Magic ASCII "SpfF" at 0; content "RGST" at 8.
//   - u32 big-endian file size at offset 0x10 (must equal file length).
//   - Uniform chunk model: [3-byte ASCII tag][1-byte index][2-byte BE length][payload].
//   - Top level: BHd blocks. The 8 "BHd idx=0x00" blocks are the 8 registration
//     memories (REGIST 1-8). Each contains nested GPm chunks.
//   - No checksum; file ends with a "FEnd" chunk.
//
// The only safe way to make a keyboard-loadable bank is to start from a real
// template the user exported and surgically transplant byte-blocks. This module
// parses to a tree and re-serializes byte-identically (verified), so edits
// ripple correctly through parent lengths and the file-size field.
// ---------------------------------------------------------------------------

export interface RgtNode {
  tag: string;
  idx: number;
  raw: Buffer; // leaf payload (ignored when children is set)
  children: RgtNode[] | null;
}

export interface RgtFile {
  prefix: Buffer; // bytes before the first top-level chunk (SpfF/RGST header)
  tree: RgtNode[];
}

export type PartName = "R1" | "R2" | "R3" | "L";

// Per-part chunk indices inside a registration (BHd idx=0x00) block.
// block = part settings incl. MSB/LSB/PC; aux = extended part data; path = voice file path string.
const PART_CHUNKS: Record<PartName, { block: number; aux: number; path: number }> = {
  R1: { block: 0x0b, aux: 0x0d, path: 0x42 },
  R2: { block: 0x0f, aux: 0x11, path: 0x43 },
  R3: { block: 0x13, aux: 0x15, path: 0x44 },
  L: { block: 0x17, aux: 0x19, path: 0x45 },
};

const NAME_CHUNK = 0x01; // GPm idx holding the registration name
const SIZE_OFFSET = 0x10; // u32 BE file size

// Hard limits to prevent resource-exhaustion on attacker-crafted payloads.
const MAX_DECODED_BYTES = 512 * 1024; // 512 KB — generous for real .rgt banks
const MAX_CHUNKS = 2_000; // real banks have ~hundreds of chunks

function isTagByte(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

function isTagAt(buf: Buffer, o: number): boolean {
  return (
    o + 3 <= buf.length &&
    isTagByte(buf[o]) &&
    isTagByte(buf[o + 1]) &&
    isTagByte(buf[o + 2])
  );
}

function parseChunks(buf: Buffer, start: number, end: number, depth = 0): RgtNode[] {
  const out: RgtNode[] = [];
  let pos = start;
  while (pos <= end - 6) {
    if (!isTagAt(buf, pos)) break;
    const tag = buf.toString("latin1", pos, pos + 3);
    const idx = buf[pos + 3];
    const len = buf.readUInt16BE(pos + 4);
    const dataStart = pos + 6;
    if (dataStart + len > end) break;
    const node: RgtNode = {
      tag,
      idx,
      raw: buf.subarray(dataStart, dataStart + len),
      children: null,
    };
    // Only the 8 registration containers hold nested chunks.
    if (tag === "BHd" && idx === 0x00 && depth === 0) {
      node.children = parseChunks(buf, dataStart, dataStart + len, depth + 1);
    }
    out.push(node);
    if (out.length > MAX_CHUNKS) {
      throw new Error("Chunk count limit exceeded; file is too large or malformed.");
    }
    pos = dataStart + len;
  }
  return out;
}

export function parseRgt(buf: Buffer): RgtFile {
  if (buf.length > MAX_DECODED_BYTES) {
    throw new Error(
      `Registration bank exceeds the maximum allowed size (${MAX_DECODED_BYTES} bytes).`,
    );
  }
  if (buf.toString("latin1", 0, 4) !== "SpfF") {
    throw new Error("Not a Yamaha .rgt bank (missing SpfF header).");
  }
  if (buf.toString("latin1", 8, 12) !== "RGST") {
    throw new Error("Not a registration bank (missing RGST content tag).");
  }
  let firstStart = SIZE_OFFSET;
  while (firstStart < buf.length && !isTagAt(buf, firstStart)) firstStart++;
  const prefix = Buffer.from(buf.subarray(0, firstStart));
  const tree = parseChunks(buf, firstStart, buf.length);
  return { prefix, tree };
}

function serializeNodes(nodes: RgtNode[]): Buffer {
  const parts: Buffer[] = [];
  for (const n of nodes) {
    const payload = n.children ? serializeNodes(n.children) : n.raw;
    const head = Buffer.alloc(6);
    head.write(n.tag.slice(0, 3), 0, "latin1");
    head[3] = n.idx;
    head.writeUInt16BE(payload.length, 4);
    parts.push(head, payload);
  }
  return Buffer.concat(parts);
}

export function serializeRgt(file: RgtFile): Buffer {
  const body = serializeNodes(file.tree);
  const out = Buffer.concat([Buffer.from(file.prefix), body]);
  out.writeUInt32BE(out.length, SIZE_OFFSET);
  return out;
}

export function getRegistrations(file: RgtFile): RgtNode[] {
  return file.tree.filter((n) => n.tag === "BHd" && n.idx === 0x00);
}

function findChild(reg: RgtNode, idx: number): RgtNode | undefined {
  return reg.children?.find((c) => c.tag === "GPm" && c.idx === idx);
}

// Pull a human-readable voice name out of a voice-path chunk payload,
// e.g. "/ConcertGrand.T228.nlv" -> "ConcertGrand", "/Heavenly Bansuri.T226.vce" -> "Heavenly Bansuri".
function voiceNameFromPath(raw: Buffer): string | null {
  const s = raw.toString("latin1");
  const m = s.match(/([\x20-\x7e]+?)\.T\d+\.[A-Za-z0-9]+/);
  if (!m) return null;
  const seg = m[1];
  const slash = seg.lastIndexOf("/");
  const colon = seg.lastIndexOf(":");
  return seg.slice(Math.max(slash, colon) + 1).trim() || null;
}

export interface RegPartInfo {
  part: PartName;
  voiceName: string | null;
}

export interface RegInfo {
  index: number; // 1-based
  name: string;
  parts: RegPartInfo[];
}

export function describeRegistrations(file: RgtFile): RegInfo[] {
  const regs = getRegistrations(file);
  return regs.map((reg, i) => {
    const nameChunk = findChild(reg, NAME_CHUNK);
    const name = nameChunk ? nameChunk.raw.toString("latin1").replace(/\0+$/, "") : "";
    const parts: RegPartInfo[] = [];
    (Object.keys(PART_CHUNKS) as PartName[]).forEach((part) => {
      const pathChunk = findChild(reg, PART_CHUNKS[part].path);
      if (pathChunk) {
        parts.push({ part, voiceName: voiceNameFromPath(pathChunk.raw) });
      }
    });
    return { index: i + 1, name, parts };
  });
}

// A transplantable voice captured byte-for-byte from a template slot.
export interface CapturedVoice {
  voiceName: string;
  part: PartName;
  block: Buffer; // GPm part-settings chunk payload
  aux: Buffer; // GPm extended part chunk payload
  path: Buffer; // GPm voice-path chunk payload
}

// Build a palette of unique voices (by name+part) found across all slots/parts.
export function extractPalette(file: RgtFile): CapturedVoice[] {
  const regs = getRegistrations(file);
  const seen = new Set<string>();
  const palette: CapturedVoice[] = [];
  for (const reg of regs) {
    (Object.keys(PART_CHUNKS) as PartName[]).forEach((part) => {
      const c = PART_CHUNKS[part];
      const block = findChild(reg, c.block);
      const aux = findChild(reg, c.aux);
      const path = findChild(reg, c.path);
      if (!block || !aux || !path) return;
      const voiceName = voiceNameFromPath(path.raw);
      if (!voiceName) return;
      const key = `${part}:${voiceName}`;
      if (seen.has(key)) return;
      seen.add(key);
      palette.push({
        voiceName,
        part,
        block: Buffer.from(block.raw),
        aux: Buffer.from(aux.raw),
        path: Buffer.from(path.raw),
      });
    });
  }
  return palette;
}

export function setRegName(file: RgtFile, regIndex: number, name: string): void {
  const reg = getRegistrations(file)[regIndex];
  if (!reg) throw new Error(`Registration ${regIndex + 1} not found.`);
  const nameChunk = findChild(reg, NAME_CHUNK);
  if (!nameChunk) throw new Error(`Registration ${regIndex + 1} has no name field.`);
  // Preserve the original field length where possible (zero-ripple); pad/truncate.
  const target = nameChunk.raw.length;
  const buf = Buffer.alloc(target, 0x20);
  buf.write(name.slice(0, target), 0, "latin1");
  nameChunk.raw = buf;
}

// Transplant a captured voice into a registration part. The target part's chunks
// must already exist in the slot (i.e. the part is on in the template slot).
export function setPartVoice(
  file: RgtFile,
  regIndex: number,
  part: PartName,
  voice: CapturedVoice,
): boolean {
  const reg = getRegistrations(file)[regIndex];
  if (!reg) throw new Error(`Registration ${regIndex + 1} not found.`);
  const c = PART_CHUNKS[part];
  const block = findChild(reg, c.block);
  const aux = findChild(reg, c.aux);
  const path = findChild(reg, c.path);
  if (!block || !aux || !path) return false; // part not present; skip safely
  block.raw = Buffer.from(voice.block);
  aux.raw = Buffer.from(voice.aux);
  path.raw = Buffer.from(voice.path);
  return true;
}

// Self-check used by tests: parse->serialize must reproduce the input exactly.
export function roundTripIsIdentical(buf: Buffer): boolean {
  const out = serializeRgt(parseRgt(buf));
  return out.length === buf.length && out.equals(buf);
}
