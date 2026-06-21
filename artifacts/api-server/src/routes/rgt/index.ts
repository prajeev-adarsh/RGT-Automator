import { Router, type IRouter } from "express";
import {
  GetCatalogResponse,
  ProcessAudioBody,
  ProcessAudioResponse,
  ParseTemplateBody,
  BuildTemplateBody,
  ComposeTemplateBody,
} from "@workspace/api-zod";
import {
  getCatalog,
  buildRegistration,
  getDefaultTemplateBuffer,
  DEFAULT_TEMPLATE_FILENAME,
} from "../../lib/rgt";
import {
  parseRgt,
  serializeRgt,
  describeRegistrations,
  extractPalette,
  setRegName,
  setPartVoice,
  type PartName,
  type CapturedVoice,
} from "../../lib/rgtBinary";

const PART_NAMES: PartName[] = ["R1", "R2", "R3", "L"];

const MAX_RGT_BYTES = 512 * 1024; // 512 KiB decoded limit per bank (matches parser limit)

function decodeRgtBase64(b64: string, label: string): Buffer {
  const buf = Buffer.from(b64, "base64");
  if (buf.length > MAX_RGT_BYTES) {
    throw new Error(`${label} exceeds maximum allowed size (1 MiB).`);
  }
  return buf;
}

function emptyPartMap(): Record<PartName, Map<string, CapturedVoice>> {
  return { R1: new Map(), R2: new Map(), R3: new Map(), L: new Map() };
}

const router: IRouter = Router();

router.get("/catalog", (_req, res): void => {
  const catalog = getCatalog();
  res.json(GetCatalogResponse.parse(catalog));
});

router.post("/process", (req, res): void => {
  const parsed = ProcessAudioBody.safeParse(req.body);
  if (!parsed.success) {
    req.log.warn({ errors: parsed.error.message }, "Invalid process request");
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const result = buildRegistration(parsed.data);
  res.json(ProcessAudioResponse.parse(result));
});

router.post("/template/parse", (req, res): void => {
  const parsed = ParseTemplateBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const buf = decodeRgtBase64(parsed.data.dataBase64, "Bank");
    const file = parseRgt(buf);
    res.json({
      registrations: describeRegistrations(file),
      palette: extractPalette(file).map((v) => ({
        voiceName: v.voiceName,
        part: v.part,
      })),
    });
  } catch (err) {
    req.log.warn({ err: String(err) }, "Failed to parse template bank");
    res.status(400).json({
      error: err instanceof Error ? err.message : "Could not parse the .rgt bank.",
    });
  }
});

router.get("/template/default", (req, res): void => {
  try {
    const buf = getDefaultTemplateBuffer();
    const file = parseRgt(buf);
    res.json({
      filename: DEFAULT_TEMPLATE_FILENAME,
      dataBase64: buf.toString("base64"),
      registrations: describeRegistrations(file),
      palette: extractPalette(file).map((v) => ({
        voiceName: v.voiceName,
        part: v.part,
      })),
    });
  } catch (err) {
    req.log.error({ err: String(err) }, "Failed to load default template bank");
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : "Could not load the built-in default template.",
    });
  }
});

router.post("/template/build", (req, res): void => {
  const parsed = BuildTemplateBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const buf = decodeRgtBase64(parsed.data.templateBase64, "Template bank");
    const file = parseRgt(buf);
    const palette = extractPalette(file);
    // One lookup map per part so we only transplant a voice into the part it
    // was captured from (a left-hand voice block is not valid for the right).
    const byPart: Record<PartName, Map<string, (typeof palette)[number]>> = {
      R1: new Map(),
      R2: new Map(),
      R3: new Map(),
      L: new Map(),
    };
    for (const v of palette) {
      byPart[v.part].set(v.voiceName, v);
    }

    const transplant = (slotIndex: number, part: PartName, name?: string): void => {
      if (typeof name !== "string" || name.length === 0) return;
      const voice = byPart[part].get(name);
      // setPartVoice safely no-ops if the part is absent from this slot.
      if (voice) setPartVoice(file, slotIndex, part, voice);
    };

    for (const a of parsed.data.assignments) {
      if (typeof a.name === "string" && a.name.length > 0) {
        setRegName(file, a.slotIndex, a.name);
      }
      transplant(a.slotIndex, "R1", a.r1VoiceName);
      transplant(a.slotIndex, "R2", a.r2VoiceName);
      transplant(a.slotIndex, "L", a.lVoiceName);
    }

    const out = serializeRgt(file);
    res.json({
      filename: parsed.data.filename ?? "registration.rgt",
      dataBase64: out.toString("base64"),
    });
  } catch (err) {
    req.log.warn({ err: String(err) }, "Failed to build template bank");
    res.status(400).json({
      error: err instanceof Error ? err.message : "Could not build the .rgt bank.",
    });
  }
});

router.post("/template/compose", (req, res): void => {
  const parsed = ComposeTemplateBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    // Start from the base bank — it provides the 8-slot skeleton plus all
    // styles, splits and effects that should carry over untouched.
    const base = parseRgt(decodeRgtBase64(parsed.data.baseBase64, "Base bank"));

    // Capture each source bank's voices, keyed by id then part then name, so a
    // voice can only be transplanted into the same part it was captured from.
    const sourcePalettes = new Map<
      string,
      Record<PartName, Map<string, CapturedVoice>>
    >();
    for (const src of parsed.data.sources) {
      const file = parseRgt(decodeRgtBase64(src.dataBase64, `Source bank "${src.id}"`));
      const byPart = emptyPartMap();
      for (const v of extractPalette(file)) {
        byPart[v.part].set(v.voiceName, v);
      }
      sourcePalettes.set(src.id, byPart);
    }

    for (const slot of parsed.data.assignments) {
      if (typeof slot.name === "string" && slot.name.length > 0) {
        try {
          setRegName(base, slot.slotIndex, slot.name);
        } catch {
          // A base slot without a name field is skipped rather than failing the
          // whole compose.
        }
      }
      for (const pa of slot.parts ?? []) {
        if (!PART_NAMES.includes(pa.part as PartName)) continue;
        const byPart = sourcePalettes.get(pa.sourceBankId);
        if (!byPart) continue;
        const voice = byPart[pa.part as PartName].get(pa.voiceName);
        // setPartVoice safely no-ops if the target part is absent from the
        // base slot, keeping the output loadable.
        if (voice) setPartVoice(base, slot.slotIndex, pa.part as PartName, voice);
      }
    }

    const out = serializeRgt(base);
    res.json({
      filename: parsed.data.filename ?? "composed.rgt",
      dataBase64: out.toString("base64"),
    });
  } catch (err) {
    req.log.warn({ err: String(err) }, "Failed to compose template bank");
    res.status(400).json({
      error:
        err instanceof Error ? err.message : "Could not compose the .rgt bank.",
    });
  }
});

export default router;
