# `field-types` — the Field-Type Capability Registry (ADR-0124 §D1, ADR-0125)

Each field type is a **self-contained capability module**: `types/<name>.ts` declares the
type's metadata and implements exactly the capability interfaces the type has. Adding a type
is *adding one module + one registration line* — every derived union and handler map follows
from the registry (ADR-0125 §D1).

## Files

| File | Role | Import policy (ADR-0125 §D2a — gated by `lint:arch`) |
|---|---|---|
| `vocabulary.ts` | Zero-import **leaf**: names + structural metadata (`backing`/`storage`/`temporal`/`uniqueKey`/`referential`) + the pure `FieldValidationError`/`makeError`. | Imports **nothing** (`field-types-vocabulary-is-zero-import`). Metadata-only consumers import this leaf and pull zero transitive code. |
| `capabilities.ts` | The pure capability interfaces (`Validatable`, `ZodProducing`, `Constrainable`, `SqlComparable`, `TemporalArithmetic`, `IdentifiesPerson`, `FieldTypeModule`). | `vocabulary.ts` + `zod` only. |
| `types/<name>.ts` | One module per type: `meta` + the capabilities it has. | `vocabulary.ts` + `capabilities.ts` + `@zarel-ai/core` + `zod` only (`field-types-modules-core-zod-only`). **No** Knex, SQL execution, I/O, LLM, or any `@zarel-ai` package above L0. |
| `registry.ts` | Assembles the modules: `all()`/`get()` + the derived `satisfies Record<FieldTypeName,_>` maps. | Same as `types/*.ts`. |

## Capabilities are PURE (ADR-0125 §D2/§D5)

A capability method returns **data / strings / errors / a Zod schema** — never a Knex object,
SQL execution, I/O, or an LLM. `SqlComparable` is a declarative **descriptor** (`compareAs` /
`storedForm` / `normalizeLiteral`), not a SQL string — the `data-access` adapter compiles it to
the Knex-bound fragment, so no SQL dialect leaves L0 (Principle V). `TemporalArithmetic` carries
only classification; the arithmetic algebra stays in `expression-engine` (ADR-0122).

Absence of an optional capability is a **typed fact** (`module.SqlComparable === undefined`) —
the answer consumers dispatch on, replacing hard-coded name-exclusion lists.
