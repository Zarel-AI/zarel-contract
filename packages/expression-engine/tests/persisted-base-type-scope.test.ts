// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * F7 (conditional-confirmation follow-up, 2026-07-27) — `persisted.<field>` must
 * TYPE, not just resolve.
 *
 * Spec 20260724-180120 admitted `persisted.<field>` (the record BEFORE the write)
 * for reference validation on `checks`, but never taught it to the `TypeScope`.
 * `buildTypeScope` routes every member node through `resolveNavigationType`, which
 * walks REFERENCE fields — and `persisted` is not a reference field, so it fell off
 * the first hop and inferred `unknown`.
 *
 * `unknown` is not benign here. Date-literal promotion (ADR-0122 NG-006) is
 * SIBLING-GATED: an ISO string is promoted to a UTC-ms epoch only where its binary
 * sibling resolves to `date`. Meanwhile `eval-context` canonicalizes the prior
 * record's temporal fields through the SAME conversion as the payload, so at
 * runtime `persisted.<date>` IS epoch ms. Without the type, the literal stays a
 * string and the comparison is epoch-ms-number vs ISO-string — which does not
 * throw, does not warn, and silently returns the wrong verdict on a guard whose
 * entire job is deciding whether a human must approve a write.
 *
 * These run against the REAL `buildTypeScope` rather than a hand-written scope,
 * because a hand-written scope is exactly what hid the defect: the promotion logic
 * was always correct, and the scope feeding it was not.
 */

import { parseExpression } from '@zarel-ai/expression-core';
import type { ExpressionAST } from '@zarel-ai/expression-core';
import { buildTypeScope } from '../src/type-scope';
import type { ValidatableEntity } from '../src/expression-validator';
import { analyzeTemporalExpression } from '../src/type-inference';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler';
import { dateToEpoch } from '../src/temporal';

const CLAIMS: ValidatableEntity = {
    name: 'claims',
    fields: [
        { name: 'start_date', type: 'date' },
        { name: 'approved_at', type: 'datetime' },
        { name: 'amount', type: 'number' },
        { name: 'status', type: 'string' },
        { name: 'adjuster', type: 'reference', references: 'users' },
    ],
} as unknown as ValidatableEntity;

const USERS: ValidatableEntity = {
    name: 'users',
    fields: [{ name: 'hired_on', type: 'date' }],
} as unknown as ValidatableEntity;

const ALL = [CLAIMS, USERS];
const scope = (): ReturnType<typeof buildTypeScope> => buildTypeScope(CLAIMS, ALL);

const analyze = (expr: string): ReturnType<typeof analyzeTemporalExpression> => analyzeTemporalExpression(parseExpression(expr), scope(), 'check');

/** Does the AST contain a promoted DateLiteral anywhere? */
function hasDateLiteral(node: ExpressionAST): boolean {
    switch (node.type) {
    case 'DateLiteral': return true;
    case 'Binary': return hasDateLiteral(node.left) || hasDateLiteral(node.right);
    case 'Unary': return hasDateLiteral(node.operand);
    case 'Conditional': return hasDateLiteral(node.test) || hasDateLiteral(node.consequent) || hasDateLiteral(node.alternate);
    case 'Call': return node.args.some(hasDateLiteral);
    case 'Aggregation': return (!!node.expression && hasDateLiteral(node.expression)) || (!!node.filter && hasDateLiteral(node.filter));
    default: return false;
    }
}

describe('F7 — persisted.<field> carries the owning entity\'s field type', () => {
    it('types a persisted date field as `date`', () => {
        expect(scope().resolve(parseExpression('persisted.start_date') as never)).toBe('date');
    });

    it('types a persisted datetime field as `datetime`', () => {
        expect(scope().resolve(parseExpression('persisted.approved_at') as never)).toBe('datetime');
    });

    it('types non-temporal persisted fields too', () => {
        expect(scope().resolve(parseExpression('persisted.amount') as never)).toBe('number');
        expect(scope().resolve(parseExpression('persisted.status') as never)).toBe('string');
    });

    it('is `unknown` for a field the entity does not declare', () => {
        expect(scope().resolve(parseExpression('persisted.nope') as never)).toBe('unknown');
    });

    it('does not fabricate a type for navigation THROUGH persisted', () => {
        // The runtime `resolve('persisted')` hands back the prior record itself; it
        // hydrates no further hop, and publish-time validation admits only the
        // owning entity's own fields. Typing `persisted.adjuster.hired_on` would
        // claim a value nothing produces.
        expect(scope().resolve(parseExpression('persisted.adjuster.hired_on') as never)).toBe('unknown');
    });
});

describe('F7 — the sibling-gated date literal now promotes against persisted', () => {
    it('promotes an ISO literal compared to persisted.<date>', () => {
        const { ast, errors } = analyze('persisted.start_date < \'2026-01-01\'');
        expect(errors).toEqual([]);
        expect(hasDateLiteral(ast)).toBe(true);
    });

    it('promotes in either operand order', () => {
        expect(hasDateLiteral(analyze('\'2026-01-01\' > persisted.start_date').ast)).toBe(true);
    });

    it('does NOT promote against a non-temporal persisted field', () => {
        expect(hasDateLiteral(analyze('persisted.status == \'2026-01-01\'').ast)).toBe(false);
    });

    // The end-to-end point: the promoted literal and the canonicalized prior value
    // are the same representation, so the comparison answers correctly.
    it('compares correctly at runtime against the canonicalized prior record', () => {
        const { ast } = analyze('persisted.start_date < \'2026-01-01\'');
        const prior = { start_date: dateToEpoch('2025-06-01') };
        const ctx = {
            field: () => null,
            resolve: (base: string) => (base === 'persisted' ? prior : null),
            collection: () => [],
        } as unknown as ExecutionContext;
        expect(compileExpression(ast)(ctx)).toBe(true);
    });

    it('answers the other direction correctly too', () => {
        const { ast } = analyze('persisted.start_date < \'2026-01-01\'');
        const prior = { start_date: dateToEpoch('2026-06-01') };
        const ctx = {
            field: () => null,
            resolve: (base: string) => (base === 'persisted' ? prior : null),
            collection: () => [],
        } as unknown as ExecutionContext;
        expect(compileExpression(ast)(ctx)).toBe(false);
    });
});
