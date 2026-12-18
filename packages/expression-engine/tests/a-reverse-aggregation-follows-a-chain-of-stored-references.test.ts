// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A reverse aggregation follows a chain of stored references.
 *
 * `withdrawal_requests@account.cash_account.sum(amount)` reads the withdrawals whose `account` is a
 * record whose `cash_account` is the owner, so a record no longer carries a COPY of its parent's
 * reference (and a check refusing a copy that differs). Every link is a stored scalar `reference`,
 * the last references the entity that holds the aggregation, and the path is at most
 * {@link MAX_BACK_REF_LINKS} long.
 */
import { MAX_BACK_REF_LINKS, backRefLinks, parseExpression } from '@zarel-ai/expression-core';
import { validateAllComputedFields, validateContractExpressions, type ValidatableEntity } from '../src/expression-validator';
import { decideAggregationPush } from '../src/aggregation-push';

const field = (name: string, type: string, extra: Record<string, unknown> = {}): ValidatableEntity['fields'][number] => ({ name, type, ...extra }) as ValidatableEntity['fields'][number];

const catalog = (over: Record<string, ValidatableEntity['fields']> = {}): ValidatableEntity[] => [
    { name: 'cash_accounts', fields: [field('label', 'string'), ...(over.cash_accounts ?? [])] },
    { name: 'payout_accounts', fields: [field('cash_account', 'reference', { references: 'cash_accounts' }), ...(over.payout_accounts ?? [])] },
    {
        name: 'withdrawal_requests',
        fields: [
            field('account', 'reference', { references: 'payout_accounts' }),
            field('amount', 'number'),
            field('status', 'string'),
            ...(over.withdrawal_requests ?? []),
        ],
    },
    { name: 'holdings', fields: [field('cash_account', 'reference', { references: 'cash_accounts' })] },
    { name: 'sales', fields: [field('holding', 'reference', { references: 'holdings' }), field('proceeds', 'number'), field('status', 'string')] },
];

/** The publish errors of one computed field `probe` on `cash_accounts`. */
const errorsOf = (expression: string, entities = catalog(), strategy = 'read'): string[] => validateAllComputedFields(
    entities.map((e) => (e.name === 'cash_accounts' ? { ...e, fields: [...e.fields, field('probe', 'number', { compute: { expression, strategy } })] } : e)),
    {},
).errors;

/** What the parser refuses `text` with. */
const parseErrorsOf = (text: string): string[] => {
    try {
        parseExpression(text);
        return [];
    } catch (e) {
        return (e as { errors: string[] }).errors;
    }
};

describe('a reverse aggregation path', () => {
    it('parses a path of links and keeps a single link as the field alone', () => {
        const chain = parseExpression('withdrawal_requests@account.cash_account.sum(amount, status != \'rejected\')');
        expect(chain).toMatchObject({ type: 'Aggregation', collection: 'withdrawal_requests', fn: 'sum', backRef: 'account.cash_account' });
        expect(backRefLinks((chain as { backRef: string }).backRef)).toEqual(['account', 'cash_account']);
        expect(parseExpression('withdrawal_requests@account.count()')).toMatchObject({ backRef: 'account' });
    });

    it('refuses a path longer than the limit, naming it', () => {
        const long = Array.from({ length: MAX_BACK_REF_LINKS + 1 }, (_, i) => `l${i}`).join('.');
        expect(parseErrorsOf(`a@${long}.count()`)).toEqual([expect.stringMatching(new RegExp(`at most ${MAX_BACK_REF_LINKS} reference links`))]);
        expect(parseErrorsOf(`a@${long.split('.').slice(0, MAX_BACK_REF_LINKS).join('.')}.count()`)).toEqual([]);
    });
});

