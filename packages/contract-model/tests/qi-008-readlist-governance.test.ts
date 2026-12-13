// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-008 (ADR-0127 US5) — out-of-scope governance is DECLARED, not silently
 * discarded. Reads/lists are not gated at the write floor, so gate-only
 * governance on them is enforced nowhere. Per-member (verified code-first vs
 * real consumers):
 *   - `preconditions` on read/list → high-severity
 *     ADVISORY (they shape the conversational plane's menu and prompt) — declared, warned.
 *   - a mutating verb → neither (governance is enforced at the floor).
 */

import { checkReadListGovernance } from '../src/parser/contract-validator-readlist-governance';
import type { SystemContract } from '../src/parser/contract-schema';

function makeContract(action: Record<string, unknown>): SystemContract {
    return {
        spec_version: '1.0',
        metadata: { name: 'test-tenant' },
        roles: [],
        entities: [{ name: 'orders', label: 'Order', description: '', fields: [] }],
        actions: [{ entity: 'orders', ...action }],
    } as unknown as SystemContract; // a deliberately partial fixture: only the sections the check reads
}

describe('QI-008 — read/list governance is declared, not discarded', () => {
    it('ADVISES (warns) preconditions on a read verb', () => {
        const c = makeContract({
            name: 'peek_order', type: 'read',
            preconditions: [{ op: 'entity_exists', entity: 'orders' }],
        });
        const warnings = checkReadListGovernance(c);
        const rules = warnings.map((w) => w.rule);
        expect(rules).toContain('preconditions-on-read');
        expect(warnings.every((w) => w.action_name === 'peek_order')).toBe(true);
    });

    it('ADVISES the same on a list verb', () => {
        const c = makeContract({ name: 'scan_orders', type: 'list', preconditions: [{ op: 'entity_exists', entity: 'orders' }] });
        expect(checkReadListGovernance(c).map((w) => w.rule)).toContain('preconditions-on-read');
    });

    it('does NOT advise on a mutating verb (governance IS enforced at the floor)', () => {
        const c = makeContract({
            name: 'cancel_order', type: 'update',
            preconditions: [{ op: 'entity_exists', entity: 'orders' }],
        });
        expect(checkReadListGovernance(c)).toEqual([]);
    });
});
