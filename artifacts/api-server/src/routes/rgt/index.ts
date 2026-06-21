import { Router, type IRouter } from "express";
import {
  GetCatalogResponse,
  ProcessAudioBody,
  ProcessAudioResponse,
  ParseTemplateBody,
  BuildTemplateBody,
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
} from "../../lib/rgtBinary";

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
    const buf = Buffer.from(parsed.data.dataBase64, "base64");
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
    const buf = Buffer.from(parsed.data.templateBase64, "base64");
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

export default router;
