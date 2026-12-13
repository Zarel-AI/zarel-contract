// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ THE MCP TOOL-NAME VOCABULARY ══════════════════════════════════════════════════════
 *
 * This module exists because the map it holds was written FIVE times in packages that cannot see
 * each other, and the copies disagreed. These clauses are what the copies could not have: they
 * ask the one source directly, so a change to it reds here rather than in whichever consumer
 * happens to be exercised first.
 *
 * `asRecordVerb`'s pins came from `tenant-context`, where the function used to live. They moved
 * with it rather than being left behind pointing at a re-export.
 */
import { ENTITY_ACTIONS } from '../src/schemas/intent';
import {
    RECORD_VERB_TOOL_PREFIX,
    aliasedRecordPairs,
    asRecordVerb,
    composedToolEmissions,
    composedToolNames,
    recordToolName,
    stateMachineToolNames,
    toolNameCollisions,
} from '../src/schemas/mcp-tool-names';

describe('the record verb vocabulary', () => {
    it.each(['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__'])(
        'refuses the prototype key %s', (key) => {
            // `in` walks the prototype chain, so `'toString' in RECORD_VERB_TOOL_PREFIX` is true
            // and the lookup hands back a Function that a template literal would stringify into a
            // tool name. Every seam that read this map made that mistake or was one line from it.
            expect(asRecordVerb(key)).toBeUndefined();
        },
    );

    it.each([...ENTITY_ACTIONS])('still narrows the real verb %s — the control', (verb) => {
        // Without this, `Object.hasOwn` spelt against the wrong object would pass the clause
        // above by refusing everything.
        expect(asRecordVerb(verb)).toBe(verb);
    });

    it('is TOTAL over the contract verb set, and carries nothing else', () => {
        // `satisfies Record<EntityAction, string>` holds one direction at compile time; this holds
        // the other, which no type can: that no sixth key crept in. `search` belongs to the LLM's
        // plan vocabulary and lives in flow-engine, deliberately.
        expect(Object.keys(RECORD_VERB_TOOL_PREFIX).sort()).toEqual([...ENTITY_ACTIONS].sort());
    });

    it('`read` is `get` and `list` is `list` — they are different tools', () => {
        // Synthesising one from the other is what `authorization` §3 forbids, and the prefix is
        // where that distinction is spelled.
        expect(recordToolName('orders', 'read')).toBe('get_orders');
        expect(recordToolName('orders', 'list')).toBe('list_orders');
    });
});

describe('the state-machine pair', () => {
    it('composes both names for one (entity, field)', () => {
        // Returned together because they are one family: three separate copies existed precisely
        // because each caller took the one it needed and restated the shape.
        //
        // Exactly the pair: no decision tool is composed, because none is registered — an approval
        // is decided only by a person on an authenticated surface (`regulatory.md` §3).
        expect(stateMachineToolNames('orders', 'status')).toEqual({
            request: 'request_orders_status_transition',
            listPending: 'list_orders_status_pending_approval_requests',
        });
    });
});

describe('composedToolNames is what an action name may not shadow', () => {
    /**
     * THE CONTRACT'S REAL SHAPE. Record grants live at the `authorization` root as
     * `records/<entity>`; the authoring `EntitySchema` is `.strict()` and has no `policies` key.
     * A draft of this suite invented one and passed while the record half of the rule reserved
     * nothing — so the fixture is built the way a parsed contract actually is.
     */
    const CONTRACT = {
        entities: [
            { name: 'orders', fields: [{ name: 'status', transitions: [{ name: 'a->b' }] }] },
            { name: 'ungranted', fields: [] },
        ],
        authorization: [{
            role: 'admin',
            grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' as const } } }, { update: { fields: { kind: 'only' as const, only: [{ field: 'status' }] } } }] }],
        }],
    };

    it('carries the verbs the entity GRANTS, and the fixed families', () => {
        const names = composedToolNames(CONTRACT);

        expect(names.has(recordToolName('orders', 'read'))).toBe(true);
        expect(names.has(recordToolName('orders', 'update'))).toBe(true);
        expect(names.has('get_flow_instance')).toBe(true);
        expect(names.has('assign_role')).toBe(true);
    });

    it('reads the ATTENUATED statement form too — `{update: {fields}}` grants `update`', () => {
        // A grant statement is either the bare verb or a single-key map narrowing its fields. Both
        // grant the verb; the qualifier narrows which fields, never whether the tool exists. A
        // reader that handled only strings would under-reserve exactly half of a real contract.
        const names = composedToolNames(CONTRACT);

        expect(names.has('update_orders')).toBe(true);
    });

    it('reserves NOTHING for a verb the entity does not grant', () => {
        const names = composedToolNames(CONTRACT);

        expect(names.has('delete_orders')).toBe(false);
        expect(names.has('create_orders')).toBe(false);
    });

    it('reserves NOTHING for an entity with no record grant at all', () => {
        // `ungranted` is declared and registers no record tool, so it shadows nothing.
        const names = composedToolNames(CONTRACT);

        expect([...names.keys()].some((k) => k.endsWith('_ungranted'))).toBe(false);
    });

    it('carries the transition pair only for a field that declares transitions', () => {
        const names = composedToolNames(CONTRACT);

        expect(names.has('request_orders_status_transition')).toBe(true);
        expect(names.has('list_orders_status_pending_approval_requests')).toBe(true);
        expect(names.has('resolve_orders_status_approval_request')).toBe(false);
        expect(names.has('request_ungranted_status_transition')).toBe(false);
    });

    it('a fixed family WINS the label when a composed name equals it', () => {
        // `Map.set` overwrites, so ordering decides the message. The refusal fires either way —
        // it reads the key — but the message should name the family the author cannot rename.
        const contract = {
            entities: [{ name: 'flow_instance', fields: [] }],
            authorization: [{ role: 'a', grants: [{ on: 'records/flow_instance', actions: [{ read: { fields: { kind: 'all' as const } } }] }] }],
        };
        const names = composedToolNames(contract);

        expect(names.get('get_flow_instance')).toBe('a workflow tool');
    });

    it('names the OWNER of each reserved name, because a refusal has to say what it hit', () => {
        const names = composedToolNames(CONTRACT);

        expect(names.get('get_orders')).toContain('orders');
        expect(names.get('assign_role')).toBe('a runtime-management tool');
    });
});

