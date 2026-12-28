// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The approval-request status vocabulary.
 *
 * What is worth asserting here is NOT the three members — a test that re-lists them is a fourth
 * copy of the thing this module exists to stop. What is worth asserting is the two properties the
 * readers stand on:
 *
 *   · `approvalRequestDisposition` is TOTAL — every declared member has an answer, and the
 *     assertion quantifies over the declaration rather than over a list written here, so a member
 *     added without an arm fails this test as well as the build.
 *   · `RESOLVED_APPROVAL_REQUEST_STATUSES` is DERIVED — it is exactly the members a waiter acts
 *     on, so the sweep's join set cannot drift from what the two resume readers do.
 */
import {
    RESOLVED_APPROVAL_REQUEST_STATUSES,
    APPROVAL_REQUEST_STATUSES,
    isApprovalRequestStatus,
    approvalRequestDisposition,
    approvalRequestStatusOf,
    approvalRequestSubjectOf,
    approvalRequestTargetOf,
} from '../src/domain/types/approval-request';

describe('approvalRequestDisposition', () => {
    it('answers for every declared member — quantified over the declaration, not a copy', () => {
        for (const status of APPROVAL_REQUEST_STATUSES) {
            expect(['awaiting', 'proceed', 'abandon']).toContain(approvalRequestDisposition(status));
        }
    });

    it('holds only for `pending`: a waiter that holds on anything else waits for a decision already made', () => {
        const awaiting = APPROVAL_REQUEST_STATUSES
            .filter((status) => approvalRequestDisposition(status) === 'awaiting');
        expect(awaiting).toEqual(['pending']);
    });

    it('separates the two ways a request stops being open — granted, and not granted', () => {
        expect(approvalRequestDisposition('approved')).toBe('proceed');
        expect(approvalRequestDisposition('rejected')).toBe('abandon');
        // A request past its deadline will not be granted either — a waiter ends.
        expect(approvalRequestDisposition('expired')).toBe('abandon');
        // Nor will a held write whose record moved before it was approved.
        expect(approvalRequestDisposition('superseded')).toBe('abandon');
        // Nor will a held write nobody decided before the run that raised it ended.
        expect(approvalRequestDisposition('run_ended')).toBe('abandon');
    });
});

