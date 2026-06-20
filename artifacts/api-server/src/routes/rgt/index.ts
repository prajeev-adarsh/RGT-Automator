import { Router, type IRouter } from "express";
import {
  GetCatalogResponse,
  ProcessAudioBody,
  ProcessAudioResponse,
  ParseTemplateBody,
  BuildTemplateBody,
} from "@workspace/api-zod";
import { getCatalog, buildRegistration } from "../../lib/rgt";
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
    const r1Voices = new Map(
      palette.filter((v) => v.part === "R1").map((v) => [v.voiceName, v]),
    );

    for (const a of parsed.data.assignments) {
      if (typeof a.name === "string" && a.name.length > 0) {
        setRegName(file, a.slotIndex, a.name);
      }
      if (typeof a.r1VoiceName === "string" && a.r1VoiceName.length > 0) {
        const voice = r1Voices.get(a.r1VoiceName);
        if (voice) {
          setPartVoice(file, a.slotIndex, "R1" as PartName, voice);
        }
      }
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
