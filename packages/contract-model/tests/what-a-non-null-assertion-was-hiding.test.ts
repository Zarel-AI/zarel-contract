// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The sites in this package where removing a non-null assertion changed what HAPPENS, not
 * only what the compiler is told. The rest are narrowings the types prove, held by the suites that
 * already cover those modules.
 */
import type { AuthorizationGrant } from '../src/domain/types/authorization';
import { buildAuthorizationConfig } from '../src/domain/types/authorization';

describe('buildAuthorizationConfig skips an on-path no family claims, as iterateGrants does', () => {
    // `records/` with no name is an on-path `classifyOnPath` answers `null` for. The `!` over that
    // classification emitted it at one action and threw a TypeError in the sort at two. It has no
    // action order, `iterateGrants` never yields it, and the parser refuses it on re-import.
    const grant = (onPath: string, action: AuthorizationGrant['action']): AuthorizationGrant =>
        // Deliberately nameless: a `records/` on-path with no name is the input under test, and the type
        // requires the `name` that a well-formed grant carries.
        ({ role: 'probe', onPath, kind: 'records', action } as AuthorizationGrant);

    it('drops it at one action and at two, and keeps the role\'s on-paths that do classify', () => {
        expect(buildAuthorizationConfig([grant('records/', 'read')])).toEqual([]);
        // `read` before `list` is the records order and not the alphabetical one.
        expect(buildAuthorizationConfig([
            grant('records/', 'list'), grant('records/orders', 'list'),
            grant('records/', 'read'), grant('records/orders', 'read'),
        ])).toEqual([
            { role: 'probe', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }, { list: { fields: { kind: 'all' } } }] }] },
        ]);
    });
});

type Registry = typeof import('../src/field-types/registry');
type TypesIndex = typeof import('../src/field-types/types/index');

// A second coded type, appended to the real modules for these clauses only. `currency` is the one
// declarer today, so without it the multi-declarer fold is unreachable.
const PROBE_CODED = {
    meta: { name: 'probe_coded' },
    CodedMagnitude: {
        owns: (value: unknown): boolean =>
            typeof value === 'object' && value !== null && typeof (value as { probe?: unknown }).probe === 'number',
        magnitudeOf: (value: unknown): number => (value as { probe: number }).probe,
        unitOf: (): string => 'probe-unit',
        add: (l: unknown, r: unknown): unknown => ({ probe: (l as { probe: number }).probe + (r as { probe: number }).probe }),
        subtract: (l: unknown, r: unknown): unknown => ({ probe: (l as { probe: number }).probe - (r as { probe: number }).probe }),
        scale: (v: unknown, by: number): unknown => ({ probe: (v as { probe: number }).probe * by }),
        divide: (v: unknown, by: number): unknown => ({ probe: (v as { probe: number }).probe / by }),
    },
};

function foldOverTwoDeclarers(): NonNullable<ReturnType<Registry['codedMagnitudeHandler']>> {
    let registry: Registry | undefined;
    jest.isolateModules(() => {
        const actual = jest.requireActual<TypesIndex>('../src/field-types/types/index');
        jest.doMock('../src/field-types/types/index', () => ({
            ...actual,
            FIELD_TYPE_MODULES: [...actual.FIELD_TYPE_MODULES, PROBE_CODED],
        }));
        registry = jest.requireActual<Registry>('../src/field-types/registry');
        // `doMock` registers for the whole file, not for this block, so it is undone here.
        jest.dontMock('../src/field-types/types/index');
    });
    const handler = registry?.codedMagnitudeHandler();
    if (!handler) throw new Error('the registry did not load, or folded no declarer');
    return handler;
}

describe('codedMagnitudeHandler with more than one declarer', () => {
    const brl = { amount: 12, currency_code: 'BRL' };
    const probe = { probe: 7 };

    it('dispatches each accessor to the declarer that owns the value', () => {
        const handler = foldOverTwoDeclarers();
        expect([handler.owns(brl), handler.owns(probe), handler.owns(42)]).toEqual([true, true, false]);
        expect([handler.magnitudeOf(brl), handler.unitOf(brl)]).toEqual([12, 'BRL']);
        expect([handler.magnitudeOf(probe), handler.unitOf(probe)]).toEqual([7, 'probe-unit']);
    });

    it('dispatches the arithmetic to the declarer that owns the coded operand', () => {
        const handler = foldOverTwoDeclarers();
        expect(handler.add(brl, brl)).toEqual({ amount: 24, currency_code: 'BRL' });
        expect(handler.scale(probe, 2)).toEqual({ probe: 14 });
    });

    it('refuses a value no declarer owns by name, not as a TypeError on undefined', () => {
        const handler = foldOverTwoDeclarers();
        expect(() => handler.magnitudeOf(42)).toThrow(/no coded-magnitude type owns this value/);
        expect(() => handler.unitOf(42)).toThrow(/no coded-magnitude type owns this value/);
    });
});
