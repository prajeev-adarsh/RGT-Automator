---
name: Orval codegen (api-spec) gotchas
description: Pitfalls when editing lib/api-spec/openapi.yaml and running the orval codegen
---

# Orval codegen pitfalls

The codegen is `pnpm --filter @workspace/api-spec run codegen` (orval reading `lib/api-spec/openapi.yaml`, writing zod into `lib/api-zod/src/generated` and the react-query client into `lib/api-client-react/src/generated`).

## YAML descriptions must not contain `: ` (colon-space) in unquoted scalars
Orval 8.9.1 parses the spec with `@scalar/openapi-parser`, which is stricter than js-yaml. An unquoted `description:` value containing `: ` (e.g. `formatted as "Type: Name"`) makes orval fail with the misleading error:
`Failed to resolve input: Please provide a valid string value or pass a loader to process the input`
**Why:** colon-space is a YAML mapping indicator, illegal inside a plain scalar. The error looks like a file/loader problem but is actually a parse error.
**How to apply:** keep description text free of `: `; reword (e.g. "Type Name") or wrap in quotes. Same applies to embedded double-quotes.

## `clean: true` deletes generated files BEFORE generation
Each failed codegen run wipes `lib/api-zod/src/generated` and `lib/api-client-react/src/generated` first (output is `clean: true`), so a failing run leaves the generated files gone. Fix the spec and re-run a successful codegen to restore them — do not hand-reconstruct.
