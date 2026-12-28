# zarel-contract

The contract language of [Zarel](https://zarel.ai), a platform for building AI agents.
What the agent can do and who authorizes it is in a contract, and an engine checks each action against it before it runs: code, not AI.
This repository holds the language: how a contract is parsed, validated and checked, and the skill that teaches an AI agent to write one.

| package | what it is |
|---|---|
| [`@zarel-ai/contract`](packages/contract) | The language as a client uses it: the parser, the authorization grammar, the field-constraint checker, the locale helpers and the JSON Schema (`@zarel-ai/contract/schema.json`). |
| [`@zarel-ai/contract-validate`](packages/contract-validate) | Offline validation of a contract's YAML, with the same checks the engine runs when a contract is published. |
| [`@zarel-ai/contract-design`](packages/contract-design) | The `zarel-contract-design` skill (`SKILL.md`, the schema and the offline validator), published at the version of `contract`, and installed for any agent with `npx skills sync` (its README). |
| [`@zarel-ai/contract-templates`](packages/contract-templates) | Complete contracts, each with its labels (en, es), sample data and request, ready to publish, and the index that says what each one is. |

Only those four are published. `contract-model`, `core`, `expression-core`, `expression-engine` and `temporal-zones` are
`private`: their source is here because this repository builds itself, and the published packages carry them bundled.

## Building and testing

The repository is one npm workspace. Each package builds and tests on its own, on Node 22.12 or later:

```bash
cd packages/contract   # or any other package
npm install
npm test
npm run build
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Every commit needs a `Signed-off-by:` line, under the
[Developer Certificate of Origin](DCO).

## License

MIT © 2026 Nicolas Moreno. See [LICENSE](LICENSE).