describe('approvalRequestSubjectOf — the discriminated half of a stored row', () => {
    const write = {
        id: 'r1', kind: 'write', entity_name: 'tickets', verb: 'update', record_id: 7, write_payload: '{"status":"closed"}',
        write_identity_mac: 'mac', record_digest: 'a'.repeat(64),
        guard_deciders: '[{"guard":"confirm_close","deciders":["supervisor"],"element":"check","entity":"tickets","reads":[]}]', owner_name: null, governed_action: null, carried_out_at: null, not_carried_out_reason: null,
    };

    it('reads a transition row as its transition', () => {
        expect(approvalRequestSubjectOf({
            id: 't1', kind: 'transition', entity_name: 'tickets', instance_id: 'i1', record_id: 3, field_name: 'status',
            current_state: 'open', requested_transition: 'closed',
        })).toEqual({
            kind: 'transition', entity_name: 'tickets', instance_id: 'i1', record_id: 3, field_name: 'status',
            current_state: 'open', requested_transition: 'closed', action_name: undefined,
        });
    });

    it('reads the action a transition\'s requester named — and the target, which a trace reads, never carries it', () => {
        const row = {
            id: 't2', kind: 'transition', instance_id: 'i1', record_id: 3, field_name: 'status',
            current_state: 'open', requested_transition: 'closed', governed_action: 'close_ticket',
        };
        expect(approvalRequestSubjectOf(row)).toMatchObject({ kind: 'transition', action_name: 'close_ticket' });
        expect(approvalRequestTargetOf(row)).not.toHaveProperty('action_name');
    });

    it('reads a write row with its payload and guards parsed, and every absent column as `undefined`', () => {
        expect(approvalRequestSubjectOf(write)).toEqual({
            kind: 'write', entity_name: 'tickets', verb: 'update', record_id: 7, write_payload: { status: 'closed' },
            write_identity_mac: 'mac',
            guard_deciders: [{ guard: 'confirm_close', deciders: ['supervisor'], element: 'check', entity: 'tickets', reads: [] }], record_digest: 'a'.repeat(64),
            judged_by_transition: false, owner_name: undefined, action_name: undefined, carried_out_at: undefined, not_carried_out_reason: undefined,
        });
    });

    it('reads a held create as having no record', () => {
        expect(approvalRequestSubjectOf({ ...write, verb: 'create', record_id: null, record_digest: null, owner_name: 'ana' }))
            .toMatchObject({ kind: 'write', verb: 'create', record_id: undefined, record_digest: undefined, owner_name: 'ana' });
    });

    it('reads a write row\'s TARGET without what it holds — a reader that never selects the values asks only this', () => {
        const { write_payload: _p, write_identity_mac: _m, ...unselected } = write;
        // The names are read off the ONE stored list of guards and their deciders.
        expect(approvalRequestTargetOf(unselected)).toEqual({
            kind: 'write', entity_name: 'tickets', verb: 'update', record_id: 7,
            guard_deciders: [{ guard: 'confirm_close', deciders: ['supervisor'], element: 'check', entity: 'tickets', reads: [] }],
        });
        expect(() => approvalRequestTargetOf({ ...unselected, verb: 'upsert' })).toThrow(/carries the verb "upsert"/);
        expect(() => approvalRequestSubjectOf({ ...write, write_payload: '[]' })).toThrow(/no readable payload/);
        expect(() => approvalRequestSubjectOf({ ...write, guard_deciders: '[{"guard":"g"}]' })).toThrow(/no readable guards/);
        // A held write's guard says where it is declared, or its approver could not be shown its words.
        expect(() => approvalRequestSubjectOf({ ...write, guard_deciders: '[{"guard":"g","deciders":["s"]}]' })).toThrow(/no readable guards/);
        expect(() => approvalRequestSubjectOf({ ...write, guard_deciders: '[{"guard":"g","deciders":["s"],"element":"tool","entity":"tickets"}]' })).toThrow(/no readable guards/);
        // And the computed fields it reads, which its record's digest covers.
        expect(() => approvalRequestSubjectOf({ ...write, guard_deciders: '[{"guard":"g","deciders":["s"],"element":"check","entity":"tickets"}]' })).toThrow(/no readable guards/);
        expect(() => approvalRequestSubjectOf({ ...write, guard_deciders: '[{"guard":"g","deciders":["s"],"element":"check","entity":"tickets","reads":[3]}]' })).toThrow(/no readable guards/);
    });

    it('reads a role-assignment row as the grant and the sections it waits on (ADR-0149 D11) — and no entity', () => {
        const grant = {
            id: 'r1', kind: 'role_assignment', assignee_name: 'dan', role_name: 'approver',
            assignment_expires_at: '2026-12-31T00:00:00.000Z',
            guard_deciders: '[{"guard":"timezone","deciders":["approver"]}]',
            carried_out_at: null, not_carried_out_reason: null,
        };
        expect(approvalRequestSubjectOf(grant)).toEqual({
            kind: 'role_assignment', assignee_name: 'dan', role_name: 'approver',
            assignment_expires_at: new Date('2026-12-31T00:00:00.000Z'),
            guard_deciders: [{ guard: 'timezone', deciders: ['approver'] }],
            carried_out_at: undefined, not_carried_out_reason: undefined,
        });
        expect(approvalRequestTargetOf(grant)).toEqual({
            kind: 'role_assignment', assignee_name: 'dan', role_name: 'approver',
            guard_deciders: [{ guard: 'timezone', deciders: ['approver'] }],
        });
        expect(() => approvalRequestTargetOf({ ...grant, role_name: null })).toThrow(/names no assignee or role/);
    });

    it('THROWS on a kind or a verb outside the vocabulary — the CHECKs should make it unreachable', () => {
        expect(() => approvalRequestSubjectOf({ ...write, kind: 'approval' })).toThrow(/kind holds "approval"/);
        expect(() => approvalRequestSubjectOf({ ...write, verb: 'upsert' })).toThrow(/carries the verb "upsert"/);
    });
});