/**
 * ══ THE EMISSION LIST AND THE RULE, AS PROPERTIES ════════════════════════════════════
 *
 * Every clause here pins something that was silently WRONG at some point in this branch and that
 * no other test could see. They are properties of the helpers rather than of a refusal, which is
 * why they live beside the vocabulary and not beside the validator.
 */
describe('composedToolEmissions and toolNameCollisions', () => {
    /** Entity `aa` with transitions on `b`, against a sibling entity that composes the same name. */
    const WITNESS = {
        entities: [
            { name: 'aa', fields: [{ name: 'b', transitions: [{ name: 'x->y' }] }] },
            { name: 'aa_b_pending_approval_requests', fields: [] },
        ],
        authorization: [{
            grants: [
                { on: 'records/aa', actions: [{ read: { fields: { kind: 'all' as const } } }] },
                { on: 'records/aa_b_pending_approval_requests', actions: [{ list: { fields: { kind: 'all' as const } } }] },
            ],
        }],
    } as const;

    it('is RE-ITERABLE — a second reader sees the same emissions, not none', () => {
        // IT RETURNED THE GENERATOR. `Iterable` promises re-iterability by convention and a
        // generator does not honour it: the second spread was empty and `toolNameCollisions` over
        // an already-read value reported NO COLLISIONS for a colliding contract. Silent because
        // today's single call site consumes it once.
        const emissions = composedToolEmissions(WITNESS);

        expect([...emissions]).toHaveLength(4);
        expect([...emissions]).toHaveLength(4);
        expect(toolNameCollisions(emissions)).toHaveLength(1);
    });

    it('names the sources in a STABLE order, whatever order the author declared in', () => {
        // The refusal says "rename the second one", so first-seen order IS the remediation. While
        // the walk interleaved per entity, swapping two entity declarations flipped the advice
        // from "rename the sibling entity" to "rename the transition surface" — a state field,
        // far more invasive — for a byte-identical contract.
        const swapped = { ...WITNESS, entities: [WITNESS.entities[1], WITNESS.entities[0]] };

        const declared = toolNameCollisions(composedToolEmissions(WITNESS))[0];
        const reversed = toolNameCollisions(composedToolEmissions(swapped))[0];

        expect(declared?.sources).toEqual(reversed?.sources);
        expect(declared?.sources[0]).toBe('entity-crud:aa_b_pending_approval_requests');
    });

    it('reports one record per colliding NAME, not one per repeat', () => {
        // k emissions of a name used to produce k-1 records, each pairing the same first source,
        // so the author was handed the identical paragraph twice in one refusal.
        const thrice = {
            entities: [{ name: 'oo', fields: [] }, { name: 'oo', fields: [] }, { name: 'oo', fields: [] }],
            authorization: [{ grants: [{ on: 'records/oo', actions: [{ read: { fields: { kind: 'all' as const } } }] }] }],
        };

        expect(toolNameCollisions(composedToolEmissions(thrice))).toHaveLength(1);
    });

    it('still reports a name emitted by two DIFFERENT sources — the control', () => {
        // Without this, deduping by name could collapse to "report nothing" and the clause above
        // would pass.
        expect(toolNameCollisions(composedToolEmissions(WITNESS))[0]?.name)
            .toBe('list_aa_b_pending_approval_requests');
    });

    it('survives a malformed grant statement instead of throwing a raw TypeError', () => {
        // `composedToolNames` is exported from the authoring barrel, so a caller that has NOT been
        // through `SystemContractSchema` can reach it. Reading the first key of `null` threw
        // `Cannot convert undefined or null to object`, where every other seam here refuses with a
        // `ValidationError`.
        const malformed = {
            entities: [{ name: 'aa', fields: [] }],
            authorization: [{ grants: [{ on: 'records/aa', actions: [null, {}, 'read'] as never }] }],
        };

        expect(() => composedToolNames(malformed)).not.toThrow();
        expect(composedToolNames(malformed).has('get_aa')).toBe(true);
    });

    it('reserves EVERY action a multi-key statement names, not just the first', () => {
        // The schema refuses a multi-key statement ("a grant statement must name exactly one
        // action"), so this is about the callers that arrive before it. Under-reserving is the
        // failure that matters: it is what would let the alias rule miss a shadow.
        const multiKey = {
            entities: [{ name: 'aa', fields: [] }],
            authorization: [{ grants: [{ on: 'records/aa', actions: [{ read: {}, list: {} }] as never }] }],
        };

        const names = composedToolNames(multiKey);

        expect(names.has('get_aa')).toBe(true);
        expect(names.has('list_aa')).toBe(true);
    });
});

describe('aliasedRecordPairs is ordered by code unit, not by the host\'s collation', () => {
    it('puts `Zeta` before `alpha`, which every locale collation reverses', () => {
        const pairs = aliasedRecordPairs({
            actions: [
                { name: 'alpha_alias', entity: 'alpha', type: 'update', expose_as_mcp_tool: true },
                { name: 'zeta_alias', entity: 'Zeta', type: 'update', expose_as_mcp_tool: true },
            ],
        });

        expect(pairs.map((p) => p.entity)).toEqual(['Zeta', 'alpha']);
    });
});
