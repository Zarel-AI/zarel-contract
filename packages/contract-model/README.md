# @zarel-ai/contract-model

The contract's model (`private`: `@zarel-ai/contract` and `@zarel-ai/contract-validate` bundle it): domain types, Zod validation schemas, the YAML parser and serializer. `@zarel-ai/contract` is its public face.

**Layer:** 0 (Shared Kernel) · **Dependencies:** `core`

## Key Exports

- **Domain types** — `EntityRecord`, `EntityWithDetails`, `FieldRecord`, `PolicyRecord`, `RoleRecord`, `UserRoleRecord`, `UserContext`, `SystemContract`, `AssistantConfig`, `StateMachineConfig`
- **Zod schemas** — `EntitySchema`, `SystemContractSchema`, `SkillSchema`, `LLMCompilationResponseSchema`, `IntentSchema`
- **`EntitySerializer`** — YAML round-trip (`toYAML` / `fromYAML`)
- **`ContractParser`** — Validates and parses YAML contracts

## Testing

```bash
npm test -w @zarel-ai/contract-model    # ~362 tests
```

## Further Reading

See [AGENTS.md](./AGENTS.md) for architecture rules and coding guidelines.
