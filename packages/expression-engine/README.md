# @zarel-ai/expression-engine

Expression DSL for Zarel computed fields — parse, compile (in-memory), validate,
and analyze cross-entity dependencies.

**Layer:** 1 (Infrastructure) · **Dependencies:** `@zarel-ai/core`, `expr-eval-fork`

Dependency-pure: no database, no network. Compiling an expression to SQL is not
part of this package, so it carries no database client.

## Key Exports

- **`.`** — the barrel: `parseExpression`, `compileExpression`, `validateExpression`,
  `DependencyGraph`, temporal + type-inference helpers, and the AST types.
- **`./analyzer`** — `buildDependencyGraph` (build a computed-field dependency graph).
- **`./validator`** — `validateAllComputedFields` + `ValidatableEntity` (semantic
  computed-field checks).

## Testing

```bash
npm test -w @zarel-ai/expression-engine
```
