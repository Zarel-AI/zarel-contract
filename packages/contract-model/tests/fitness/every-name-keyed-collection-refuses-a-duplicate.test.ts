// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * EVERY NAME-KEYED COLLECTION REFUSES A DUPLICATE.
 *
 * A contract is a set of NAMED declarations and every consumer keys them by that name. Declaring
 * one name twice is not a contract with two things in it; it is a contract whose meaning depends
 * on which reader wins, and the readers disagree -- some take the first, some the last, and
 * `mode=upsert` overwrites one with the other on the way to storage.
 *
 * WHY THIS IS BEHAVIOURAL AND NOT A READING OF THE SCHEMAS.
 *
 * Because reading them gave the wrong answer in BOTH directions, and that measurement is what put
 * a fitness test here rather than a lint over `.refine(`:
 *
 *   - three of the four arrays a `.refine(` regex called "guarded" carry a refinement about
 *     something else entirely -- the trigger's type for `flows[].trigger.inputs` -- and the one real uniqueness rule near `entities[].fields`
 *     sits on the PARENT object and is about `checks`;
 *   - two collections the regex could not see at all, `capabilities[]` (a discriminated union)
 *     and `events.rules[]`, turned out to hold the rule already.
 *
 * So the assertion is: hand the parser a document that declares one name twice, and require a
 * refusal. HOWEVER it refuses. Fifteen of these collections refuse through a hand-written rule of
 * their own with its own wording, and this gate does not ask them to change: what has to be stated
 * once is the QUESTION, not the check.
 *
 * AND THE IDENTITY KEY IS NOT ALWAYS `name`. Keyed on that literal string, this gate reported a
 * clean sweep while `channels[].templates[].id` accepted a duplicate — an `id` mapped straight to
 * `template_id` in the persisted aggregate. `IDENTITY_KEYS` is the decision that fixes it, and it
 * is a hand-written list on purpose: which keys ARE an identity is a judgement about the language,
 * not a fact derivable from it. Adding a fourth is a commitment; the population under each is
 * still derived.
 *
 * THE POPULATION IS DERIVED, WHICH IS THE HALF THAT ROTS.
 *
 * `nameKeyedCollections()` walks `SystemContractSchema` itself. A hand-written list is the defect
 * this gate exists to catch, one level up: the eleventh gap would be added beside a list that does
 * not mention it and this file would stay green. So a collection with no witness FAILS -- adding
 * `foo[].name` to the language means adding a witness here, and there is no allowlist.
 *
 * Its own instrument has been wrong FIVE times, and only two of them were caught by this file:
 *
 *   - keyed by node instead of by (path, node) it lost `capabilities[].name` to a schema reused
 *     elsewhere, and looking only for an object element it could not see a union's members at all
 *     — both caught by the witnesses below disagreeing with the walk;
 *   - it could not see through `z.lazy` (`_def.getter`) or `z.intersection` (`_def.left`/`right`),
 *     and `z.lazy` is already in this tree. NO witness could catch that, because a collection the
 *     walk cannot see needs no witness — the population and the obligation come from the same
 *     derivation, so a hole in it is invisible from inside. `/code-review xhigh` found it;
 *   - it followed a pipe through one side only, so a collection under `z.preprocess` (which this
 *     package uses) was invisible the same way, and its `seen` key was the path alone, because the
 *     `_zod.id` it read is undefined on the pinned zod, so it never entered a union option or an
 *     intersection half that was not an array element. A mutant planting the first in the contract
 *     schema found it, and `/code-review xhigh` the second.
 *
 * WHAT THAT LEAVES. This gate's promise is "every collection the walk can REACH has a witness and
 * refuses", and the walk now handles optional/default/effects/pipes/lazy/union/intersection/record.
 * A wrapper zod adds later, or one nobody has used here yet, is still a way to be outside it — so
 * `walks through the wrappers the schema actually uses` below pins the reachable shapes against
 * hand-built schemas, which is the one clause a hole in the derivation cannot silence.
 */
