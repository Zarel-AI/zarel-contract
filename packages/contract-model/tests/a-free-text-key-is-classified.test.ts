// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * GATE — the census of the structural plane's human-language prose (`docs/policies/contracts.md` §9m, built the way §10's
 * expression-site table is). It reads the schema the parser publishes and nothing outside this package, so it runs the same
 * in the monorepo and in the public snapshot of `authoring/`, which holds no `docs/policies/`.
 *
 * The walk is over the JSON Schema the parser's own schema publishes (`build-schema.cjs`'s options), never a list of
 * sections: every string the structural file admits without a closed form (no `enum`, `const`, `pattern` or `format`) is
 * either marked on the schema itself (`modelDirected` / `canonicalMessage`, `src/schemas/text-kind.ts`) and then a row of
 * `ROWS` below, which cites the policy section that sanctions the key as its reason; or declared as something that is NOT prose, with its reason; or recorded in the
 * exclusion ledger, which names each key that still holds prose no policy names. A `z.string()` added anywhere in the language
 * fails here until its author states which it is; a person's text then belongs in the i18n sidecars, never in the structural file.
 *
 * Beyond an unclassified key it fails on: a mark with no row, a row with no mark, a declared kind that matches nothing (the
 * lists only shrink) and an exclusion that no longer fires. That a policy's words still name a row's keys is a review of the
 * document, not a behaviour of the language, so no test reads the policy.
 */
import { z } from 'zod';
import { SystemContractSchema } from '../src/parser/contract-schema.js';
import { CANONICAL_MESSAGE, MODEL_DIRECTED, TEXT_KIND_KEY } from '../src/schemas/text-kind.js';

interface Node { [key: string]: unknown }
const asNode = (v: unknown): Node | undefined => (typeof v === 'object' && v !== null ? v as Node : undefined);

/** Every free string of the schema, by normalized path, with the mark it carries. */
const free = new Map<string, string | undefined>();
function walk(n: unknown, path: string): void {
    const node = asNode(n);
    if (node === undefined) return;
    if (node.type === 'string' && node.enum === undefined && node.const === undefined && node.pattern === undefined && node.format === undefined) {
        const key = path.replace(/\[\d+\]/g, '[*]');
        const mark = node[TEXT_KIND_KEY] as string | undefined;
        // A path is marked only when EVERY occurrence of it is (a union branch cannot mask another's).
        free.set(key, free.has(key) && free.get(key) !== mark ? undefined : mark);
    }
    for (const [k, v] of Object.entries(node)) {
        if (k === 'properties') for (const [pk, pv] of Object.entries(asNode(v) ?? {})) walk(pv, `${path}.${pk}`);
        else if (k === 'items') walk(v, `${path}[]`);
        else if (k === 'additionalProperties') walk(v, `${path}{}`);
        else if (k === 'anyOf' || k === 'oneOf' || k === 'allOf') for (const m of v as unknown[]) walk(m, path);
    }
}
walk(z.toJSONSchema(SystemContractSchema, { unrepresentable: 'any', io: 'input' }), '$');

