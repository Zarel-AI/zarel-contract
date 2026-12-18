// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A lookup: `<reference>.<entity>@<back>.fn(value, filter)` at an entity's checks, rooted at a
 * single `reference` of the written record and keyed on the record that reference names. `written.<field>`
 * names a field of the written record inside its filter.
 */

import { parseExpression } from '@zarel-ai/expression-core';
import { validateContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';
import { analyzeTemporalExpression } from '../src/type-inference';
import { buildTypeScope } from '../src/type-scope';
import { lowerLookup, lookupsOf } from '../src/lookup-lowering';
import { personalReadOf } from '../src/personal-read';

const professionals: ValidatableEntity = { name: 'professionals', fields: [{ name: 'name', type: 'string' }] };
const hours: ValidatableEntity = {
    name: 'working_hours',
    fields: [
        { name: 'professional', type: 'reference', references: 'professionals' },
        { name: 'weekday', type: 'number' },
        { name: 'opens_at', type: 'time' },
        { name: 'closes_at', type: 'time' },
    ],
};
const appointments: ValidatableEntity = {
    name: 'appointments',
    fields: [
        { name: 'professional', type: 'reference', references: 'professionals' },
        { name: 'others', type: 'reference[]', references: 'professionals' },
        { name: 'title', type: 'string' },
        { name: 'starts_at', type: 'datetime' },
        { name: 'ends_at', type: 'datetime' },
    ],
};
const all = [professionals, hours, appointments];

const LOOKUP = 'professional.working_hours@professional.max(closes_at, weekday == weekday(written.starts_at))';

const errorsOf = (expression: string): string[] => validateContractExpressions({
    entities: all.map(e => (e.name !== 'appointments' ? e : {
        ...e, checks: [{ name: 'within_hours', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], expression, message: 'm' }],
    })),
} as never, all, {}).errors;

