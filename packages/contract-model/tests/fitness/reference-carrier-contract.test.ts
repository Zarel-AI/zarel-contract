// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The CARRIER CONTRACT (ADR-0138 FR-011) — three properties that the cross-root
 * reference carrier only has if something holds them:
 *
 *  1. ORDERING. A validator that raises both structural and referential defects
 *     reports BOTH in one failure, structural entries leading — and reports the
 *     same thing regardless of the POSITION of the two defects in the contract.
 *     Two sibling validators had drifted into OPPOSITE precedences, each losing a
 *     message the other showed.
 *  2. COORDINATES. A call site that knows the owning name emits it. As an optional
 *     parameter, six of nine sites that had a name in hand dropped it and their
 *     messages degraded to index-only coordinates that nothing in an editor
 *     displays. The parameter is required now, so OMITTING one is a compile error;
 *     what the compiler cannot check — that the value is the owning name rather
 *     than a placeholder — is checked here.
 *  3. RENDER. The coordinates cannot be mistaken for one more entry in the
 *     unbounded `Available in <root>: …` list they used to be appended after.
 *
 * Each is asserted behaviourally (what an author actually reads), not by pinning
 * the layout of the files that produce it.
 */

import { join } from 'node:path';
import { ValidationError } from '@zarel-ai/core';
import { SystemContractSchema, type SystemContract } from '../../src/parser/contract-schema.js';
import {
    validateActionReferences,
    validateContractAuthorizationRoles,
    validateReferenceTargets,
} from '../../src/parser/contract-validator.js';
import {
    validateFlowStepActionRefs,
    validateSchemaDerivations,
    validateCapabilitySchemaRefs,
    validateEventDefinitions,
    validateFlowStepCapabilities,
} from '../../src/parser/contract-validator-flow.js';
import { PATH_IS_THE_COORDINATE, renderCrossRootReference } from '../../src/parser/reference-error.js';
import { carrierSites, classIsCovered } from './carrier-site-scan.js';

function contract(overrides: Record<string, unknown>): SystemContract {
    return SystemContractSchema.parse({
        metadata: { name: 'probe' },
        roles: [{ name: 'agent' }],
        entities: [],
        ...overrides,
    });
}

/** Every message a validator raised, in the order the author reads them. */
function errorsOf(run: () => void): string[] {
    try {
        run();
    } catch (error) {
        if (error instanceof ValidationError) return error.errors;
        throw error;
    }
    return [];
}

const webhook = (emit: string): Record<string, unknown> =>
    ({ type: 'webhook', emit, payload: { include: ['flow'] } });

// ============================================================================
// 1. THE ORDERING RULE — one failure, structural first, position-independent
// ============================================================================

/** A rule naming a flow that does not resolve (REFERENTIAL). */
const REFERENTIAL_RULE = {
    name: 'on_ghost_flow', on: 'system.event', event: 'flow.completed',
    flow: 'ghost_flow', do: [webhook('a')],
};
/** A rule whose condition fails closed at runtime — malformed (STRUCTURAL). */
const STRUCTURAL_RULE = {
    name: 'on_dotted_condition', on: 'system.event', event: 'flow.completed',
    condition: 'event.flow == \'anything\'', do: [webhook('b')],
};

/** A statement whose config grant names a role that does not resolve (REFERENTIAL). */
const REFERENTIAL_STATEMENT = {
    role: 'ghost_role', grants: [{ on: 'entities', actions: [{ read: {} }] }],
};
/**
 * A statement whose config grant names a pseudo-role — a CLOSED-SET rejection, so
 * it belongs to the leading class, not to the references.
 */
const STRUCTURAL_STATEMENT = {
    role: 'public', grants: [{ on: 'entities', actions: [{ read: {} }] }],
};

/** The minimal well-formed server declaration a tool grant resolves against. */
const mcpServer = (allowedTools: ReadonlyArray<Record<string, unknown>>): Record<string, unknown> => ({
    namespace: 'billing',
    transport: 'stdio',
    auth: { as: 'tenant', type: 'bearer' },
    allowed_tools: allowedTools,
});

