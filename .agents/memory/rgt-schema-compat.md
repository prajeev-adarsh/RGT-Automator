---
name: RGT registration schema compatibility
description: Why new ButtonConfig/RegistrationResult fields must stay optional
---

# RGT registration schema fields must stay backward-compatible

When adding fields to `ButtonConfig` or `RegistrationResult` in `lib/api-spec/openapi.yaml`,
keep them **optional**.

**Why:** Saved setups are persisted in the browser's localStorage and re-validated
on load (`artifacts/rgt-automator/src/lib/savedSetups.ts`, `isRegistrationResult`).
Setups saved before a field existed will fail validation and silently disappear from
the user's "Load" list if the field is required.

**How to apply:** Any analysis-derived field (tempoBpm, musicalKey, brightness,
startSec, etc.) added to the registration shape should be optional in both the
OpenAPI schema and the frontend's local TS interfaces, and the UI must render
gracefully when it is absent.
