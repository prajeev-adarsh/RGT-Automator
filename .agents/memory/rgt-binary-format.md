---
name: Yamaha .rgt binary format (PSR-SX900 / SpfF-RGST)
description: Reverse-engineered structure of real Yamaha registration-bank .rgt files; how to patch them safely.
---

# Yamaha .rgt registration bank — binary format

Real keyboard `.rgt` files are NOT JSON. They are a proprietary binary container.
Reference sample: `attached_assets/SAM_CHURCH_1781944504153.rgt` (a real PSR-SX900 bank).
The app's own `song_data*.rgt` exports are plain JSON blueprints — the keyboard cannot read them.

## Container layout
- Bytes 0-3: magic ASCII `SpfF`
- Bytes 8-11: content type ASCII `RGST`
- **Offset 0x10: u32 big-endian = total file size** (must match file length; update if length changes)
- File ends with chunk `FEnd` + 2-byte length `00 00`. **No trailing checksum/CRC** — careful edits are accepted.

## Chunk model (uniform, recursive)
`[3-byte ASCII tag][1-byte index][2-byte BE length][payload]`
- Top level: `BHd` blocks. `BHd idx=0x01` (header, len 36), `BHd idx=0x02` (table, len 512), then **8× `BHd idx=0x00` = the 8 registration memories** (REGIST 1-8). A bank holds 8 slots, NOT 4 — mismatch with the app's 4-button model.
- Inside each registration `BHd idx=0x00`: nested `GPm` chunks:
  - `GPm idx=0x01` = registration name (e.g. "New Regist", 10 bytes here, variable length)
  - `GPm idx=0x0b/0x0f/0x17` (len 54) = part blocks (Right1/Right2/Left), contain MSB/LSB/PC + params
  - `GPm idx=0x0d/0x11/0x19` (len 76) = more per-part data
  - `GPm idx=0x42/0x43/0x45...` = **voice file path strings** e.g. `/ConcertGrand.T228.nlv`, `/SeattleStrings.T250.sar`, expansion `C:/EXPANSION/Indian_Ent_S770/...vce`
  - many `GPm` len=21 = mixer/part-mute table

## Safe patching strategy (template approach)
- Work on a byte copy of a REAL exported bank; preserve all bytes except the field being changed.
- **Zero-ripple edits** (same byte length, e.g. renaming within the existing 10-byte name field) change only those bytes — safest, no size-field/parent-length updates needed. Proven: renamed all 8 slots = exactly 80 bytes changed, file size identical.
- **Length-changing edits** must ripple: update the GPm length, the enclosing `BHd idx=00` length, and the file-size field at 0x10, and keep `FEnd` last.
- Changing a voice requires editing BOTH the voice file-path string (GPm 0x42+) AND the MSB/LSB/PC bytes in the part block — and the voice must actually exist on the SX900. The app's current catalog MSB/LSB/PC is invented and will NOT match real SX900 addressing.

## Tooling note
`xxd`/`python3`/`tsx` are unavailable in the sandbox. Use `od -A x -t x1z`, `strings`, and `node` (Buffer.readUInt16BE etc.). Research scripts live in `.local/rgt-research/`.

## Patchable scope (template-patch approach)
- **Voices for ALL parts are transplantable** by swapping a part's three GPm chunks as a unit — block (0x0b/0x0f/0x13/0x17), aux (0x0d/0x11/0x15/0x19), path (0x42/0x43/0x44/0x45) — copied byte-for-byte from another slot's same part in the same bank. Transplant only into parts already present in the target slot (skip safely otherwise); never copy one part's block into a different part (cross-part = corruption).
- Only the R1 swap + rename were hardware-confirmed; R2/R3/L use the identical mechanism but are not yet individually hardware-validated, so have the user verify on the keyboard.
- **Styles and effects are NOT reverse-engineered** — do not byte-patch them. Leave them as-is from the template or the bank may fail to load. Generating a bank "from a song" therefore means: rename slots + transplant voices per part; styles/effects stay template-native until their format is RE'd and hardware-validated.

## Validation must happen on hardware
There is no way to verify a generated bank loads except by the user testing on the actual PSR-SX900. Iterate: make one minimal safe change, have user load it, confirm, then expand.