describe('publishing a reverse aggregation over a chain', () => {
    it('admits a two-link path whose last link references the owner, with a filter', () => {
        expect(errorsOf('withdrawal_requests@account.cash_account.sum(amount, status != \'rejected\')')).toEqual([]);
        expect(errorsOf('sales@holding.cash_account.sum(proceeds)')).toEqual([]);
    });

    it('admits the one-link path as before', () => {
        expect(errorsOf('payout_accounts@cash_account.count()')).toEqual([]);
    });

    it('refuses a path whose last link references another entity than the owner', () => {
        expect(errorsOf('withdrawal_requests@account.sum(amount)')).toEqual([
            expect.stringMatching(/points to 'payout_accounts', not 'cash_accounts'/),
        ]);
        const entities = catalog({ payout_accounts: [field('holding', 'reference', { references: 'holdings' })] });
        expect(errorsOf('withdrawal_requests@account.holding.sum(amount)', entities)).toEqual([
            expect.stringMatching(/ends at 'holdings'.*not at 'cash_accounts'/),
        ]);
    });

    it('refuses a link that is not a reference', () => {
        expect(errorsOf('withdrawal_requests@amount.cash_account.sum(amount)')).toEqual([
            expect.stringMatching(/'amount' must be a scalar 'reference' field on 'withdrawal_requests'/),
        ]);
        expect(errorsOf('withdrawal_requests@account.label.sum(amount)')).toEqual([
            expect.stringMatching(/'label' must be a scalar 'reference' field on 'payout_accounts'/),
        ]);
    });

    it('refuses a link that is a list of references', () => {
        const entities = catalog({ withdrawal_requests: [field('accounts', 'reference[]', { references: 'payout_accounts' })] });
        expect(errorsOf('withdrawal_requests@accounts.cash_account.sum(amount)', entities)).toEqual([
            expect.stringMatching(/'accounts' must be a scalar 'reference' field on 'withdrawal_requests'/),
        ]);
        const inner = catalog({ payout_accounts: [field('cashes', 'reference[]', { references: 'cash_accounts' })] });
        expect(errorsOf('withdrawal_requests@account.cashes.sum(amount)', inner)).toEqual([
            expect.stringMatching(/'cashes' must be a scalar 'reference' field on 'payout_accounts'/),
        ]);
    });

    it('refuses a link that is computed when a record is read', () => {
        const entities = catalog({ payout_accounts: [field('derived', 'reference', { references: 'cash_accounts', compute: { expression: 'cash_account', strategy: 'read' } })] });
        expect(errorsOf('withdrawal_requests@account.derived.sum(amount)', entities)).toEqual([
            expect.stringMatching(/'derived' is a read-strategy computed field of 'payout_accounts'/),
        ]);
        const first = catalog({ withdrawal_requests: [field('via_read', 'reference', { references: 'payout_accounts', compute: { expression: 'account', strategy: 'read' } })] });
        expect(errorsOf('withdrawal_requests@via_read.cash_account.sum(amount)', first)).toEqual([
            expect.stringMatching(/'via_read' is a read-strategy computed field of 'withdrawal_requests'/),
        ]);
    });

    it('refuses a link that is personal, sealed outside the row', () => {
        const entities = catalog({ payout_accounts: [field('sealed', 'reference', { references: 'cash_accounts', personal: true })] });
        expect(errorsOf('withdrawal_requests@account.sealed.sum(amount)', entities)).toEqual([
            expect.stringMatching(/'sealed' is a personal field of 'payout_accounts'/),
        ]);
    });

    it('refuses a path through an entity the contract does not declare', () => {
        const entities = catalog({ withdrawal_requests: [field('ghost', 'reference', { references: 'nowhere' })] });
        expect(errorsOf('withdrawal_requests@ghost.cash_account.sum(amount)', entities)).toEqual([
            expect.stringMatching(/references an entity the contract does not declare/),
        ]);
    });

    it('refuses a field the aggregated rows do not hold, read by the value or the filter', () => {
        expect(errorsOf('withdrawal_requests@account.cash_account.sum(nope)')).toEqual([
            expect.stringMatching(/target entity 'withdrawal_requests' has no field 'nope'/),
        ]);
    });

    it('keeps a reverse aggregation out of a check and a composed expression, chain or not', () => {
        const entities = catalog();
        expect(errorsOf('withdrawal_requests@account.cash_account.sum(amount) + 1', entities)).not.toEqual([]);
    });
});

describe('the push lowering of a chain', () => {
    it('lowers a two-link path to its links, the first read from the aggregated entity', () => {
        const entities = catalog();
        const owner = entities[0] as ValidatableEntity;
        const decision = decideAggregationPush(parseExpression('withdrawal_requests@account.cash_account.sum(amount)') as never, owner, entities);
        expect(decision).toMatchObject({
            kind: 'push',
            rows: {
                kind: 'reverse',
                links: [
                    { source: 'withdrawal_requests', field: 'account', pointsAt: 'payout_accounts' },
                    { source: 'payout_accounts', field: 'cash_account', pointsAt: 'cash_accounts' },
                ],
            },
        });
    });
});

describe('a misplaced reverse aggregation over a chain names where to declare it', () => {
    it('in a check, the entity its path ends at, not a field spelled as one', () => {
        const entities = catalog();
        const withCheck = entities.map((e) => (e.name === 'cash_accounts'
            ? { ...e, checks: [{ name: 'c', on: [{ kind: 'verb', verb: 'create' }], expression: 'withdrawal_requests@account.cash_account.sum(amount) > 1', message: 'm' }] }
            : e));
        const errors = validateContractExpressions({ entities: withCheck } as never, withCheck as ValidatableEntity[], {}).errors;
        expect(errors.join()).toMatch(/the entity the path 'withdrawal_requests@account.cash_account' ends at/);
        expect(errors.join()).not.toMatch(/'withdrawal_requests\.account\.cash_account'/);
    });
});