import { z } from 'zod';
import { hasKey } from '@zarel-ai/core';
import { ContractParser } from '../../src/parser/contract-parser';
import { SystemContractSchema } from '../../src/parser/contract-schema';

/**
 * Peel `.optional()` / `.default()` / effect / `z.lazy` wrappers until a schema node is reached.
 *
 * `getter` IS ONE OF THEM, and leaving it out is how this walk's "no allowlist" claim was false
 * for a third of a day. `z.lazy` reports `type: 'lazy'` and carries neither `innerType` nor
 * `schema` nor `in` — measured on the pinned zod — so the walk stopped dead at every lazy node and
 * returned silently. `flow-schemas.ts` already wraps two schemas in `z.lazy`, so a `foo[].name`
 * added under one would never appear here, would need no witness, and this file would stay green:
 * exactly the eleventh gap this gate exists to make impossible, one instrument level up. Found by
 * `/code-review xhigh`, which the witnesses could not catch because none of them is lazy.
 *
 * A PIPE IS NOT PEELED, because it has two sides and either can hold the collection:
 * `z.preprocess(fn, schema)` is `pipe(transform, schema)`, `.transform(fn)` is `pipe(schema,
 * transform)`, and `.pipe(other)` can narrow either way. Peeling it to one side lost every
 * collection on the other, so `pipeSides` walks both, as an intersection's two halves are.
 */
function unwrap(schema: any): any {
    let cur = schema;
    for (let i = 0; i < 20; i++) {
        const def = cur?._def ?? cur?.def;
        if (!def) return cur;
        if (def.innerType) { cur = def.innerType; continue; }
        if (def.schema) { cur = def.schema; continue; }
        if (typeof def.getter === 'function') { cur = def.getter(); continue; }
        return cur;
    }
    return cur;
}

/** Both sides of a pipe, or none when `def` is not one. */
function pipeSides(def: any): any[] {
    return def?.in !== undefined && def?.out !== undefined ? [def.in, def.out] : [];
}

function typeOf(schema: any): string | undefined {
    const def = schema?._def ?? schema?.def;
    return def?.type ?? def?.typeName;
}

/**
 * The object schemas an array element can actually be -- one, or every member of a union.
 *
 * The union case is not hypothetical: `capabilities[]` is a `z.discriminatedUnion` whose every
 * member carries a `name`, and a walk that looked only for an object called it absent from a
 * population it described as derived.
 */
function elementObjects(element: any, visited: Set<unknown> = new Set()): any[] {
    // A union or a pipe can reach itself through `z.lazy` without passing an object, and with no
    // guard that recursed until the stack overflowed (`z.lazy(() => z.union([named, U]))`). The guard
    // is on the node as REACHED, before unwrapping: a lazy getter may build a fresh node on every call.
    if (visited.has(element)) return [];
    visited.add(element);
    const node = unwrap(element);
    const type = typeOf(node);
    if (type === 'object' || type === 'ZodObject') return [node];
    const def = node?._def ?? node?.def;
    if (def?.options) return [...def.options].flatMap((option: any) => elementObjects(option, visited));
    // An intersection carries `left`/`right` and no `options`; both halves can declare a `name`.
    if (def?.left !== undefined) return [...elementObjects(def.left, visited), ...elementObjects(def.right, visited)];
    return pipeSides(def).flatMap((side: any) => elementObjects(side, visited));
}

function shapeOf(node: any): Record<string, unknown> {
    return (typeof node.shape === 'function' ? node.shape() : node.shape) ?? {};
}

/**
 * THE KEYS THAT ARE AN IDENTITY, which is a DECISION and therefore written down rather than
 * derived. Censused across the whole schema: `name` on 24 collections, `id` on one
 * (`channels[].templates[]`) and `namespace` on one (`mcp_servers[]`). Keying the population on
 * the literal string `name` left both of the others outside the gate, and one of them —
 * `templates[].id` — was accepting duplicates while this file reported a clean sweep. A key is on
 * this list when a repeat of it means two declarations claiming one slot; adding a fourth is a
 * commitment, and removing one is a re-scope.
 */
