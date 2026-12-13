# @zarel-ai/expression-core

The Zarel expression language — the grammar, the AST, and the AOT compiler.

**Layer:** 0 (Shared Kernel) · **Dependencies:** `@zarel-ai/core` only

This package holds the *shape* of the language. Anything that is **data** — the function
registry, the field-type temporal classification — is consumed through the DI ports in
[`src/ports.ts`](./src/ports.ts) and supplied by L1 (`@zarel-ai/expression-engine`), so
no downward graph edge exists.

## Key Exports

- **`ExpressionAST`** — the 8 parser node types plus the 5 temporal shapes produced by the
  downstream type-directed rewrite
- **`createCompiler(ports)`** — build a compiler bound to a set of ports; the returned
  function compiles an `ExpressionAST` into a synchronous `CompiledExpression`
- **`ExecutionContext`** — the evaluation seam a compiled expression reads through
- **`extractDependencies`** — the field/collection dependencies of an AST

## Testing

```bash
npm test -w @zarel-ai/expression-core
```