interface Kind { readonly kind: string; readonly reason: string; readonly paths: readonly string[] }
/** What a free string is when it is not prose, by its exact path: read by the program, never briefed to the model nor shown to a person. A path states itself; a suffix never classifies a new key. */
const NOT_PROSE: readonly Kind[] = [
    {
        kind: 'expression',
        reason: 'a program in the expression grammar (or a condition on it), judged at publish and evaluated by the engine',
        paths: [
            '$.authorization[].grants[].actions[]{}.fields.only[].transitions.only[].when',
            '$.authorization[].grants[].actions[]{}.transitions.only[].transitions.only[].when',
            '$.authorization[].grants[].actions[]{}.when',
            '$.capabilities[].config.rules[].condition',
            '$.entities[].checks[].details[].expression',
            '$.entities[].checks[].exclusive.where',
            '$.entities[].checks[].expression',
            '$.entities[].checks[].limit.max',
            '$.entities[].checks[].limit.where',
            '$.entities[].fields[].binding.rule',
            '$.entities[].fields[].compute.expression',
            '$.entities[].fields[].constraints.unique_where',
            '$.events.rules[].condition',
            '$.events.rules[].do[].payload.include[]',
            '$.events.rules[].do[].payload{}',
            '$.events.rules[].do[].variables[].from',
            '$.flows[].on_completion[].condition',
            '$.flows[].on_completion[].context_data{}',
            '$.flows[].steps[].condition',
            '$.flows[].trigger.inputs[].constraints.unique_where',
            '$.mcp_servers[].allowed_tools[].checks[].expression',
            '$.mcp_servers[].allowed_tools[].inputs[].binding.rule',
            '$.schemas[].fields[].constraints.unique_where',
        ],
    },
    {
        kind: 'name',
        reason: 'the name of a declared thing (an entity, field, transition, flow, capability, event, schedule, role or key), resolved against the contract',
        paths: [
            '$.actions[].effects.writes[].field',
            '$.actions[].type',
            '$.authorization[].grants[].actions[]{}.checks.only[]',
            '$.authorization[].grants[].actions[]{}.fields.only[].field',
            '$.authorization[].grants[].actions[]{}.fields.only[].transitions.only[].transition',
            '$.authorization[].grants[].actions[]{}.transitions.only[].field',
            '$.authorization[].grants[].actions[]{}.transitions.only[].transitions.only[].transition',
            '$.capabilities[].config.captures[]',
            '$.capabilities[].config.event_name',
            '$.capabilities[].config.schema_ref',
            '$.capabilities[].config.target',
            '$.constraints[].applies_to[]',
            '$.entities[].checks[].on[].transition',
            '$.entities[].fields[].options_from',
            '$.entities[].fields[].transitions[].name',
            '$.events.rules[].do[].as_role',
            '$.events.rules[].do[].emit',
            '$.events.rules[].do[].start',
            '$.events.rules[].entity',
            '$.events.rules[].field',
            '$.events.rules[].fields[]',
            '$.events.rules[].flow',
            '$.events.rules[].from',
            '$.events.rules[].schedule',
            '$.events.rules[].to',
            '$.flows[].steps[].capability',
            '$.flows[].steps[].depends_on[]',
            '$.flows[].steps[].output_key',
            '$.flows[].trigger.intent',
            '$.metadata.name',
        ],
    },
    {
        kind: 'value',
        reason: 'a value of data the contract declares: an option of an enum, a regular expression, a value a transition sets or an output format',
        paths: [
            '$.capabilities[].config.format',
            '$.capabilities[].config.output_schema',
            '$.entities[].fields[].constraints.pattern',
            '$.entities[].fields[].options[]',
            '$.entities[].fields[].transitions[].opens.outcomes{}.set[].value',
            '$.flows[].trigger.inputs[].constraints.pattern',
            '$.flows[].trigger.inputs[].options[]',
            '$.mcp_servers[].allowed_tools[].inputs[].options[]',
            '$.mcp_servers[].allowed_tools[].outputs[].options[]',
            '$.schemas[].fields[].constraints.pattern',
            '$.schemas[].fields[].options[]',
        ],
    },
    {
        kind: 'configuration',
        reason: 'a setting an adapter reads: a model, a model provider, an identity issuer or directory, a source URI, a time zone, a locale, a cron line, a duration or a domain',
        paths: [
            '$.authorization[].grants[].actions[]{}.providers.only[]',
            '$.embeddings.services[].model',
            '$.entities[].fields[].transitions[].after.span',
            '$.entities[].fields[].transitions[].after.unit',
            '$.entities[].records.sync.source',
            '$.events.rules[].offset',
            '$.identity.upstreams[].directory',
            '$.identity.upstreams[].issuer',
            '$.llm.services[].model',
            '$.metadata.domain',
            '$.schedules[].cron',
            '$.schedules[].timezone',
            '$.timezone',
            '$.treatment.locale',
            '$.treatment.profiles[].locale',
        ],
    },
];

/**
 * THE CENSUS: each row is the prose a policy sanctions at these keys. `policy` and `heading` cite the section that sanctions
 * them: the row's reason, read by a person, never by a test.
 */
