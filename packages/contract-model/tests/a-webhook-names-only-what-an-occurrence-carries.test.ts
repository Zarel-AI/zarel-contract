// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An occurrence holds the record as stored, so a webhook naming a read-strategy computed field
 * published a key every delivery left out.
 */

import { validateWebhookPayloads } from '../src/parser/contract-validator-webhook-payload';

const contract = (include: string[], type = 'webhook'): Parameters<typeof validateWebhookPayloads>[0] => ({
    entities: [{
        name: 'orders',
        fields: [
            { name: 'status' },
            { name: 'stored', compute: { strategy: 'write' } },
            { name: 'total', compute: { strategy: 'read' } },
        ],
    }],
    events: { rules: [{ name: 'order_created', entity: 'orders', do: [{ type, payload: { include } }] }] },
});

describe('a webhook names only what an occurrence carries', () => {
    it('refuses a read-strategy computed field, naming the rule and the field', () => {
        expect(() => validateWebhookPayloads(contract(['id', 'total']))).toThrow(expect.objectContaining({
            errors: [expect.stringContaining('Event rule \'order_created\': webhook payload includes \'total\'')],
        }));
    });

    it('CONTROL: a stored field, a stored computed field and `id` publish', () => {
        expect(() => validateWebhookPayloads(contract(['id', 'status', 'stored']))).not.toThrow();
    });

    it('CONTROL: a flow effect is not a webhook payload', () => {
        expect(() => validateWebhookPayloads(contract(['total'], 'flow'))).not.toThrow();
    });
});
