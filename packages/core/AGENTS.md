# AGENTS.md — @zarel-ai/core

Shared kernel (Layer 0, publishable, MIT): `Result`, branded IDs, the `DomainError` hierarchy,
`Guard`, `hasKey` / `KeyTable`, and the structured logger. The exports are `src/index.ts`.

- Zero runtime dependencies — keep it that way. Publishable, so it never imports
  `runtime/packages/` (`publishable-packages-no-private-runtime-imports`); private helpers belong in
  `@zarel-ai/platform-utils` (ADR-0123).
- The logger is the one module that touches Node (`process.stderr`, `LOG_LEVEL` / `LOG_FORMAT` /
  `LOG_ENVIRONMENT`). Add no other I/O.
- How to use `Result` and branded types: `docs/policies/code-patterns.md` §1–2. Logging:
  `docs/policies/engineering-process.md` §6.

## Testing

npm test -w @zarel-ai/core