const STRUCTURAL_RULE_DEFECT = 'condition uses \'event.flow\', which fails closed at runtime';
const REFERENTIAL_RULE_DEFECT = '\'ghost_flow\' does not resolve in \'flows\'';
const STRUCTURAL_GRANT_DEFECT = 'must not use pseudo role \'public\'';
const REFERENTIAL_GRANT_DEFECT = '\'ghost_role\' does not resolve in \'roles\'';

/**
 * Both orderings of the same two defects. The rule decides by KIND; if it ever
 * decides by position again, exactly one of these two rows goes red.
 */
const POSITIONS = [
    { label: 'referential defect FIRST in the contract', referentialFirst: true },
    { label: 'referential defect LAST in the contract', referentialFirst: false },
] as const;


describe('ordering rule — one failure carries both kinds, structural leading', () => {
    describe.each(POSITIONS)('validateEventDefinitions — $label', ({ referentialFirst }) => {
        const rules = referentialFirst
            ? [REFERENTIAL_RULE, STRUCTURAL_RULE]
            : [STRUCTURAL_RULE, REFERENTIAL_RULE];
        const errors = (): string[] =>
            errorsOf(() => validateEventDefinitions(contract({ events: { rules } })));

        it('reports both defects in one failure', () => {
            expect(errors()).toHaveLength(2);
        });

        it('the structural defect leads', () => {
            expect(errors()[0]).toContain(STRUCTURAL_RULE_DEFECT);
        });

        it('the unresolved reference follows — it is never lost', () => {
            expect(errors()[1]).toContain(REFERENTIAL_RULE_DEFECT);
        });
    });

    describe.each(POSITIONS)('validateContractAuthorizationRoles — $label', ({ referentialFirst }) => {
        const authorization = referentialFirst
            ? [REFERENTIAL_STATEMENT, STRUCTURAL_STATEMENT]
            : [STRUCTURAL_STATEMENT, REFERENTIAL_STATEMENT];
        const errors = (): string[] =>
            errorsOf(() => validateContractAuthorizationRoles(contract({ authorization })));

        it('reports both defects in one failure', () => {
            expect(errors()).toHaveLength(2);
        });

        it('the closed-set rejection leads', () => {
            expect(errors()[0]).toContain(STRUCTURAL_GRANT_DEFECT);
        });

        it('the unresolved reference follows, naming its AUTHORED index — never lost', () => {
            expect(errors()[1]).toContain(REFERENTIAL_GRANT_DEFECT);
            expect(errors()[1]).toMatch(/^authorization\[\d\]\.role \(/);
        });
    });

    /**
     * The regression that motivated the rule, stated on its own so it cannot be
     * lost in a refactor of the table above: an unresolved reference on an EARLY
     * entity used to be silently discarded by any structural defect on a LATER
     * one, because the collector's throw sat after a loop that threw inline.
     */
    it('an unresolved reference on an EARLY rule survives a structural defect on a LATER one', () => {
        const errors = errorsOf(() => validateEventDefinitions(
            contract({ events: { rules: [REFERENTIAL_RULE, STRUCTURAL_RULE] } }),
        ));
        expect(errors.join('\n')).toContain(REFERENTIAL_RULE_DEFECT);
    });
});

// ============================================================================
// 2. COORDINATES — a site that knows the owning name emits it
// ============================================================================

/** Zod-seam messages (the `do[].start` belt runs during parse, before validateContract). */
function zodMessages(overrides: Record<string, unknown>): string[] {
    const result = SystemContractSchema.safeParse({
        metadata: { name: 'probe' }, roles: [{ name: 'agent' }], entities: [], ...overrides,
    });
    return result.success ? [] : result.error.issues.map((i) => i.message);
}

const GHOST_ENTITY_FIELDS = [{ name: 'title', type: 'string' }];

/**
 * One row per reference class whose call site has an owning NAME in scope. Rows
 * are not "does it fail" (the QI-007 gate covers that) — they are "does the
 * failure carry the coordinate an author can actually locate".
 */
const COORDINATE_CASES: ReadonlyArray<{
    readonly referenceClass: string;
    readonly coordinate: string;
    readonly messages: () => string[];
}> = [
    {
        referenceClass: 'entities[].fields[].references',
        coordinate: 'entity \'invoices\', field \'status\'',
        messages: () => errorsOf(() => validateReferenceTargets(contract({
            entities: [{ name: 'invoices', fields: [{ name: 'status', type: 'reference', references: 'ghost' }] }],
        }))),
    },
    {
        referenceClass: 'actions[].entity',
        coordinate: 'action \'do_thing\'',
        messages: () => errorsOf(() => validateActionReferences(contract({
            actions: [{ name: 'do_thing', entity: 'ghost', type: 'create' }],
        }))),
    },
    {
        referenceClass: 'authorization[].role',
        coordinate: 'grants on \'entities\'',
        messages: () => errorsOf(() => validateContractAuthorizationRoles(contract({
            authorization: [{ role: 'ghost_role', grants: [{ on: 'entities', actions: [{ read: {} }] }] }],
        }))),
    },
    {
        referenceClass: 'flows[].steps[].action',
        coordinate: 'flow \'f1\', step \'s1\'',
        messages: () => errorsOf(() => validateFlowStepActionRefs(contract({
            flows: [{
                name: 'f1', trigger: { type: 'conversational', intent: 'do a thing' },
                steps: [{ name: 's1', action: 'ghost', input: {} }],
            }],
        }))),
    },
    {
        referenceClass: 'schemas[].from',
        coordinate: 'schema \'request\'',
        messages: () => errorsOf(() => validateSchemaDerivations(contract({
            schemas: [{ name: 'request', from: 'ghost', take: ['name'], fields: [] }],
        }))),
    },
    {
        referenceClass: 'capabilities[].*',
        coordinate: 'capability \'summarize\'',
        messages: () => errorsOf(() => validateCapabilitySchemaRefs(contract({
            capabilities: [{
                name: 'summarize', type: 'llm',
                config: { prompt_template: 'x', output_schema: 'ghost' },
            }],
        }))),
    },
    {
        referenceClass: 'flows[].steps[].capability',
        coordinate: 'flow \'f1\', step \'s1\'',
        messages: () => errorsOf(() => validateFlowStepCapabilities(contract({
            flows: [{
                name: 'f1', trigger: { type: 'conversational', intent: 'do a thing' },
                steps: [{ name: 's1', capability: 'ghost', input: {} }],
            }],
        }))),
    },
    {
        referenceClass: 'events.rules[].entity',
        coordinate: 'event rule \'r_entity\'',
        messages: () => errorsOf(() => validateEventDefinitions(contract({
            events: { rules: [{ name: 'r_entity', on: 'record.created', entity: 'ghost', do: [webhook('e')] }] },
        }))),
    },
    {
        referenceClass: 'events.rules[].flow',
        coordinate: 'event rule \'on_ghost_flow\'',
        messages: () => errorsOf(() => validateEventDefinitions(contract({
            events: { rules: [REFERENTIAL_RULE] },
        }))),
    },
    {
        referenceClass: 'events.rules[].schedule',
        coordinate: 'event rule \'r_schedule\'',
        messages: () => errorsOf(() => validateEventDefinitions(contract({
            schedules: [{ name: 'nightly', cron: '0 2 * * *', timezone: 'UTC' }],
            events: {
                rules: [{
                    name: 'r_schedule', on: 'system.event', event: 'schedule.fired',
                    // Its closed payload (`slot`): the rule's schema holds it before any reference resolves.
                    schedule: 'ghost', do: [{ type: 'webhook', emit: 'e', payload: { include: ['slot'] } }],
                }],
            },
        }))),
    },
    {
        referenceClass: 'events.rules[].condition',
        coordinate: 'event rule \'r_condition\'',
        messages: () => errorsOf(() => validateEventDefinitions(contract({
            events: {
                rules: [{
                    name: 'r_condition', on: 'system.event', event: 'flow.completed',
                    condition: 'flow == \'ghost\'', do: [webhook('e')],
                }],
            },
        }))),
    },
    {
        // The referencing path is a position in a list of grants, and the target name is the
        // `<namespace>/<tool>` half of the on-path, so the coordinate quotes the role and the whole
        // on-path the author has to edit.
        referenceClass: 'authorization[].grants[].on',
        coordinate: 'role \'agent\', grant on \'mcp/billing/ghost_tool\'',
        messages: () => zodMessages({
            mcp_servers: [mcpServer([{ name: 'ping' }])],
            authorization: [{ role: 'agent', grants: [{ on: 'mcp/billing/ghost_tool', actions: [{ execute: {} }] }] }],
        }),
    },
    {
        referenceClass: 'events.rules[].do[].start',
        coordinate: 'event rule \'r_start\'',
        messages: () => zodMessages({
            entities: [{ name: 'invoices', fields: GHOST_ENTITY_FIELDS }],
            events: {
                rules: [{
                    name: 'r_start', on: 'record.created', entity: 'invoices',
                    do: [{ type: 'flow', start: 'ghost', payload: { id: '{{record.id}}' } }],
                }],
            },
        }),
    },
];

const CARRIER_MARKER = 'does not resolve in';

describe('coordinates — a call site that knows the owning name emits it', () => {
    it.each(COORDINATE_CASES)('$referenceClass — fails through the carrier', ({ messages }) => {
        expect(messages().filter((m) => m.includes(CARRIER_MARKER)).length).toBeGreaterThan(0);
    });

    it.each(COORDINATE_CASES)('$referenceClass — every carrier message names $coordinate', ({ messages, coordinate }) => {
        for (const message of messages().filter((m) => m.includes(CARRIER_MARKER))) {
            expect(message).toContain(`(${coordinate})`);
        }
    });

    it.each(COORDINATE_CASES)('$referenceClass — the coordinate leads, before the available list', ({ messages, coordinate }) => {
        for (const message of messages().filter((m) => m.includes(CARRIER_MARKER))) {
            // Both positions are asserted PRESENT first. `indexOf` returns -1 for a
            // missing needle, so a bare `toBeLessThan` would pass vacuously on the
            // very case this row exists to catch — a coordinate that is not there at
            // all. The sibling `names $coordinate` row happens to cover that today,
            // so the gate as a whole stayed sound, but this assertion has to hold on
            // its own or it is decoration.
            const coordinateAt = message.indexOf(coordinate);
            const availableAt = message.indexOf('Available in');
            expect(coordinateAt).toBeGreaterThanOrEqual(0);
            expect(availableAt).toBeGreaterThanOrEqual(0);
            expect(coordinateAt).toBeLessThan(availableAt);
        }
    });
});

/*
 * There is deliberately NO scan asserting that call sites pass a coordinate at
 * all: `CrossRootReference.context` and `CrossRootReferenceCollector.require`'s
 * fifth parameter are both required, so an omission is a compile error (TS2345 /
 * TS2554) at every construction path, including ones a textual scan would miss.
 * The type is the stronger gate; the rows above assert what it cannot — that the
 * value passed is the owning NAME and not a placeholder.
 */

// ============================================================================
// 3. RENDER — the coordinates cannot be read as an available entry
// ============================================================================

const AVAILABLE = ['invoices', 'customers'];
const COORDINATE = 'entity \'invoices\', field \'status\'';
const withAvailable = (available: string[]): string => renderCrossRootReference({
    referencingPath: 'entities[17].fields[3].references',
    targetRoot: 'entities',
    targetName: 'orders',
    available,
    context: COORDINATE,
});

describe('render — nothing follows the available list', () => {
    it('binds the coordinates to the path, before the failure', () => {
        expect(withAvailable(AVAILABLE)).toBe(
            'entities[17].fields[3].references (entity \'invoices\', field \'status\'): '
            + '\'orders\' does not resolve in \'entities\'. Available in entities: invoices, customers',
        );
    });

    it('the available list is exactly the declared names — the coordinates are not one of them', () => {
        const tail = withAvailable(AVAILABLE).split('Available in entities: ')[1];
        expect(tail?.split(', ')).toEqual(AVAILABLE);
    });

    it('the empty case does not render two adjacent, contradictory parentheticals', () => {
        expect(withAvailable([])).toBe(
            'entities[17].fields[3].references (entity \'invoices\', field \'status\'): '
            + '\'orders\' does not resolve in \'entities\'. Available in entities: (none)',
        );
    });

    it('the message ends at the list, whether or not it is empty', () => {
        expect(withAvailable(AVAILABLE).endsWith('invoices, customers')).toBe(true);
        expect(withAvailable([]).endsWith('(none)')).toBe(true);
    });

    it('a site with no name to carry renders no parenthetical at all', () => {
        expect(renderCrossRootReference({
            referencingPath: 'quotas[0].role',
            targetRoot: 'roles',
            targetName: 'ghost',
            available: [],
            context: PATH_IS_THE_COORDINATE,
        })).toBe(
            'quotas[0].role: \'ghost\' does not resolve in \'roles\'. '
            + 'Available in roles: (none)',
        );
    });
});

/**
 * ADR-0138 FR-011 — coordinate completeness.
 *
 * The table above is hand-written, and hand-written tables go stale silently: a
 * newly-routed reference class simply gets no coordinate row, and this file stays
 * green while the class it does not know about ships without the human
 * coordinates the carrier exists to carry. `carrierSites()` reads the referencing
 * paths out of the SOURCE, so the table can be BOUND to it — derive, don't
 * enumerate, the same rule the QI-007 gate applies to its own inventory.
 */
const SRC_ROOT = join(__dirname, '..', '..', 'src');

/**
 * The two sites that legitimately carry NO coordinate: they pass
 * `PATH_IS_THE_COORDINATE`, because the referencing path already names the thing
 * uniquely and there is no owning entity to add. Written here as a decision, so
 * adding a third is a visible edit rather than a missing row.
 */
const SENTINEL_CLASSES: ReadonlySet<string> = new Set([
    'quotas[].role',
]);

describe('FR-011 — every carrier site has a coordinate row or a stated exemption', () => {
    // READ IN EACH CLAUSE, never while the suite is being collected: the scan THROWS on a site it
    // cannot resolve (an aliased collector, a computed path), and a throw out of this block would
    // leave no clause to fail — the suite would not load and nothing would say which rule fired.
    // Memoised, so the AST walk runs once and a throw is raised, identically, inside whichever clause asks first.
    let scanned: string[] | undefined;
    const scan = (): string[] => (scanned ??= carrierSites(SRC_ROOT).map((site) => site.referenceClass));
    const labelled = new Set(COORDINATE_CASES.map((c) => c.referenceClass));

    it('the scan is non-vacuous', () => {
        expect(scan().length).toBeGreaterThanOrEqual(15);
    });

    it('every carrier site in src/ is covered by a row or declared sentinel', () => {
        const uncovered = [...new Set(scan())]
            .filter((cls) => !SENTINEL_CLASSES.has(cls) && !classIsCovered(cls, labelled))
            .sort();
        expect(uncovered).toEqual([]);
    });

    it('no coordinate row names a class the source no longer routes', () => {
        const scannedSet = new Set(scan());
        const stale = [...labelled].filter((cls) => !classIsCovered(cls, scannedSet)).sort();
        expect(stale).toEqual([]);
    });

    it('no sentinel exemption is stale', () => {
        const scannedSet = new Set(scan());
        const stale = [...SENTINEL_CLASSES]
            .filter((cls) => !scannedSet.has(cls) || labelled.has(cls))
            .sort();
        expect(stale).toEqual([]);
    });
});