const IDENTITY_KEYS = ['name', 'id', 'namespace'] as const;

/** Every `<path>[].<identity key>` the contract schema declares, in sorted order. */
export function nameKeyedCollections(): string[] {
    return walkFrom(SystemContractSchema);
}

/** The same walk over an arbitrary root, so the wrapper control can drive it directly. */
export function walkFrom(root: unknown): string[] {
    const found = new Set<string>();
    // KEYED BY (path, node) AND NOT BY NODE. Keyed by node alone, a schema reused at two paths is
    // walked once and the second path never appears -- which is how the first draft of this walk
    // silently lost `capabilities[].name`. And the node is the OBJECT, not an id read off it: the
    // key was `node._zod.id`, which the pinned zod leaves undefined, so it was the path alone and
    // every union option and intersection half after the first, all at the same path, read as
    // already seen. Measured: a field `z.union([z.object({ list: z.array(named) }), z.string()])`
    // yielded nothing.
    const seen = new Map<string, Set<unknown>>();

    function walk(schema: any, path: string, depth: number): void {
        if (depth > 8 || schema == null) return;
        const node = unwrap(schema);
        const atPath = seen.get(path) ?? new Set<unknown>();
        if (atPath.has(node)) return;
        seen.set(path, atPath.add(node));

        const type = typeOf(node);
        const def = node?._def ?? node?.def;
        if (type === 'object' || type === 'ZodObject') {
            for (const [k, v] of Object.entries(shapeOf(node))) walk(v, `${path}.${k}`, depth + 1);
            return;
        }
        if (type === 'array' || type === 'ZodArray') {
            for (const element of elementObjects(def.element ?? def.type)) {
                const shape = shapeOf(element);
                for (const key of IDENTITY_KEYS) if (hasKey(shape, key)) found.add(`${path}[].${key}`);
                for (const [k, v] of Object.entries(shape)) walk(v, `${path}[].${k}`, depth + 1);
            }
            return;
        }
        if (def?.options) { for (const option of def.options) walk(option, path, depth + 1); return; }
        if (def?.left !== undefined) { walk(def.left, path, depth + 1); walk(def.right, path, depth + 1); return; }
        const sides = pipeSides(def);
        if (sides.length > 0) { for (const side of sides) walk(side, path, depth + 1); return; }
        if (type === 'record' || type === 'ZodRecord') { walk(def.valueType, `${path}.*`, depth + 1); }
    }

    walk(root, '', 0);
    return [...found].sort();
}

// THE WITNESSES. One per derived collection: a document that is VALID, and the same document with
// that collection's `name` declared twice. Both halves matter -- a `base` that does not parse would
// make its `dup` refuse for the wrong reason, and this suite would report a rule that is not there.

const ENTITY = 'entities:\n  - name: orders\n    fields:\n      - name: note\n        type: string\n';
const ACTION = 'actions:\n  - name: a1\n    entity: orders\n    type: create\n    effects:\n      writes:\n        - entity: orders\n          field: note\n';
const CAP = '  - name: cap1\n    type: observability\n    config:\n      captures: [step_id]\n';
const STEP = (n: string): string => `      - name: ${n}\n        capability: cap1\n        input: {}\n`;
const FLOW = (name: string, steps: string, tail = ''): string =>
    `  - name: ${name}\n    trigger:\n      type: conversational\n      intent: go\n    steps:\n${steps}${tail}`;
/** A flow a rule may start: a rule starts only a headless one. */
const HEADLESS_FLOW = (name: string, steps: string): string =>
    `  - name: ${name}\n    trigger:\n      type: headless\n    steps:\n${steps}`;
const PRELUDE = `${ENTITY}${ACTION}capabilities:\n${CAP}`;
const FLOWS = (body: string): string => `flows:\n${body}`;
const CHANNEL = (name: string, tpl = ''): string => `  - name: ${name}\n    transport: desk\n${tpl}`;
const TEMPLATE = (vars: string): string =>
    `    templates:\n      - id: t-one\n        version: 1\n        body: hello\n        variables:\n${vars}`;
