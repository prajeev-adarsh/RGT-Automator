import { Router, type IRouter } from "express";
import {
  GetCatalogResponse,
  ProcessAudioBody,
  ProcessAudioResponse,
} from "@workspace/api-zod";
import { getCatalog, buildRegistration } from "../../lib/rgt";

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

  const result = buildRegistration(parsed.data.filename);
  res.json(ProcessAudioResponse.parse(result));
});

export default router;
