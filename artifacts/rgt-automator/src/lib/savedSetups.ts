import type { RegistrationResult } from "@/pages/Dashboard";

const STORAGE_KEY = "rgt-automator:saved-setups";

export interface SavedSetup {
  id: string;
  name: string;
  savedAt: number;
  registration: RegistrationResult;
}

function isCatalogEntry(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.name === "string" &&
    typeof entry.category === "string" &&
    typeof entry.msb === "number" &&
    typeof entry.lsb === "number" &&
    typeof entry.pc === "number"
  );
}

// Validates that an unknown object matches the RegistrationResult shape so that
// imported .rgt files and persisted data can be trusted before use.
export function isRegistrationResult(value: unknown): value is RegistrationResult {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  if (typeof data.songTitle !== "string") return false;
  if (typeof data.sourceFilename !== "string") return false;
  if (!Array.isArray(data.buttons)) return false;
  return data.buttons.every((btn) => {
    if (!btn || typeof btn !== "object") return false;
    const b = btn as Record<string, unknown>;
    return (
      typeof b.buttonNumber === "number" &&
      typeof b.sectionName === "string" &&
      typeof b.energy === "number" &&
      typeof b.variation === "string" &&
      Array.isArray(b.effects) &&
      b.effects.every((fx) => typeof fx === "string") &&
      isCatalogEntry(b.style) &&
      isCatalogEntry(b.rightHandVoice)
    );
  });
}

export function loadSetups(): SavedSetup[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is SavedSetup =>
        !!s &&
        typeof s.id === "string" &&
        typeof s.name === "string" &&
        typeof s.savedAt === "number" &&
        isRegistrationResult(s.registration),
    );
  } catch {
    return [];
  }
}

function persist(setups: SavedSetup[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(setups));
}

// Saves (or overwrites a same-named) setup and returns the updated list,
// newest first.
export function saveSetup(name: string, registration: RegistrationResult): SavedSetup[] {
  const trimmed = name.trim();
  const setups = loadSetups();
  const existingIndex = setups.findIndex(
    (s) => s.name.toLowerCase() === trimmed.toLowerCase(),
  );
  const setup: SavedSetup = {
    id:
      existingIndex >= 0
        ? setups[existingIndex].id
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: trimmed,
    savedAt: Date.now(),
    registration,
  };
  if (existingIndex >= 0) {
    setups[existingIndex] = setup;
  } else {
    setups.push(setup);
  }
  setups.sort((a, b) => b.savedAt - a.savedAt);
  persist(setups);
  return setups;
}

export function deleteSetup(id: string): SavedSetup[] {
  const setups = loadSetups().filter((s) => s.id !== id);
  persist(setups);
  return setups;
}