describe('RESOLVED_APPROVAL_REQUEST_STATUSES', () => {
    // A LITERAL, and the first version of this test was the derivation instead — which is the
    // shape this repository calls a double that restates the predicate. It asserted
    // `RESOLVED === APPROVAL_REQUEST_STATUSES.filter(s => disposition(s) !== 'awaiting')`, i.e.
    // it re-ran the implementation and compared it to itself: replacing the implementation with a
    // hand-written `['approved', 'rejected']` — the gate's own mutant 04 — left it green, because
    // both sides then evaluate to the same two members.
    //
    // A second reading is worth having only when something could make it disagree, so this one is
    // written INDEPENDENTLY. It cannot see mutant 04's shape either — no value comparison can, and
    // holding "derived, not listed" is gate clause 4's job — but it does hold what this test claims
    // to: that the members are these and not others, whatever route produced them.
    it('is exactly [approved, rejected, expired, superseded, run_ended] — the five that mean the request is closed', () => {
        expect([...RESOLVED_APPROVAL_REQUEST_STATUSES]).toEqual(['approved', 'rejected', 'expired', 'superseded', 'run_ended']);
    });

    it('is the complement of `awaiting` over the vocabulary — no member is in neither half', () => {
        const awaiting = APPROVAL_REQUEST_STATUSES
            .filter((status) => approvalRequestDisposition(status) === 'awaiting');
        expect([...awaiting, ...RESOLVED_APPROVAL_REQUEST_STATUSES].sort())
            .toEqual([...APPROVAL_REQUEST_STATUSES].sort());
    });

    it('is not empty and is not the whole vocabulary — a set that were either would gate nothing', () => {
        expect(RESOLVED_APPROVAL_REQUEST_STATUSES.length).toBeGreaterThan(0);
        expect(RESOLVED_APPROVAL_REQUEST_STATUSES.length).toBeLessThan(APPROVAL_REQUEST_STATUSES.length);
    });

    it('is frozen — a reader that mutated it would move the sweep for the whole process', () => {
        expect(Object.isFrozen(RESOLVED_APPROVAL_REQUEST_STATUSES)).toBe(true);
    });
});

describe('isApprovalRequestStatus', () => {
    it('admits every declared member', () => {
        for (const status of APPROVAL_REQUEST_STATUSES) expect(isApprovalRequestStatus(status)).toBe(true);
    });

    // `withdrawn` stands for a member nothing declares, the way `expired` did before it was given a
    // writer; a case variant of a real member is refused too.
    it.each(['withdrawn', 'EXPIRED', 'Approved', '', 'approved ', null, undefined, 7, {}])(
        'refuses %p',
        (value) => { expect(isApprovalRequestStatus(value)).toBe(false); },
    );
});

describe('approvalRequestStatusOf — the boundary, and its fail DIRECTION', () => {
    it('returns every declared member unchanged', () => {
        for (const status of APPROVAL_REQUEST_STATUSES) {
            expect(approvalRequestStatusOf(status)).toBe(status);
        }
    });

    // WHY THIS THROWS RATHER THAN DEFAULTING, stated as a test because the reason is not local:
    // three DB mappers used an unchecked `as` here, and `approvalRequestDisposition` returns
    // `undefined` at runtime for a value outside the union. `undefined !== 'awaiting'`, so the
    // HITL resume's pre-claim gate would have read an unrecognised status as DECIDED. The
    // hand-spelled predicate it replaced failed CLOSED on the same value.
    it.each(['withdrawn', 'PENDING', '', 'approved '])('refuses %p rather than guessing', (raw) => {
        expect(() => approvalRequestStatusOf(raw)).toThrow(/not a member of the declared vocabulary/);
    });

    it('a value it would let through is never one the disposition cannot answer', () => {
        // The two are one obligation: whatever this admits, that must classify.
        for (const status of APPROVAL_REQUEST_STATUSES) {
            expect(['awaiting', 'proceed', 'abandon'])
                .toContain(approvalRequestDisposition(approvalRequestStatusOf(status)));
        }
    });
});