const MCP = (tools: string): string =>
    'mcp_servers:\n  - namespace: ext\n    transport: http\n    url: https://example.test/mcp\n'
    + `    auth:\n      as: tenant\n      type: bearer\n    allowed_tools:\n${tools}`;
const RULE = (n: string): string =>
    `    - name: ${n}\n      on: record.created\n      entity: orders\n      do:\n`
    + '        - type: flow\n          start: f1\n          payload: {}\n';

/** A rule sending a message, with the variables as given. */
const MESSAGE_RULE = (vars: readonly string[]): string =>
    '    - name: m1\n      on: record.created\n      entity: orders\n      do:\n'
    + '        - type: message\n          as_role: bot\n          to: owner\n          channel: tg\n          template: t-one\n          variables:\n'
    + vars.map((v) => `            - { name: ${v}, from: note }\n`).join('');

const SCHEDULE = (n: string): string => `  - name: ${n}\n    cron: "0 2 * * *"\n`;

const WITNESSES: Record<string, { base: string; dup: string }> = {
    '.actions[].name': {
        base: ENTITY + ACTION,
        dup: `${ENTITY}${ACTION}  - name: a1\n    entity: orders\n    type: update\n    effects:\n      writes:\n        - entity: orders\n          field: note\n`,
    },
    '.capabilities[].name': {
        base: PRELUDE + FLOWS(FLOW('f1', STEP('s1'))),
        dup: `${ENTITY}${ACTION}capabilities:\n${CAP}${CAP}` + FLOWS(FLOW('f1', STEP('s1'))),
    },
    '.channels[].name': {
        base: `channels:\n${CHANNEL('web')}`,
        dup: `channels:\n${CHANNEL('web')}${CHANNEL('web')}`,
    },
    '.channels[].templates[].variables[].name': {
        base: `channels:\n${CHANNEL('web', TEMPLATE('          - name: v1\n'))}`,
        dup: `channels:\n${CHANNEL('web', TEMPLATE('          - name: v1\n          - name: v1\n'))}`,
    },
    '.constraints[].name': {
        base: 'constraints:\n  - name: k1\n    type: compliance\n    rule: audit_trail\n',
        dup: 'constraints:\n  - name: k1\n    type: compliance\n    rule: audit_trail\n'
            + '  - name: k1\n    type: compliance\n    rule: audit_trail\n',
    },
    '.embeddings.services[].name': {
        base: 'embeddings:\n  services:\n    - name: emb\n      provider: openai\n      model: text-embed\n',
        dup: 'embeddings:\n  services:\n    - name: emb\n      provider: openai\n      model: text-embed\n'
            + '    - name: emb\n      provider: local\n      model: minilm\n',
    },
    '.entities[].fields[].transitions[].name': {
        base: 'entities:\n  - name: tickets\n    fields:\n      - { name: status, type: enum, options: [open, closed], default: open, transitions: [{ name: open->closed }] }\n',
        dup: 'entities:\n  - name: tickets\n    fields:\n      - { name: status, type: enum, options: [open, closed], default: open, transitions: [{ name: open->closed }, { name: open->closed }] }\n',
    },
    '.payments.services[].name': {
        base: 'payments:\n  services:\n    - name: cobros\n      provider: acme\n      modes: [one_time]\n      currency: USD\n',
        dup: 'payments:\n  services:\n    - name: cobros\n      provider: acme\n      modes: [one_time]\n      currency: USD\n'
            + '    - name: cobros\n      provider: other\n      modes: [recurring]\n      currency: USD\n',
    },
    '.entities[].name': {
        base: ENTITY,
        dup: `${ENTITY}  - name: orders\n    fields:\n      - name: other\n        type: string\n`,
    },
    '.entities[].checks[].name': {
        base: `${ENTITY}    checks:\n      - name: c1\n        on: [{ kind: verb, verb: create }]\n        message: nope\n`,
        dup: `${ENTITY}    checks:\n      - name: c1\n        on: [{ kind: verb, verb: create }]\n        message: nope\n`
            + '      - name: c1\n        on: [{ kind: verb, verb: update }]\n        message: nope2\n',
    },
    '.entities[].fields[].name': {
        base: ENTITY,
        dup: 'entities:\n  - name: orders\n    fields:\n      - name: note\n        type: string\n'
            + '      - name: note\n        type: number\n',
    },
    '.events.rules[].name': {
        base: `${PRELUDE}events:\n  rules:\n${RULE('r1')}${FLOWS(HEADLESS_FLOW('f1', STEP('s1')))}`,
        dup: `${PRELUDE}events:\n  rules:\n${RULE('r1')}${RULE('r1')}${FLOWS(HEADLESS_FLOW('f1', STEP('s1')))}`,
    },
    '.events.rules[].do[].variables[].name': {
        base: `${ENTITY}events:\n  rules:\n${MESSAGE_RULE(['v1'])}`,
        dup: `${ENTITY}events:\n  rules:\n${MESSAGE_RULE(['v1', 'v1'])}`,
    },
    '.schedules[].name': {
        base: `timezone: Europe/Madrid\nschedules:\n${SCHEDULE('nightly')}`,
        dup: `timezone: Europe/Madrid\nschedules:\n${SCHEDULE('nightly')}${SCHEDULE('nightly')}`,
    },
    '.flows[].name': {
        base: PRELUDE + FLOWS(FLOW('f1', STEP('s1'))),
        dup: PRELUDE + FLOWS(FLOW('f1', STEP('s1')) + FLOW('f1', STEP('s2'))),
    },
    '.flows[].steps[].name': {
        base: PRELUDE + FLOWS(FLOW('f1', STEP('s1'))),
        dup: PRELUDE + FLOWS(FLOW('f1', STEP('s1') + STEP('s1'))),
    },
    '.flows[].on_completion[].name': {
        base: PRELUDE + FLOWS(FLOW('f1', STEP('s1'),
            '    on_completion:\n      - name: c1\n')),
        dup: PRELUDE + FLOWS(FLOW('f1', STEP('s1'),
            '    on_completion:\n      - name: c1\n'
            + '      - name: c1\n')),
    },
    '.flows[].trigger.inputs[].name': {
        base: `${PRELUDE}flows:\n  - name: f1\n    trigger:\n      type: conversational\n      intent: go\n`
            + `      inputs:\n        - name: i1\n          type: string\n    steps:\n${STEP('s1')}`,
        dup: `${PRELUDE}flows:\n  - name: f1\n    trigger:\n      type: conversational\n      intent: go\n`
            + `      inputs:\n        - name: i1\n          type: string\n        - name: i1\n          type: string\n    steps:\n${STEP('s1')}`,
    },
    '.schemas[].fields[].name': {
        base: `${PRELUDE}${FLOWS(FLOW('f1', STEP('s1')))}schemas:\n  - name: s1\n    fields:\n      - name: f1\n        type: string\n`,
        dup: `${PRELUDE}${FLOWS(FLOW('f1', STEP('s1')))}schemas:\n  - name: s1\n    fields:\n      - name: f1\n        type: string\n      - name: f1\n        type: number\n`,
    },
    '.schemas[].name': {
        base: `${PRELUDE}${FLOWS(FLOW('f1', STEP('s1')))}schemas:\n  - name: s1\n    fields:\n      - name: f1\n        type: string\n`,
        dup: `${PRELUDE}${FLOWS(FLOW('f1', STEP('s1')))}schemas:\n  - name: s1\n    fields:\n      - name: f1\n        type: string\n  - name: s1\n    fields:\n      - name: f1\n        type: string\n`,
    },
    '.llm.services[].name': {
        base: 'llm:\n  services:\n    - name: primary\n      provider: anthropic\n      model: claude-x\n      priority: 0\n',
        dup: 'llm:\n  services:\n    - name: primary\n      provider: anthropic\n      model: claude-x\n      priority: 0\n'
            + '    - name: primary\n      provider: gemini\n      model: gem-x\n      priority: 1\n',
    },
    '.mcp_servers[].allowed_tools[].name': {
        base: MCP('      - name: t1\n'),
        dup: MCP('      - name: t1\n      - name: t1\n'),
    },
    '.mcp_servers[].allowed_tools[].checks[].name': {
        base: MCP('      - name: t1\n        checks:\n          - { name: c1, message: refused }\n'),
        dup: MCP('      - name: t1\n        checks:\n          - { name: c1, message: refused }\n          - { name: c1, message: refused }\n'),
    },
    '.mcp_servers[].allowed_tools[].inputs[].name': {
        base: MCP('      - name: t1\n        inputs:\n          - { name: amount, type: number }\n'),
        dup: MCP('      - name: t1\n        inputs:\n          - { name: amount, type: number }\n          - { name: amount, type: string }\n'),
    },
    '.mcp_servers[].allowed_tools[].outputs[].name': {
        base: MCP('      - name: t1\n        outputs:\n          - { name: order_id, type: string }\n'),
        dup: MCP('      - name: t1\n        outputs:\n          - { name: order_id, type: string }\n          - { name: order_id, type: number }\n'),
    },
    '.identity.upstreams[].name': {
        base: 'identity:\n  upstreams:\n'
            + '    - { name: corp, kind: oidc, issuer: https://id.example.test, client_id: c1, label: { es: Corp, en: Corp } }\n',
        dup: 'identity:\n  upstreams:\n'
            + '    - { name: corp, kind: oidc, issuer: https://id.example.test, client_id: c1, label: { es: Corp, en: Corp } }\n'
            + '    - { name: corp, kind: google, client_id: c2, label: { es: Google, en: Google } }\n',
    },
    '.roles[].name': {
        base: 'roles:\n  - name: agent\n',
        dup: 'roles:\n  - name: agent\n  - name: agent\n',
    },
    '.treatment.profiles[].name': {
        base: 'treatment:\n  profiles:\n    - name: p1\n',
        dup: 'treatment:\n  profiles:\n    - name: p1\n    - name: p1\n',
    },
    '.treatment.topic_scope.hard_refusals.categories[].name': {
        base: 'treatment:\n  topic_scope:\n    hard_refusals:\n      confidence_threshold: 0.6\n'
            + '      categories:\n        - name: c1\n',
        dup: 'treatment:\n  topic_scope:\n    hard_refusals:\n      confidence_threshold: 0.6\n'
            + '      categories:\n        - name: c1\n        - name: c1\n',
    },
    '.channels[].templates[].id': {
        base: `channels:\n${CHANNEL('web', TEMPLATE('          - name: v1\n'))}`,
        dup: 'channels:\n  - name: web\n    transport: desk\n    templates:\n'
            + '      - id: t-one\n        version: 1\n        body: hello\n'
            + '      - id: t-one\n        version: 2\n        body: bye\n',
    },
    '.mcp_servers[].namespace': {
        base: MCP('      - name: t1\n'),
        dup: MCP('      - name: t1\n')
            + '  - namespace: ext\n    transport: http\n    url: https://example.test/mcp2\n'
            + '    auth:\n      as: tenant\n      type: bearer\n    allowed_tools:\n      - name: t2\n',
    },
    '.treatment.profiles[].topic_scope.hard_refusals.categories[].name': {
        base: 'treatment:\n  profiles:\n    - name: p1\n      topic_scope:\n        hard_refusals:\n'
            + '          confidence_threshold: 0.6\n          categories:\n            - name: c1\n',
        dup: 'treatment:\n  profiles:\n    - name: p1\n      topic_scope:\n        hard_refusals:\n'
            + '          confidence_threshold: 0.6\n          categories:\n'
            + '            - name: c1\n            - name: c1\n',
    },
};

