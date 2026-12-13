// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Expression validator tests (ADR-0056).
 * Validates field reference checking, navigation, aggregation targets, and self-reference detection.
 */
import {
    validateExpression,
    validateAllComputedFields,
} from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const ordersEntity: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'quantity', type: 'number' },
        { name: 'unit_price', type: 'number' },
        { name: 'total', type: 'number', compute: { expression: 'quantity * unit_price', strategy: 'write' } },
        { name: 'status', type: 'enum' },
        { name: 'customer', type: 'reference', references: 'customers' },
        { name: 'line_items', type: 'reference[]', references: 'line_items' },
    ],
};

const customersEntity: ValidatableEntity = {
    name: 'customers',
    fields: [
        { name: 'full_name', type: 'string' },
        { name: 'credit_tier', type: 'enum' },
    ],
};

const lineItemsEntity: ValidatableEntity = {
    name: 'line_items',
    fields: [
        { name: 'amount', type: 'number' },
        { name: 'status', type: 'enum' },
    ],
};

const allEntities = [ordersEntity, customersEntity, lineItemsEntity];

describe('Expression Validator', () => {
    // ================================================================
    // Valid expressions
    // ================================================================
    describe('valid expressions', () => {
        it('should accept simple arithmetic with local fields', () => {
            const result = validateExpression('quantity * unit_price', 'orders', 'total', allEntities, {});
            expect(result.valid).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        it('should accept navigation to referenced entity field', () => {
            const result = validateExpression('customer.full_name', 'orders', 'customer_name', allEntities, {});
            expect(result.valid).toBe(true);
        });

        it('should accept aggregation on reference[] field', () => {
            const result = validateExpression('line_items.sum(amount)', 'orders', 'line_total', allEntities, {});
            expect(result.valid).toBe(true);
        });

        it('should accept literal-only expression', () => {
            const result = validateExpression('42', 'orders', 'constant', allEntities, {});
            expect(result.valid).toBe(true);
        });
    });

    // ================================================================
    // Reverse aggregation (`apps@client.count()`)
    // ================================================================
    describe('reverse aggregation', () => {
        const clients: ValidatableEntity = {
            name: 'clients',
            fields: [{ name: 'app_count', type: 'number', compute: { expression: 'apps@client.count()', strategy: 'write' } }],
        };
        const apps: ValidatableEntity = {
            name: 'apps',
            fields: [
                { name: 'client', type: 'reference', references: 'clients' },
                { name: 'owner', type: 'reference', references: 'users' },
            ],
        };
        const ents = [clients, apps];

        it('accepts a reverse aggregation whose back-ref points to the owner', () => {
            const result = validateExpression('apps@client.count()', 'clients', 'app_count', ents, {});
            expect(result.valid).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        it('rejects when the back-ref points to a different entity', () => {
            const result = validateExpression('apps@owner.count()', 'clients', 'app_count', ents, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('points to \'users\'');
        });

        it('rejects when the back-ref field is not a reference', () => {
            const result = validateExpression('apps@client.count()', 'clients', 'app_count', [
                clients,
                { name: 'apps', fields: [{ name: 'client', type: 'string' }] },
            ], {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('must be a scalar \'reference\' field');
        });

        it('rejects a reference[] back-ref (SQL scopes by a scalar id, not an array)', () => {
            const result = validateExpression('apps@clients.count()', 'clients', 'app_count', [
                clients,
                { name: 'apps', fields: [{ name: 'clients', type: 'reference[]', references: 'clients' }] },
            ], {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('must be a scalar \'reference\' field');
        });

        it('rejects when the target entity does not exist', () => {
            const result = validateExpression('widgets@client.count()', 'clients', 'app_count', ents, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('not found');
        });
    });

    // ================================================================
    // Invalid field references
    // ================================================================
    describe('invalid field references', () => {
        it('should reject unknown local field reference', () => {
            const result = validateExpression('missing_field * 2', 'orders', 'computed', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('missing_field');
        });

        it('should reject self-reference', () => {
            const result = validateExpression('total + 1', 'orders', 'total', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('self-reference');
        });
    });

    // ================================================================
    // Invalid navigation
    // ================================================================
    describe('invalid navigation', () => {
        it('should reject navigation to non-reference field', () => {
            const result = validateExpression('status.value', 'orders', 'computed', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('only a reference field starts a chain');
        });

        it('should reject navigation to field that does not exist on target entity', () => {
            const result = validateExpression('customer.missing_field', 'orders', 'computed', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('missing_field');
        });
    });

    // ================================================================
    // Navigation disambiguation (Finding #7)
    // ================================================================
    describe('navigation disambiguation', () => {

        it('refuses navigation by the target entity\'s name: the evaluator loads a record per reference FIELD, so it reads null', () => {
            const result = validateExpression('customers.full_name', 'orders', 'computed', allEntities, {});
            expect(result.errors.join()).toContain('navigation target \'customers\' is not reachable via a reference field');
        });

        it('should navigate by the reference field\'s name, with another field named as the entity', () => {
            // Entity with field 'account' (ref → accounts) AND field 'accounts' (non-ref).
            // Navigation 'account.balance' should resolve via field name, not entity name.
            const entities: ValidatableEntity[] = [
                {
                    name: 'invoices',
                    fields: [
                        { name: 'account', type: 'reference', references: 'accounts' },
                        { name: 'accounts', type: 'string' }, // name collision
                        { name: 'total', type: 'number', compute: { expression: 'account.balance', strategy: 'write' } },
                    ],
                },
                {
                    name: 'accounts',
                    fields: [
                        { name: 'balance', type: 'number' },
                    ],
                },
            ];
            const result = validateExpression('account.balance', 'invoices', 'total', entities, {});
            expect(result.valid).toBe(true);
        });
    });

    // ================================================================
    // Invalid aggregation
    // ================================================================
    describe('invalid aggregation', () => {
        it('should reject aggregation on non-reference[] field', () => {
            const result = validateExpression('invoices.sum(amount)', 'orders', 'computed', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('is not a reference[] field');
        });
    });

    // ================================================================
    // Parse errors
    // ================================================================
    describe('parse errors', () => {
        it('should report parse errors gracefully', () => {
            const result = validateExpression('+ +', 'orders', 'computed', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('parse error');
        });
    });

    // ================================================================
    // Entity not found
    // ================================================================
    describe('entity not found', () => {
        it('should report error when entity does not exist', () => {
            const result = validateExpression('a + b', 'nonexistent', 'computed', allEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors[0]).toContain('nonexistent');
        });
    });

    // ================================================================
    // validateAllComputedFields
    // ================================================================
    describe('validateAllComputedFields', () => {
        it('should validate all computed fields across entities', () => {
            const result = validateAllComputedFields(allEntities, {});
            expect(result.valid).toBe(true);
        });

        it('should report errors for invalid computed fields', () => {
            const badEntities: ValidatableEntity[] = [
                {
                    name: 'orders',
                    fields: [
                        { name: 'quantity', type: 'number' },
                        { name: 'bad_total', type: 'number', compute: { expression: 'missing * quantity', strategy: 'write' } },
                    ],
                },
            ];
            const result = validateAllComputedFields(badEntities, {});
            expect(result.valid).toBe(false);
            expect(result.errors).toHaveLength(1);
            expect(result.errors[0]).toContain('missing');
        });

        it('should skip non-computed fields', () => {
            const simpleEntities: ValidatableEntity[] = [
                {
                    name: 'items',
                    fields: [
                        { name: 'name', type: 'string' },
                        { name: 'price', type: 'number' },
                    ],
                },
            ];
            const result = validateAllComputedFields(simpleEntities, {});
            expect(result.valid).toBe(true);
            expect(result.errors).toHaveLength(0);
        });
    });
});

describe('a path through a second reference', () => {
    const entities: ValidatableEntity[] = [
        { name: 'requests', fields: [{ name: 'account', type: 'reference', references: 'accounts' }] },
        { name: 'accounts', fields: [
            { name: 'policy', type: 'reference', references: 'policies' },
            { name: 'address', type: 'address' },
            { name: 'days', type: 'number', compute: { expression: 'policy.days', strategy: 'read' } },
        ] },
        { name: 'policies', fields: [{ name: 'days', type: 'number' }] },
    ];

    it('is refused: the evaluator loads one reference, so it would read null and never fire', () => {
        const result = validateExpression('account.policy.days > 1', 'requests', 'held', entities, {});
        expect(result.valid).toBe(false);
        expect(result.errors.join()).toContain('account.policy.days\' navigates through a second reference');
    });

    it('CONTROL: one reference passes, and a computed field on its target reads the next', () => {
        expect(validateExpression('account.days > 1', 'requests', 'held', entities, {}).valid).toBe(true);
        expect(validateExpression('policy.days > 1', 'accounts', 'held', entities, {}).valid).toBe(true);
    });

    it('CONTROL: a member of a value on the target is not a reference', () => {
        expect(validateExpression('account.address.city == null', 'requests', 'held', entities, {}).errors).toEqual([]);
    });
});

