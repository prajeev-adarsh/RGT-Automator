# Threat Model

## Project Overview

RGT-Automator is a small web application for Yamaha arranger keyboard users. A React/Vite frontend lets users analyze audio in the browser, upload Yamaha `.rgt` registration banks, and compose/export new banks. A Node/Express API performs stateless translation and binary parsing/composition for `/api/rgt/*` routes. There is currently no user authentication, no server-side persistence, and no production workflow configured. For future production scans, assume only `artifacts/api-server` and `artifacts/rgt-automator` are deployable; `artifacts/mockup-sandbox` is dev-only unless reachability is proven.

## Assets

- **Service availability** — the main asset is the responsiveness of the public API. The app’s value depends on users being able to parse and compose `.rgt` banks on demand.
- **User-supplied registration banks and analysis data** — uploaded `.rgt` files and generated analysis JSON are untrusted input. They are not highly confidential on the server, but malformed or oversized inputs can be used to attack availability.
- **Bundled Yamaha data and default template bank** — the catalog JSON and built-in default `.rgt` template are application assets that must remain intact and loadable.
- **Application runtime and environment** — the Node process, memory, CPU budget, and any future deployment capacity are worth protecting because all critical functionality depends on them.

## Trust Boundaries

- **Browser to API** — every meaningful operation crosses from an untrusted browser into `/api/rgt/*`. All request bodies, filenames, base64 strings, and analysis metadata must be treated as attacker-controlled.
- **API to binary parser/composer** — request data is decoded into Buffers and interpreted by custom `.rgt` parsing logic in `artifacts/api-server/src/lib/rgtBinary.ts`. This is the highest-risk boundary because malformed input reaches custom binary-processing code.
- **API to local application data** — the server reads bundled files from `artifacts/api-server/src/data`. Requests must not be able to influence what files are read.
- **Production vs dev-only artifacts** — `artifacts/mockup-sandbox` is a local prototyping surface and should usually be ignored in production scans unless it is explicitly shipped.

## Scan Anchors

- Production entry points: `artifacts/api-server/src/index.ts`, `artifacts/api-server/src/app.ts`, `artifacts/api-server/src/routes/rgt/index.ts`, `artifacts/rgt-automator/src/App.tsx`
- Highest-risk code: `artifacts/api-server/src/lib/rgtBinary.ts`, route handlers that decode base64 `.rgt` banks, and schema definitions in `lib/api-spec/openapi.yaml`
- Public surfaces: `/api/healthz`, `/api/catalog`, `/api/process`, `/api/template/parse`, `/api/template/default`, `/api/template/build`, `/api/template/compose`, plus frontend routes `/`, `/song`, `/editor`
- Dev-only surfaces to skip by default: `artifacts/mockup-sandbox/**`

## Threat Categories

### Tampering

The server accepts attacker-controlled JSON and base64-encoded `.rgt` binaries, then mutates parsed registration structures before re-serializing them. The application must strictly validate request structure, slot identifiers, and part names before binary manipulation, and it must ensure user input cannot alter file paths or bundled resources outside the intended in-memory bank data.

### Information Disclosure

This application does not currently manage user accounts or stored cross-user data, so disclosure risk is narrower than in a typical CRUD app. The main guarantees are that error responses and logs must not expose stack traces, secrets, or unintended filesystem details, and that only the intended bundled catalog/default template data should be retrievable from the API.

### Denial of Service

Denial of service is the primary security concern for this project. Public unauthenticated routes accept large JSON bodies and expensive binary-processing workloads. The application must bound request sizes, collection sizes, and parsing/composition complexity, and it must protect expensive endpoints with controls such as rate limiting, workload caps, or equivalent admission control so one caller cannot monopolize CPU or memory.

### Elevation of Privilege

There is no admin role or authenticated privilege model today, so classic privilege-escalation paths are limited. The relevant guarantee is that attacker-controlled input must never gain execution beyond intended data processing boundaries — for example through unsafe dynamic evaluation, command execution, path traversal, or binary parser behavior that escapes the in-memory bank model.
