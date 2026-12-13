// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/** A grant's `transitions:` names transitions of the entity's own state machine, judged with the `when.record` pass. */
import { recordConditionViolations, type RecordConditionShape } from '../src/parser/contract-validator-record-condition';

const contract = (transitions: string[], withMachine = true): RecordConditionShape => ({
    entities: [{ name: 'orders', fields: [{ name: 'status', transitions: withMachine ? [{ from: 'ready', to: 'delivering' }] : undefined }] }],
    authorization: [{ role: 'driver', grants: [{ on: 'records/orders', actions: [{ update: { fields: { kind: 'only', only: [{ field: 'status', transitions: { kind: 'only', only: transitions.map((transition) => ({ transition })) } }] } } }] }] }],
});

describe('a grant transition names a transition of the entity', () => {
    it('accepts a transition the machine declares', () => {
        expect(recordConditionViolations(contract(['ready->delivering']))).toEqual([]);
    });

    it('refuses a transition the machine does not declare, naming it', () => {
        expect(recordConditionViolations(contract(['ready->done']))).toEqual([expect.stringContaining('transitions: [status.ready->done]')]);
    });

    it('refuses a transition on an entity with no state machine', () => {
        expect(recordConditionViolations(contract(['ready->delivering'], false))).toHaveLength(1);
    });
});

describe('an update grant that keeps a state field declares its transitions', () => {
    // A transition lives inside the field it moves, so a grant cannot name a transition of a field it does not keep (it is refused):
    // what is left to judge is the field it keeps WITHOUT them, which opens none and has no default to read.
    const keeping = (fields: ReadonlyArray<Record<string, unknown>> | undefined): RecordConditionShape => ({
        entities: [{ name: 'orders', fields: [{ name: 'status', transitions: [{ from: 'ready', to: 'delivering' }] }, { name: 'notes' }] }],
        authorization: [{ role: 'driver', grants: [{ on: 'records/orders', actions: [{ update: { fields: fields === undefined ? { kind: 'all' } : { kind: 'only', only: fields } } }] }] }] as never,
    });

    it('refuses a state field kept with no `transitions`: it would open nothing and say it did', () => {
        expect(recordConditionViolations(keeping([{ field: 'status' }, { field: 'notes' }]))).toEqual([expect.stringContaining('keeps \'status\', which has a state machine, and declares no `transitions` for it')]);
    });

    it('accepts it with its transitions, with a field that has no machine, or with `fields: { kind: all }`', () => {
        expect(recordConditionViolations(keeping([{ field: 'status', transitions: { kind: 'all' } }, { field: 'notes' }]))).toEqual([]);
        expect(recordConditionViolations(keeping([{ field: 'notes' }]))).toEqual([]);
        expect(recordConditionViolations(keeping(undefined))).toEqual([]);
    });

    it('refuses `transitions` inside a field that declares no state machine', () => {
        expect(recordConditionViolations(keeping([{ field: 'notes', transitions: { kind: 'all' } }])))
            .toEqual([expect.stringContaining('gives \'notes\' `transitions`, but \'notes\' is not a field of \'orders\' that declares a state machine')]);
    });
});

describe('a grant check names a check of the entity', () => {
    const withChecks = (checks: string[]): RecordConditionShape => ({
        entities: [{ name: 'orders', fields: [], checks: [{ name: 'big_refund' }] }],
        authorization: [{ role: 'lead', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }, { approve: { checks: { kind: 'only', only: checks }, transitions: { kind: 'all' } } }] }] }],
    });

    it('accepts a declared check and refuses another, naming it', () => {
        expect(recordConditionViolations(withChecks(['big_refund']))).toEqual([]);
        expect(recordConditionViolations(withChecks(['other']))).toEqual([expect.stringContaining('checks: [other]')]);
    });
});

describe('an approver reads what they approve', () => {
    const grantsOf = (actions: unknown[]): RecordConditionShape => ({
        entities: [{ name: 'orders', fields: [], checks: [{ name: 'big_refund' }] }],
        authorization: [{ role: 'lead', grants: [{ on: 'records/orders', actions: actions as never }] }],
    });

    it('refuses `approve` without `read`, and accepts it beside `read`', () => {
        expect(recordConditionViolations(grantsOf([{ approve: { checks: { kind: 'only', only: ['big_refund'] }, transitions: { kind: 'all' } } }]))).toEqual([expect.stringContaining('holds \'approve\' on \'records/orders\' but not \'read\'')]);
        expect(recordConditionViolations(grantsOf([{ read: { fields: { kind: 'all' } } }, { approve: { checks: { kind: 'only', only: ['big_refund'] }, transitions: { kind: 'all' } } }]))).toEqual([]);
    });
});