describe('a lookup at checks', () => {
    it('publishes when rooted at a scalar reference whose back-reference points at the same entity', () => {
        expect(errorsOf(`time(ends_at) <= ${LOOKUP}`)).toEqual([]);
    });

    it('is refused when its root is a list of records, naming why', () => {
        const errors = errorsOf(LOOKUP.replace('professional.working_hours', 'others.working_hours'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/lookup root 'others' is a list of records/);
    });

    it('is refused when its root is not a reference', () => {
        expect(errorsOf(LOOKUP.replace('professional.working_hours', 'title.working_hours')).join()).toMatch(/lookup root 'title' is not a reference/);
    });

    it('is refused when its root is no field of the record', () => {
        expect(errorsOf(LOOKUP.replace('professional.working_hours', 'nobody.working_hours')).join()).toMatch(/lookup root 'nobody' is not a field of 'appointments'/);
    });

    it('is refused when the back-reference points at another entity than the root names', () => {
        const wrongBack = { ...appointments, fields: [...appointments.fields, { name: 'room', type: 'reference', references: 'professionals' }] };
        const other: ValidatableEntity = { name: 'rooms', fields: [{ name: 'n', type: 'string' }] };
        const hoursOfRooms: ValidatableEntity = { ...hours, fields: hours.fields.map(f => (f.name === 'professional' ? { ...f, references: 'rooms' } : f)) };
        const entities = [professionals, other, hoursOfRooms, wrongBack];
        const errors = validateContractExpressions({
            entities: entities.map(e => (e.name !== 'appointments' ? e : { ...e, checks: [{ name: 'c', on: [{ kind: 'verb', verb: 'create' }], expression: `time(ends_at) <= ${LOOKUP}`, message: 'm' }] })),
        } as never, entities, {}).errors;
        expect(errors.join()).toMatch(/points to 'rooms', not 'professionals'/);
    });

    it('types `written.<field>` against the written record: a mistyped comparison is refused', () => {
        const errors = errorsOf(`time(ends_at) <= ${LOOKUP.replace('written.starts_at', 'written.title')}`);
        expect(errors.length).toBeGreaterThan(0);
    });

    it('refuses `written.<field>` naming no field of the written record', () => {
        expect(errorsOf(`time(ends_at) <= ${LOOKUP.replace('written.starts_at', 'written.nothing')}`).join()).toMatch(/nothing/);
    });
});

describe('a lookup lowers to one SQL aggregate, or is refused at publish', () => {
    const lowered = (aggregate: string): ReturnType<typeof lowerLookup> => {
        const entities = all;
        const ast = analyzeTemporalExpression(parseExpression(aggregate), buildTypeScope(appointments, entities), 'check');
        expect(ast.errors).toEqual([]);
        const [lookup] = lookupsOf(ast.ast);
        return lowerLookup(lookup as never, ast.type, appointments, entities);
    };

    it('plans the hours lookup: the rows\' times as ms of day, the weekday bound as a parameter', () => {
        const plan = lowered(LOOKUP);
        expect(plan.kind).toBe('push');
        if (plan.kind !== 'push') return;
        expect(plan.valueType).toBe('time');
        expect(plan.plan.rows).toEqual({ kind: 'reverse', links: [{ source: 'working_hours', field: 'professional', pointsAt: 'professionals' }] });
        expect(plan.plan.aggregate).toEqual(expect.objectContaining({
            fn: 'max', resultType: 'number',
            value: { op: 'clock', name: 'closes_at', reading: 'double' },
            filter: expect.objectContaining({ op: 'same', right: { op: 'parameter', index: 0, reading: 'double' } }),
        }));
        expect(plan.parameters).toHaveLength(1);
        expect(plan.parameters[0]?.expression).toEqual(expect.objectContaining({ type: 'Call', callee: 'weekday', args: [{ type: 'Identifier', name: 'starts_at' }] }));
    });

    it('plans a row\'s time compared with a time of the written record, both as ms of day', () => {
        const plan = lowered('professional.working_hours@professional.count(null, opens_at <= time(written.starts_at))');
        expect(plan.kind).toBe('push');
        if (plan.kind !== 'push') return;
        expect(plan.plan.aggregate.filter).toEqual({
            op: 'order', operator: '<=', reading: 'boolean',
            left: { op: 'clock', name: 'opens_at', reading: 'double' }, right: { op: 'parameter', index: 0, reading: 'double' },
        });
    });

    it('is refused at publish when its filter is a call over the counted row, which SQL does not evaluate', () => {
        expect(errorsOf('time(ends_at) <= professional.working_hours@professional.max(closes_at, abs(weekday) == 1)').join()).toMatch(/lookup 'professional\.working_hours@professional\.max\(\.\.\.\)' cannot be evaluated/);
    });
});

describe('what a lookup reads and says', () => {
    it('a lookup typed `duration` lowers, and one typed string is refused at publish naming its type', () => {
        const withSlot: ValidatableEntity = { ...hours, fields: [...hours.fields, { name: 'slot', type: 'duration' }, { name: 'label', type: 'string' }] };
        const entities = [professionals, withSlot, appointments];
        const run = (expression: string): string[] => validateContractExpressions({
            entities: entities.map(e => (e.name !== 'appointments' ? e : { ...e, checks: [{ name: 'c', on: [{ kind: 'verb', verb: 'create' }], expression, message: 'm' }] })),
        } as never, entities, {}).errors;
        expect(run('professional.working_hours@professional.max(slot, weekday == 1) == null')).toEqual([]);
        expect(run('professional.working_hours@professional.max(label, weekday == 1) == "a"').join()).toMatch(/cannot be evaluated/);
    });

    it('a lookup stands beside an aggregation, never inside one', () => {
        expect(errorsOf('others.count(professional.working_hours@professional.count() > 0) > 0').join()).toMatch(/cannot stand inside another aggregation/);
    });

    it('`written.<field>` in a lookup is a read of the written record\'s own field, personal or not', () => {
        const withNote: ValidatableEntity = { ...appointments, fields: [...appointments.fields, { name: 'note', type: 'string', personal: true }] };
        const hoursWithLabel: ValidatableEntity = { ...hours, fields: [...hours.fields, { name: 'label', type: 'string' }] };
        const catalog = [professionals, hoursWithLabel, withNote];
        const judge = personalReadOf(withNote, catalog);
        expect(judge(parseExpression('professional.working_hours@professional.count(null, weekday == weekday(written.starts_at)) == 0'))).toBeUndefined();
        expect(judge(parseExpression('professional.working_hours@professional.count(null, label == written.note) == 0'))).toMatchObject({ kind: 'personal', field: 'note' });
    });

    it('a limit\'s details are read with the rows profile: a lookup there is refused', () => {
        const run = validateContractExpressions({
            entities: all.map(e => (e.name !== 'appointments' ? e : {
                ...e, checks: [{ name: 'cap', on: [{ kind: 'verb', verb: 'create' }], limit: { over: 'professional', aggregate: 'count()', window: 'P1D', max: '3' }, message: 'm', details: [{ label: 'closes', expression: LOOKUP }] }],
            })),
        } as never, all, {}).errors;
        expect(run.join()).toMatch(/lookup 'professional\.working_hours@professional\.max\(\.\.\.\)' is not allowed at 'checks'/);
    });
});
