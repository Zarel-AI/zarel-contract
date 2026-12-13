// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A dry-run report's `diff` is the publication door's `PublicationDiff` (ADR-0150 D1). The schema
 * that publishes the report checks that shape rather than accepting any value under the key.
 */
import { DryRunReportSchema } from '../../src/domain/types/dry-run.js';

const REPORT = {
    tenant: 'demo',
    replay_window: { from: '2026-04-01T00:00:00Z', to: '2026-04-15T00:00:00Z' },
    sessions_evaluated: 0,
    rules_unchanged: 0,
    outcomes_unchanged: 0,
    outcomes_changed: 0,
    writes_not_replayed: 0,
    change_breakdown: [],
    affected_users: [],
    unknowns: [],
    operational_implications: { estimated_additional_hitl_per_month: 0, required_roles: [] },
    generated_at: '2026-04-15T00:00:00Z',
};

const DIFF = {
    base_hash: null,
    proposed_hash: 'h1',
    base_labels_hash: null,
    proposed_labels_hash: 'l'.repeat(64),
    changes: [{ section: 'roles', path: 'roles/auditor', kind: 'added', before: null, after: { name: 'auditor' }, versioned: true, human_summary: { en: 'Added roles/auditor', es: 'Se agrega roles/auditor' } }],
    hidden_sections: [],
};

describe('DryRunReportSchema.diff', () => {
    it('accepts the diff a publication answers', () => {
        expect(DryRunReportSchema.safeParse({ ...REPORT, diff: DIFF }).success).toBe(true);
    });

    it.each([
        ['absent', undefined],
        ['not an object', 42],
        ['a change in no contract section', { ...DIFF, changes: [{ ...DIFF.changes[0], section: 'nowhere' }] }],
        ['a change of no known kind', { ...DIFF, changes: [{ ...DIFF.changes[0], kind: 'renamed' }] }],
        ['no proposed version', { base_hash: null, changes: [] }],
    ])('refuses a diff that is %s', (_label, diff) => {
        expect(DryRunReportSchema.safeParse({ ...REPORT, diff }).success).toBe(false);
    });
});
