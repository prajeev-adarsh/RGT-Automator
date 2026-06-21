import type { TemplateParseResponse } from "@workspace/api-client-react";
import type { VoiceSelection } from "@/components/EditorVoicePicker";

const STORAGE_KEY = "rgt-automator:editor-state";

type PartKey = "R1" | "R2" | "R3" | "L";

export interface PersistedBank {
  id: string;
  filename: string;
  dataBase64: string;
  data: TemplateParseResponse;
}

export type PersistedAssignments = Record<
  number,
  Partial<Record<PartKey, VoiceSelection>>
>;

export interface EditorState {
  banks: PersistedBank[];
  baseBankId: string | null;
  assignments: PersistedAssignments;
  expanded: Record<string, boolean>;
  outputName: string;
}

function isVoiceSelection(value: unknown): value is VoiceSelection {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.sourceBankId === "string" && typeof v.voiceName === "string";
}

function isPersistedBank(value: unknown): value is PersistedBank {
  if (!value || typeof value !== "object") return false;
  const b = value as Record<string, unknown>;
  if (
    typeof b.id !== "string" ||
    typeof b.filename !== "string" ||
    typeof b.dataBase64 !== "string" ||
    !b.data ||
    typeof b.data !== "object"
  ) {
    return false;
  }
  const data = b.data as Record<string, unknown>;
  return Array.isArray(data.registrations) && Array.isArray(data.palette);
}

// Lenient validation: keep optional/new fields tolerant so older persisted
// editor sessions never crash the page on load.
function isEditorState(value: unknown): value is EditorState {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  if (!Array.isArray(s.banks) || !s.banks.every(isPersistedBank)) return false;
  if (s.baseBankId !== null && typeof s.baseBankId !== "string") return false;
  if (!s.assignments || typeof s.assignments !== "object") return false;
  if (!s.expanded || typeof s.expanded !== "object") return false;
  if (typeof s.outputName !== "string") return false;
  return true;
}

export function loadEditorState(): EditorState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isEditorState(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Persists the working editor state. Returns false when the write fails (e.g.
// localStorage quota exceeded), so callers can fall back to a leave warning.
export function saveEditorState(state: EditorState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearEditorState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore – nothing else we can do if storage is unavailable.
  }
}