interface Row { readonly mark: string; readonly paths: readonly string[]; readonly policy: string; readonly heading: string }
const ROWS: readonly Row[] = [
    {
        mark: MODEL_DIRECTED, policy: 'contracts.md', heading: '## 9l.',
        paths: ['$.treatment.persona', '$.treatment.instructions[]', '$.treatment.profiles[].persona', '$.treatment.profiles[].instructions[]'],
    },
    {
        mark: MODEL_DIRECTED, policy: 'contracts.md', heading: '## 9m.',
        paths: [
            '$.treatment.topic_scope.description', '$.treatment.topic_scope.off_topic_instruction',
            '$.treatment.profiles[].topic_scope.description', '$.treatment.profiles[].topic_scope.off_topic_instruction',
        ],
    },
    {
        mark: MODEL_DIRECTED, policy: 'contracts.md', heading: '## 9m.',
        paths: [
            '$.mcp_servers[].allowed_tools[].description', '$.schemas[].description', '$.schemas[].fields[].description',
            '$.capabilities[].description', '$.capabilities[].config.prompt_template', '$.flows[].trigger.inputs[].description',
        ],
    },
    {
        mark: CANONICAL_MESSAGE, policy: 'channels.md', heading: '## 5.',
        paths: ['$.channels[].templates[].body'],
    },
];

/**
 * The exclusion ledger: prose the structural plane still holds that NO policy names. Each entry says what the key is and
 * why no row sanctions it; it leaves the ledger with the change that gives the key a policy or moves its text to the sidecars.
 * It is §10's exclusion ledger for this census, and it is reported, never a place to put a new key.
 */
interface Exclusion { readonly path: string; readonly why: string }
const EXCLUSIONS: readonly Exclusion[] = [
    { path: '$.entities[].checks[].details[].label', why: 'the label of a check detail an approver reads: no policy names it' },
    { path: '$.channels[].templates[].variables[].example', why: 'the example value a provider is filed the template with: no policy names it' },
    { path: '$.capabilities[].config.on_low_confidence.fallback', why: 'what a flow answers under its confidence threshold: no policy names it' },
];

const kindOf = (path: string): Kind | undefined => NOT_PROSE.find((k) => k.paths.includes(path));
const rowOf = (path: string): Row | undefined => ROWS.find((r) => r.paths.includes(path));
const excludedOf = (path: string): Exclusion | undefined => EXCLUSIONS.find((e) => e.path === path);

describe('a free-text key of the structural plane says who reads it', () => {
    const paths = [...free.keys()];

    it('walked the whole language', () => {
        expect(paths.length).toBeGreaterThan(50);
        expect([...free.values()].filter((m) => m === MODEL_DIRECTED).length).toBeGreaterThan(10);
    });

    it('holds no free string that is neither a row of the census, nor declared not to be prose, nor recorded in the exclusion ledger', () => {
        const unclassified = paths.filter((p) => free.get(p) === undefined && kindOf(p) === undefined && excludedOf(p) === undefined);
        expect(unclassified).toEqual([]);
    });

    it('marks exactly the keys the census has a row for, with the row\'s own mark', () => {
        const marked = paths.filter((p) => free.get(p) !== undefined);
        expect(marked.filter((p) => rowOf(p) === undefined)).toEqual([]);
        expect(ROWS.flatMap((r) => r.paths.filter((p) => free.get(p) !== r.mark))).toEqual([]);
    });

    it('holds no kind that matches nothing and no exclusion that no longer fires', () => {
        const unmarked = paths.filter((p) => free.get(p) === undefined);
        expect(NOT_PROSE.flatMap((k) => k.paths.filter((p) => !unmarked.includes(p)))).toEqual([]);
        expect(EXCLUSIONS.filter((e) => !unmarked.includes(e.path)).map((e) => e.path)).toEqual([]);
    });

    it('marks nothing with a kind other than the two the census knows', () => {
        expect([...free.values()].filter((m) => m !== undefined && m !== MODEL_DIRECTED && m !== CANONICAL_MESSAGE)).toEqual([]);
    });
});
