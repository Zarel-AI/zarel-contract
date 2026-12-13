// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-001 GATE — no map key in the contract schema is the NAME OF A USER-DECLARED
 * CONTRACT ITEM. Spec `20260722-185941-authz-structural-keys`, T006.
 *
 * ## What this actually asserts, and why it is worded that way
 *
 * The spec originally said "no map key anywhere is user-defined data". Walking
 * the schema falsifies that as a target: 16 maps admit arbitrary string keys and
 * most of them are free-form JSON payloads — `when`, `payload`, `input`,
 * `config`, `details`, `context_data` — whose keys are data BY DESIGN. Turning
 * `when:` into a list would be nonsense. The property worth guarding is the
 * narrower one: an identifier that names a thing the user DECLARES (a role, an
 * on-path, a schema) must be a value in a list, like `roles[].name`,
 * `entities[].name` and `llm.services[].name` already
 * are.
 *
 * ## How it stays honest
 *
 * The walk is EXHAUSTIVE over the generated schema — never a hand-listed set of
 * sections — so a section added tomorrow is covered without touching this file.
 * What it finds is diffed against the LEDGER below. Two ways to fail:
 *
 *   - a map exists that the ledger does not declare  → someone reintroduced the
 *     pattern, or a new section shipped one silently;
 *   - a ledger entry no longer exists in the schema  → the ledger went stale and
 *     must shrink.
 *
 * The ledger is **shrink-only by convention and by review**: adding to it is a
 * deliberate, visible act with a written justification, not something that
 * happens by accident. `authorization` is deliberately ABSENT from it — that is
 * what makes this gate RED until the shape change lands, and RED again forever
 * after if anyone puts it back.
 *
 * ## Closedness
 *
 * A map counts as closed only when `propertyNames.enum` pins an actual finite
 * set. A `pattern` does NOT count: `^[a-z][a-z0-9_]*$` describes the SHAPE of an
 * identifier while saying nothing about which ones exist — precisely the
 * limitation that makes a static published schema impossible while user data
 * sits in key position. As it happens, the role map on `authorization` is the
 * only pattern-guarded map in the whole schema, so this strictness costs nothing
 * elsewhere.
 */

import { z } from 'zod';
import { SystemContractSchema } from '@zarel-ai/contract-model/authoring';

type Kind = 'item-keyed' | 'data-payload';

interface LedgerEntry {
    /** Normalized JSON-Schema location (`oneOf[3]` → `oneOf[*]`). */
    readonly path: string;
    readonly kind: Kind;
    /** What the keys are, in the author's terms. */
    readonly keys: string;
    /** Why this is not being fixed here. Required — an unexplained entry is debt with no owner. */
    readonly why: string;
}

/**
 * THE LEDGER. Every map in the contract schema that admits arbitrary string
 * keys, except the ones this feature eliminates.
 *
 * `item-keyed` entries are genuine instances of the same convention failure as
 * `authorization` and are deferred as **NG-005**, not excused. `data-payload`
 * entries are not failures at all: their keys are user data by design, and a
 * list would be the wrong shape for them.
 */
const LEDGER: ReadonlyArray<LedgerEntry> = [
    // ── data-payload: keys are data by design; a list would be the wrong shape ─
    {
        path: '/properties/authorization/items/properties/grants/items/properties/actions/items/additionalProperties/properties/conditions',
        kind: 'data-payload',
        keys: 'condition keys from the closed `SUPPORTED_CONDITION_KEYS` vocabulary',
        why: 'A condition object, not a declaration: a `system` grant\'s `conditions` block (a records grant\'s `when` names a '
            + 'boolean field and holds no map). (The path moved from `.../additionalProperties/additionalProperties/...` when the '
            + 'container became a list, and from `.../properties/when/anyOf[*]` when `conditions` became a key of its own.)',
    },
    {
        path: '/properties/schemas/items/properties/fields/items/properties/config',
        kind: 'data-payload',
        keys: 'field-type-specific config options',
        why: 'Opaque per-field-type configuration blob: a schema field is declared in the field vocabulary.',
    },
    {
        path: '/properties/flows/items/properties/trigger/properties/inputs/items/properties/config',
        kind: 'data-payload',
        keys: 'field-type-specific config options',
        why: 'Opaque per-field-type configuration blob: a trigger input is declared in the field vocabulary.',
    },
    {
        path: '/properties/entities/items/properties/fields/items/properties/config',
        kind: 'data-payload',
        keys: 'field-type-specific config options',
        why: 'Opaque per-field-type configuration blob.',
    },
    {
        path: '/properties/constraints/items/properties/details',
        kind: 'data-payload',
        keys: 'constraint-kind-specific detail keys',
        why: 'Opaque detail blob, sibling of the entity-check case above.',
    },
    {
        path: '/properties/capabilities/items/oneOf[*]/properties/config/properties/default',
        kind: 'data-payload',
        keys: 'caller-defined default payload keys',
        why: 'A data default, not a declaration.',
    },
    {
        path: '/properties/capabilities/items/oneOf[*]/properties/config/properties/rules/items/properties/output',
        kind: 'data-payload',
        keys: 'caller-defined output mapping keys',
        why: 'An output mapping, not a declaration.',
    },
    {
        path: '/properties/flows/items/properties/steps/items/properties/input',
        kind: 'data-payload',
        keys: 'step input mapping keys',
        why: 'An argument mapping into a step, not a declaration.',
    },
    {
        path: '/properties/flows/items/properties/on_completion/items/properties/context_data',
        kind: 'data-payload',
        keys: 'completion context mapping keys',
        why: 'A data mapping, not a declaration.',
    },
    {
        path: '/properties/events/properties/rules/items/oneOf[*]/properties/do/items/oneOf[*]/properties/payload',
        kind: 'data-payload',
        keys: 'event payload mapping keys',
        why: 'An emitted payload, not a declaration.',
    },
];