function parses(yaml: string): { ok: boolean; message?: string } {
    try {
        ContractParser.parse(yaml);
        return { ok: true };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}

describe('every name-keyed collection refuses a duplicate', () => {
    const collections = nameKeyedCollections();

    // NON-VACUITY. A walk that returned nothing -- a Zod upgrade renaming `_def`, a `shape` that
    // stopped being enumerable -- would make every clause below pass over an empty set. The floor
    // is the count measured when this was written; a floor and not an equality, because ADDING a
    // named collection is ordinary and must not fail here. Losing twenty of them is not ordinary.
    it('derives a non-empty population from the schema itself', () => {
        expect(collections.length).toBeGreaterThanOrEqual(26);
    });

    // THE HALF THAT ROTS. A collection with no witness is not "not yet covered" -- it is the
    // eleventh gap, added beside a list that does not mention it. There is no allowlist.
    it('has a witness for every collection the schema declares', () => {
        expect(collections.filter((c) => !hasKey(WITNESSES, c))).toEqual([]);
    });

    // AND THE OTHER DIRECTION: a witness naming a collection the schema no longer has is a stale
    // row sitting here asserting something about a path that is gone.
    it('has no witness for a collection the schema does not declare', () => {
        expect(Object.keys(WITNESSES).filter((w) => !collections.includes(w))).toEqual([]);
    });

    /**
     * THE ONE CLAUSE A HOLE IN THE DERIVATION CANNOT SILENCE.
     *
     * Every clause above is downstream of `nameKeyedCollections()`: a collection the walk cannot
     * REACH produces no obligation, so it needs no witness and nothing goes red. That is not a
     * hypothetical — the walk could not see through `z.lazy` until `/code-review xhigh` said so,
     * and `z.lazy` is in the contract tree today. No witness could ever have caught it, because
     * the population and the obligation come from the same derivation.
     *
     * So this clause drives the walk over schemas built HERE, one per wrapper, and requires each
     * `name` to come back. It fails when a wrapper stops being handled, whatever the real schema
     * happens to use at the time.
     */
    it('walks through the wrappers the schema actually uses', () => {
        const named = z.object({ name: z.string() });
        const shapes: Record<string, z.ZodTypeAny> = {
            plain: z.array(named),
            optional: z.array(named).optional(),
            defaulted: z.array(named).optional().default([]),
            refined: z.array(named).superRefine(() => { /* a check must not hide the array */ }),
            preprocessed: z.preprocess((value) => value, z.array(named)),
            transformed: z.array(named).transform((value) => value),
            piped: z.unknown().pipe(z.array(named)),
            narrowedByAPipe: z.array(named).pipe(z.custom<Array<{ name: string }>>()),
            unionField: z.union([z.object({ inner: z.array(named) }), z.string()]),
            intersectionField: z.intersection(z.object({ inner: z.array(named) }), z.object({ other: z.string() })),
            preprocessedElement: z.array(z.preprocess((value) => value, named)),
            pipedElement: z.array(z.unknown().pipe(named)),
            lazy: z.lazy(() => z.array(named)),
            union: z.array(z.union([named, z.object({ name: z.string(), other: z.string() })])),
            discriminated: z.array(z.discriminatedUnion('kind', [
                z.object({ kind: z.literal('a'), name: z.string() }),
                z.object({ kind: z.literal('b'), name: z.string() }),
            ])),
            intersection: z.array(z.intersection(named, z.object({ other: z.string() }))),
            record: z.record(z.string(), z.object({ inner: z.array(named) })),
        };

        const unreachable = Object.entries(shapes)
            .filter(([key, schema]) => !walkFrom(z.object({ [key]: schema })).some((p) => p.endsWith('[].name')))
            .map(([key]) => key);

        expect(unreachable).toEqual([]);
    });

    describe.each(collections.map((c) => [c] as const))('%s', (collection) => {
        it('its base document parses, so the refusal below is about the duplicate', () => {
            const verdict = parses(WITNESSES[collection].base);
            expect(verdict.message ?? 'parsed').toBe('parsed');
        });

        it('refuses the same name declared twice', () => {
            expect(parses(WITNESSES[collection].dup).ok).toBe(false);
        });
    });
});
