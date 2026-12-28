// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `as_of` is the day a computed field is read for, supplied by the engine as `actor` is a person. It is a `date`, it has
 * one value per day, so nothing keeps it for the record, and an event rule's field reads no `actor`, since a reaction has
 * no reader.
 */
import { judgeContractExpressions } from '../src/expression-validator.js';
import { lowerComputedValue } from '../src/computed-value-lowering.js';
import type { ContractDocument } from '../src/expression-site-table.js';
import type { ValidatableEntity, ValidatableField } from '../src/expression-validator.js';

const computed = (name: string, type: string, expression: string, compute: Record<string, unknown> = {}): ValidatableField =>
    ({ name, type, compute: { expression, strategy: 'read', cache: false, ...compute } }) as ValidatableField;

const leases = (...fields: ValidatableField[]): ValidatableEntity[] => [
    { name: 'leases', fields: [
        { name: 'status', type: 'enum' }, { name: 'due_day', type: 'number' }, { name: 'start_date', type: 'date' },
        { name: 'manager', type: 'reference', references: 'users' }, ...fields,
    ] as ValidatableField[] },
    { name: 'users', fields: [{ name: 'email', type: 'string' }] },
];

const judge = (entities: ValidatableEntity[], rest: Partial<ContractDocument> = {}): readonly string[] =>
    judgeContractExpressions({ ...rest, entities } as unknown as ContractDocument, entities, { namesAnInstant: () => true } as never).errors;

const RENT_DUE = 'status == \'active\' and due_day == day(as_of) and start_date <= as_of';

describe('a computed field reads `as_of`', () => {
    it('as a date', () => {
        expect(judge(leases(computed('is_rent_due', 'boolean', RENT_DUE)))).toEqual([]);
        expect(judge(leases(computed('today_is', 'date', 'as_of')))).toEqual([]);
        expect(judge(leases(computed('bad', 'boolean', 'as_of == due_day')))).not.toEqual([]);
    });

    it.each([
        ['strategy: write', { strategy: 'write' }], ['cache: true', { cache: true }],
    ])('and is refused with `%s`, which would keep one day\'s value', (words, compute) => {
        expect(judge(leases(computed('is_rent_due', 'boolean', RENT_DUE, compute)))).toEqual([expect.stringMatching(new RegExp(`reads 'as_of', so it has one value per day.*${words}`))]);
    });

    it('and so is a field that reads one that does', () => {
        expect(judge(leases(computed('is_rent_due', 'boolean', RENT_DUE), computed('is_late', 'boolean', 'not is_rent_due', { cache: true }))))
            .toEqual([expect.stringMatching(/'is_late'.*reads a field that reads 'as_of'.*per day/)]);
    });

    it('and `today()` stays refused there', () => {
        expect(judge(leases(computed('is_started', 'boolean', 'start_date <= today()')))).not.toEqual([]);
    });

    it('a check does not read it: it has `today()`', () => {
        const entities = leases();
        const checks = [{ name: 'started', on: ['create'], expression: 'start_date <= as_of' }];
        expect(judge(entities.map((e) => (e.name === 'leases' ? { ...e, checks } : e)) as never)).toEqual([expect.stringMatching(/as_of/)]);
    });

    it('SQL evaluates it as the day it is handed, and refuses one it is not', () => {
        const entities = leases(computed('is_started', 'boolean', 'start_date <= as_of'));
        const asOf = Date.UTC(2026, 11, 25);
        expect(JSON.stringify(lowerComputedValue('is_started', entities[0] as ValidatableEntity, entities, { asOf }))).toContain(String(asOf));
        expect(lowerComputedValue('is_started', entities[0] as ValidatableEntity, entities, {}).kind).toBe('refused');
    });
});

describe('an event rule\'s `when` reads no `actor`', () => {
    const rules = (when: string): Partial<ContractDocument> => ({ events: { rules: [{ name: 'rent', on: 'record.updated', entity: 'leases', when }] } });
    const entities = leases(
        computed('is_mine', 'boolean', 'manager == actor'), computed('is_not_mine', 'boolean', 'not is_mine'),
        computed('is_started', 'boolean', 'start_date <= as_of'),
    );

    it.each(['is_mine', 'is_not_mine'])('refuses %s, which has one value per reader', (when) => {
        expect(judge(entities, rules(when))).toEqual([expect.stringMatching(new RegExp(`Event rule 'rent'.*'${when}'.*actor`))]);
    });

    it('admits a field that reads the day', () => {
        expect(judge(entities, rules('is_started'))).toEqual([]);
    });

    describe('on `record.deleted`, whose delete may have taken the records it reads', () => {
        const deleted = (when: string): Partial<ContractDocument> => ({ events: { rules: [{ name: 'gone', on: 'record.deleted', entity: 'leases', when }] } });
        const visited = [
            ...leases(computed('visit_count', 'number', 'visits@lease.count()'),
                computed('is_visited', 'boolean', 'visit_count > 3'), computed('is_started', 'boolean', 'start_date <= as_of')),
            { name: 'visits', fields: [{ name: 'lease', type: 'reference', references: 'leases' }] },
        ] as ValidatableEntity[];

        it('refuses a field that reaches another record through a field of its own', () => {
            expect(judge(visited, deleted('is_visited')))
                .toEqual([expect.stringMatching(/Event rule 'gone'.*'is_visited' reads another record.*through 'visit_count'/)]);
        });

        it('admits one that reads the deleted record alone', () => {
            expect(judge(visited, deleted('is_started'))).toEqual([]);
        });
    });
});
