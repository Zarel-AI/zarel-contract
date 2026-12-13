# @zarel-ai/core

Shared kernel — foundational types and utilities used by every other package.

**Layer:** 0 (Shared Kernel) · **Dependencies:** none

## Key Exports

- **`Result<T,E>`** — Functional error handling (`ok`, `err`, `map`, `flatMap`, `unwrapOr`)
- **Branded types** — `TenantId`, `UserId`, `EntityId`, `IntentId`, `SessionId`, `EntityName`
- **`DomainError` hierarchy** — `ValidationError`, `NotFoundError`, `PermissionDeniedError`, `ConflictError`, `InfrastructureError`
- **`Guard`** — Invariant validation utility
- **Structured logger** — RFC 5424 compliant, JSON/text output, no PII

## Testing

```bash
npm test -w @zarel-ai/core
```

## Further Reading

See [AGENTS.md](./AGENTS.md) for architecture rules and coding guidelines.
