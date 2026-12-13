# @zarel-ai/contract

The Zarel contract language as a client uses it. One declared entry, and the language's JSON Schema as `@zarel-ai/contract/schema.json`.

```ts
import { ContractParser, checkFieldConstraints } from '@zarel-ai/contract';
import schema from '@zarel-ai/contract/schema.json' with { type: 'json' };
```

- **The entry** names the parser (`ContractParser`), the authorization grammar (`iterateGrants`, `selectAll`, `selectOnly`, `selectorOf`, `qualifiersFor`, …),
  the field-constraint checker (`checkFieldConstraints`, `fieldConstraintChecker`, `validateFieldConstraints`, `getFieldType`), the locale helpers
  (`localeFromFilename`, `resolveReferenceDisplayField`, `SUPPORTED_LOCALES`) and the section vocabulary (`CONTRACT_SECTION_NAMES`). `src/index.ts` is the list.
  For a client that reads a contract it authors: a grant statement's `statementAction` and `statementQualifiers` (over `ContractGrant`), whether a check
  asks a person (`asksAHuman`), a field's options from the field they name (`resolveFieldOptions`), a locale sidecar (`parseContractSemantic`) and what
  the model may see of each field (`fieldModelVisibility`).
- **No other subpath is exported.** The engine's wide model is `@zarel-ai/contract-model`, internal and never published.
- **Bundled:** the tarball carries the internals it needs and depends on `zod` and `yaml` only.

Validating a contract offline is `@zarel-ai/contract-validate`.
