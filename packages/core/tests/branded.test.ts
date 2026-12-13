// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    createEntityName,
    createIntentId,
    createEntityId,
    createSessionId,
    createTenantId,
    createUserId,
} from '../src/branded';

describe('branded type factories', () => {
    it('returns the provided raw value for valid IDs', () => {
        expect(createTenantId('support')).toBe('support');
        expect(createUserId('user_123')).toBe('user_123');
        expect(createEntityId('entity_tickets')).toBe('entity_tickets');
        expect(createIntentId('intent_1')).toBe('intent_1');
        expect(createSessionId('session_1')).toBe('session_1');
        expect(createEntityName('tickets')).toBe('tickets');
    });

    it('throws for empty or whitespace-only values', () => {
        expect(() => createTenantId('')).toThrow(expect.objectContaining({ errors: ['TenantId cannot be empty'] }));
        expect(() => createUserId('   ')).toThrow(expect.objectContaining({ errors: ['UserId cannot be empty'] }));
        expect(() => createEntityId('')).toThrow(expect.objectContaining({ errors: ['EntityId cannot be empty'] }));
        expect(() => createIntentId('')).toThrow(expect.objectContaining({ errors: ['IntentId cannot be empty'] }));
        expect(() => createSessionId('')).toThrow(expect.objectContaining({ errors: ['SessionId cannot be empty'] }));
        expect(() => createEntityName('')).toThrow(expect.objectContaining({ errors: ['EntityName cannot be empty'] }));
    });
});
