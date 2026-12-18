// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A reverse aggregation over a chain of references, proven on the REAL publish path: the investment account's contract shape publishes with its
 * three sums reaching the cash account through a chain of stored references, and without the copy of
 * `cash_account` on each withdrawal, sale and stop order, or the check that held a copy to its parent.
 *
 * `validateContractYaml` is what the importer's validation shares, so a refusal here is the publish's.
 * Each refused shape of the rule is the same fixture with one declaration changed, so the control
 * above them is what makes each refusal the change's and not the fixture's.
 */
import { validateContractYaml } from './index.js';

const READ = '[ { read: { fields: { kind: all } } }, { list: { fields: { kind: all } } } ]';

const INVESTMENT_ACCOUNT = `spec_version: '1.0'
metadata:
  name: investment_account
roles:
  - name: staff
authorization:
  - role: staff
    grants:
${['cash_accounts', 'payout_accounts', 'holdings', 'withdrawal_requests', 'sales', 'stop_orders']
        .map((entity) => `      - on: records/${entity}\n        actions: ${READ}`).join('\n')}
entities:
  - name: cash_accounts
    fields:
      - name: label
        type: string
      - name: withdrawn
        type: number
        compute:
          expression: "withdrawal_requests@account.cash_account.sum(amount, status != 'rejected')"
          strategy: read
          cache: false
      - name: sale_proceeds
        type: number
        compute:
          expression: sales@holding.cash_account.sum(proceeds)
          strategy: read
          cache: false
      - name: stop_proceeds
        type: number
        compute:
          expression: "stop_orders@holding.cash_account.sum(proceeds, status == 'triggered')"
          strategy: read
          cache: false
  - name: payout_accounts
    fields:
      - name: cash_account
        type: reference
        references: cash_accounts
  - name: holdings
    fields:
      - name: cash_account
        type: reference
        references: cash_accounts
  - name: withdrawal_requests
    fields:
      - name: account
        type: reference
        references: payout_accounts
      - name: amount
        type: number
      - name: status
        type: string
  - name: sales
    fields:
      - name: holding
        type: reference
        references: holdings
      - name: proceeds
        type: number
  - name: stop_orders
    fields:
      - name: holding
        type: reference
        references: holdings
      - name: proceeds
        type: number
      - name: status
        type: string
`;

/** The fixture with `before` replaced by `after`; a replacement that did not apply would test the control again. */
function changed(before: string, after: string): string {
    const mutated = INVESTMENT_ACCOUNT.replace(before, after);
    expect(mutated).not.toEqual(INVESTMENT_ACCOUNT);
    return mutated;
}

const errorsOf = (yaml: string): string[] => validateContractYaml(yaml).errors;

describe('the investment account\'s three sums publish over a chain of stored references', () => {
    it('publishes clean, with no copy of the cash account on a withdrawal, a sale or a stop order', () => {
        expect(errorsOf(INVESTMENT_ACCOUNT)).toEqual([]);
        for (const entity of ['withdrawal_requests', 'sales', 'stop_orders']) {
            const block = INVESTMENT_ACCOUNT.slice(INVESTMENT_ACCOUNT.indexOf(`  - name: ${entity}\n`));
            expect(block.split('\n  - name: ')[0]).not.toContain('cash_account');
        }
    });

    it('a path longer than three links is refused, naming the limit', () => {
        expect(errorsOf(changed('sales@holding.cash_account.sum(proceeds)', 'sales@holding.cash_account.a.b.sum(proceeds)')))
            .toEqual([expect.stringMatching(/at most 3 reference links/)]);
    });

    it('a link that is not stored (read-computed) is refused', () => {
        const yaml = changed(
            '  - name: holdings\n    fields:\n',
            '  - name: holdings\n    fields:\n      - name: derived_cash\n        type: reference\n        references: cash_accounts\n        compute:\n          expression: cash_account\n          strategy: read\n          cache: false\n',
        ).replace('sales@holding.cash_account.sum(proceeds)', 'sales@holding.derived_cash.sum(proceeds)');
        expect(errorsOf(yaml)).toEqual([expect.stringMatching(/'derived_cash' is a read-strategy computed field of 'holdings'/)]);
    });

    it('a link that is a list of references is refused', () => {
        const yaml = changed(
            '  - name: holdings\n    fields:\n',
            '  - name: holdings\n    fields:\n      - name: cash_accounts\n        type: reference[]\n        references: cash_accounts\n',
        ).replace('sales@holding.cash_account.sum(proceeds)', 'sales@holding.cash_accounts.sum(proceeds)');
        expect(errorsOf(yaml)).toEqual([expect.stringMatching(/'cash_accounts' must be a scalar 'reference' field on 'holdings'/)]);
    });

    it('a path whose last link does not reference the entity that holds the aggregation is refused', () => {
        expect(errorsOf(changed('sales@holding.cash_account.sum(proceeds)', 'sales@holding.sum(proceeds)')))
            .toEqual([expect.stringMatching(/points to 'holdings', not 'cash_accounts'/)]);
    });

    it('a chain in a check is refused as a one-link reverse aggregation is', () => {
        const yaml = changed(
            '      - name: label\n        type: string\n',
            '      - name: label\n        type: string\n    checks:\n      - name: no_sales\n        kind: deny\n        on: [create]\n        expression: sales@holding.cash_account.count() > 0\n        message: no\n',
        );
        expect(errorsOf(yaml)).not.toEqual([]);
    });
});