// ── The walk ─────────────────────────────────────────────────────────────────

/** Collapse positional union indices so the ledger is not hostage to zod's emission order. */
function normalize(jsonPath: string): string {
    return jsonPath.replace(/\[\d+\]/g, '[*]');
}

/**
 * Every map in the schema whose keys are not pinned to a finite `enum`.
 * Exhaustive by construction: it recurses through every value of every object,
 * so nothing is reachable-but-unchecked.
 */
function openKeyMaps(schema: unknown): string[] {
    const found = new Set<string>();
    const visit = (node: unknown, path: string): void => {
        if (node === null || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            node.forEach((child, i) => visit(child, `${path}[${i}]`));
            return;
        }
        const obj = node as Record<string, unknown>;
        const additional = obj.additionalProperties;
        if (additional !== undefined && additional !== null && typeof additional === 'object') {
            const names = obj.propertyNames as { enum?: unknown } | undefined;
            const pinnedToAnEnum = names !== undefined && Array.isArray(names.enum);
            if (!pinnedToAnEnum) found.add(normalize(path));
        }
        for (const [key, value] of Object.entries(obj)) visit(value, `${path}/${key}`);
    };
    visit(schema, '');
    return [...found].sort();
}

function generateContractSchema(): unknown {
    // Same invocation as `authoring/packages/contract-model/build-schema.cjs` — generated from the zod
    // source rather than read from the committed `schema.json`, so a stale
    // checked-in file cannot make this gate pass.
    const toJsonSchema = z.toJSONSchema as unknown as (s: unknown, o?: unknown) => unknown;
    return toJsonSchema(SystemContractSchema, { unrepresentable: 'any', io: 'input' });
}

// ── The gate ─────────────────────────────────────────────────────────────────

describe('QI-001 — no map key names a user-declared contract item (T006)', () => {
    const found = openKeyMaps(generateContractSchema());
    const declared = LEDGER.map((e) => e.path).sort();

    it('the walk reaches a material part of the schema (guards against a no-op walk)', () => {
        expect(found.length).toBeGreaterThan(5);
    });

    it('every ledger entry carries a written justification', () => {
        for (const entry of LEDGER) {
            expect(entry.why.length).toBeGreaterThan(20);
            expect(entry.keys.length).toBeGreaterThan(5);
        }
    });

    it('the ledger has no duplicate entries', () => {
        expect(new Set(declared).size).toBe(declared.length);
    });

    it('declares NO exemption under `authorization` for an item-keyed map', () => {
        const authorizationItemKeyed = LEDGER
            .filter((e) => e.kind === 'item-keyed')
            .filter((e) => e.path.startsWith('/properties/authorization'));
        expect(authorizationItemKeyed).toEqual([]);
    });

    it('contains no open-key map the ledger does not declare', () => {
        const undeclared = found.filter((p) => !declared.includes(p));
        expect(undeclared).toEqual([]);
    });

    it('contains no stale ledger entry (the ledger may only shrink)', () => {
        const stale = declared.filter((p) => !found.includes(p));
        expect(stale).toEqual([]);
    });
});
