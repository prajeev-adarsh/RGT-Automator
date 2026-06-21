import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import rgtRouter from "./index";
import {
  parseRgt,
  describeRegistrations,
  type RegInfo,
} from "../../lib/rgtBinary";

// ---------------------------------------------------------------------------
// End-to-end coverage for POST /template/compose. The endpoint transplants
// voices across banks and re-serializes a keyboard-loadable .rgt. These tests
// drive the real router over HTTP, then re-parse the returned bank to assert
// the transplanted voices landed in the right slots/parts while untouched
// slots are preserved — guarding the binary writer against silent corruption.
// ---------------------------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = path.resolve(
  here,
  "../../data/default_template.rgt",
);

const templateBuffer = readFileSync(TEMPLATE_PATH);
const templateBase64 = templateBuffer.toString("base64");

let server: Server;
let baseUrl: string;

before(async () => {
  const app = express();
  app.use(express.json({ limit: "25mb" }));
  // The routes log via pino-http's req.log; supply a no-op shim so the error
  // path doesn't throw (and fall through to Express's HTML error handler).
  app.use((req, _res, next) => {
    (req as unknown as { log: Record<string, () => void> }).log = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    };
    next();
  });
  app.use("/api/rgt", rgtRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

interface ComposeRequestBody {
  baseBase64: string;
  filename?: string;
  sources: { id: string; dataBase64: string }[];
  assignments: {
    slotIndex: number;
    name?: string;
    parts?: { part: string; sourceBankId: string; voiceName: string }[];
  }[];
}

async function compose(
  body: ComposeRequestBody,
): Promise<{ status: number; json: { filename?: string; dataBase64?: string; error?: string } }> {
  const res = await fetch(`${baseUrl}/api/rgt/template/compose`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as { filename?: string; dataBase64?: string; error?: string } };
}

function voiceOf(reg: RegInfo, part: string): string | null | undefined {
  return reg.parts.find((p) => p.part === part)?.voiceName;
}

// Sanity-check the fixture so the assertions below stay meaningful even if the
// bundled template is ever regenerated.
const baselineRegs = describeRegistrations(parseRgt(templateBuffer));
assert.equal(baselineRegs.length, 8, "fixture should have 8 registration slots");

test("transplants voices into the targeted slots/parts and preserves untouched slots", async () => {
  // Move slot 2's R1 (SuitcaseHard) and slot 7's L (TechnoBrass) into slot 1,
  // and slot 3's R2 (Spiccato) into slot 4's R2 — all from a single source bank
  // that is a distinct copy of the base. Slots 5/6/8 are left untouched.
  const sourceSlot2R1 = voiceOf(baselineRegs[1], "R1");
  const sourceSlot7L = voiceOf(baselineRegs[6], "L");
  const sourceSlot3R2 = voiceOf(baselineRegs[2], "R2");
  assert.ok(sourceSlot2R1 && sourceSlot7L && sourceSlot3R2, "fixture voices present");

  // Confirm the targets currently differ, so a successful transplant is observable.
  assert.notEqual(voiceOf(baselineRegs[0], "R1"), sourceSlot2R1);
  assert.notEqual(voiceOf(baselineRegs[0], "L"), sourceSlot7L);
  assert.notEqual(voiceOf(baselineRegs[3], "R2"), sourceSlot3R2);

  const { status, json } = await compose({
    baseBase64: templateBase64,
    filename: "my-composition.rgt",
    sources: [{ id: "srcA", dataBase64: templateBase64 }],
    assignments: [
      {
        slotIndex: 0,
        // Names are stored in a fixed 10-byte field, so keep it within length.
        name: "Composed 1",
        parts: [
          { part: "R1", sourceBankId: "srcA", voiceName: sourceSlot2R1 },
          { part: "L", sourceBankId: "srcA", voiceName: sourceSlot7L },
        ],
      },
      {
        slotIndex: 3,
        parts: [{ part: "R2", sourceBankId: "srcA", voiceName: sourceSlot3R2 }],
      },
    ],
  });

  assert.equal(status, 200);
  assert.equal(json.filename, "my-composition.rgt");
  assert.ok(json.dataBase64, "compose returns a bank");

  const out = Buffer.from(json.dataBase64!, "base64");
  const regs = describeRegistrations(parseRgt(out));
  assert.equal(regs.length, 8, "output keeps all 8 slots");

  // Transplanted voices landed in the right slots/parts.
  assert.equal(regs[0].name, "Composed 1");
  assert.equal(voiceOf(regs[0], "R1"), sourceSlot2R1);
  assert.equal(voiceOf(regs[0], "L"), sourceSlot7L);
  assert.equal(voiceOf(regs[3], "R2"), sourceSlot3R2);

  // The R2 of slot 1 was not assigned, so it stays as the base had it.
  assert.equal(voiceOf(regs[0], "R2"), voiceOf(baselineRegs[0], "R2"));

  // Untouched slots are preserved byte-for-byte in their reported voices/names.
  for (const i of [4, 5, 7]) {
    assert.equal(regs[i].name, baselineRegs[i].name, `slot ${i + 1} name preserved`);
    for (const part of ["R1", "R2", "R3", "L"]) {
      assert.equal(
        voiceOf(regs[i], part),
        voiceOf(baselineRegs[i], part),
        `slot ${i + 1} ${part} preserved`,
      );
    }
  }
});

test("transplants from multiple source banks in one compose", async () => {
  const fromA = voiceOf(baselineRegs[5], "R1"); // ConcertGuitar
  const fromB = voiceOf(baselineRegs[4], "L"); // Heavenly Bansuri
  assert.ok(fromA && fromB);

  const { status, json } = await compose({
    baseBase64: templateBase64,
    sources: [
      { id: "bankA", dataBase64: templateBase64 },
      { id: "bankB", dataBase64: templateBase64 },
    ],
    assignments: [
      {
        slotIndex: 0,
        parts: [
          { part: "R1", sourceBankId: "bankA", voiceName: fromA },
          { part: "L", sourceBankId: "bankB", voiceName: fromB },
        ],
      },
    ],
  });

  assert.equal(status, 200);
  assert.equal(json.filename, "composed.rgt", "default filename when omitted");
  const regs = describeRegistrations(parseRgt(Buffer.from(json.dataBase64!, "base64")));
  assert.equal(voiceOf(regs[0], "R1"), fromA);
  assert.equal(voiceOf(regs[0], "L"), fromB);
});

test("an empty assignment set re-serializes the base bank unchanged", async () => {
  const { status, json } = await compose({
    baseBase64: templateBase64,
    sources: [],
    assignments: [],
  });
  assert.equal(status, 200);
  const out = Buffer.from(json.dataBase64!, "base64");
  // Re-serializing without edits must reproduce the original bank byte-for-byte.
  assert.ok(out.equals(templateBuffer), "untouched compose is byte-identical to base");
});

test("unknown source ids and voice names are skipped without corrupting the bank", async () => {
  const { status, json } = await compose({
    baseBase64: templateBase64,
    sources: [{ id: "srcA", dataBase64: templateBase64 }],
    assignments: [
      {
        slotIndex: 0,
        parts: [
          { part: "R1", sourceBankId: "does-not-exist", voiceName: "Whatever" },
          { part: "R1", sourceBankId: "srcA", voiceName: "NoSuchVoice" },
        ],
      },
    ],
  });

  assert.equal(status, 200);
  const out = Buffer.from(json.dataBase64!, "base64");
  // No valid transplant happened, so the output must equal the base.
  assert.ok(out.equals(templateBuffer), "no-op assignments leave the base unchanged");
});

test("rejects a request with a malformed base bank", async () => {
  const { status, json } = await compose({
    baseBase64: Buffer.from("not a real rgt file").toString("base64"),
    sources: [],
    assignments: [],
  });
  assert.equal(status, 400);
  assert.ok(json.error, "error message is returned");
});

test("rejects an invalid request body", async () => {
  const res = await fetch(`${baseUrl}/api/rgt/template/compose`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sources: [], assignments: [] }), // missing baseBase64
  });
  assert.equal(res.status, 400);
});
