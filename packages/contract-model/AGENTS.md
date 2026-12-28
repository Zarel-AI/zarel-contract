# AGENTS.md — @zarel-ai/contract-model

The contract's model: domain types, the YAML parser and validators, and the serializer. What only the
engine reads lives in its own private package, never here: this source is public
(`lint-a-public-root-holds-only-what-it-publishes`). Layer 0 and `private`: it is never published. `@zarel-ai/contract` (`authoring/packages/contract`) is
its public face, one declared entry of the names a client uses, bundled; layer rules are
`docs/policies/package-boundaries.md`.

- The sub-surfaces are this package's `exports` in `package.json` — never restate them, they drift.
  There is no bare `@zarel-ai/contract-model` root. Runtime surfaces (projections, intent, llm, mcp,
  conversation, provenance) live in `@zarel-ai/contract-runtime`, not here (ADR-0123).
- `src/` must not import `runtime/packages/` (dependency-cruiser
  `publishable-packages-no-private-runtime-imports`).
- `src/field-types/`: `vocabulary.ts` imports nothing; the other field-types modules import only
  siblings, `@zarel-ai/core` and `zod` (`field-types-vocabulary-is-zero-import`,
  `field-types-modules-core-zod-only`).
- The broad `@zarel-ai/contract-model/authoring` barrel carries the full `TenantContract`.
  Prefer `/authoring/schemas` or `/validators`.
- The publish path parses twice (`EntitySerializer.validateYAML`, then `ContractParser.parse`):
  `docs/measured/code/827-authorization-is-a-list-and-the-publish-path-parses-twice.md`.
- Consumers read `dist/`: after changing a type, rebuild this package before typechecking a consumer
  (`docs/measured/code/502-the-skill-reconcile-builds-data-access-before-contract.md`).

## Testing

npm test -w @zarel-ai/contract-model
