// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { Guard } from '../src/guard';

describe('Guard', () => {
    it('validates null and undefined values', () => {
        expect(Guard.againstNullOrUndefined(null, 'field')).toBe('field is required');
        expect(Guard.againstNullOrUndefined(undefined, 'field')).toBe('field is required');
        expect(Guard.againstNullOrUndefined('value', 'field')).toBeNull();
    });

    it('validates empty strings', () => {
        expect(Guard.againstEmpty('', 'name')).toBe('name cannot be empty');
        expect(Guard.againstEmpty('   ', 'name')).toBe('name cannot be empty');
        expect(Guard.againstEmpty('nico', 'name')).toBeNull();
    });

    it('validates numeric ranges', () => {
        expect(Guard.inRange(10, 1, 5, 'score')).toBe('score must be between 1 and 5');
        expect(Guard.inRange(3, 1, 5, 'score')).toBeNull();
    });

    it('validates min and max length', () => {
        expect(Guard.minLength('ab', 3, 'code')).toBe('code must be at least 3 characters');
        expect(Guard.maxLength('abcdef', 5, 'code')).toBe('code must be at most 5 characters');
        expect(Guard.minLength('abc', 3, 'code')).toBeNull();
        expect(Guard.maxLength('abc', 5, 'code')).toBeNull();
    });

    it('validates regex matches and custom messages', () => {
        expect(Guard.matches('abc', /^\d+$/, 'value')).toBe('value has invalid format');
        expect(Guard.matches('abc', /^\d+$/, 'value', 'must be numeric')).toBe('must be numeric');
        expect(Guard.matches('123', /^\d+$/, 'value')).toBeNull();
    });

    it('validates allowed values and combines errors', () => {
        expect(Guard.oneOf('guest', ['admin', 'user'] as const, 'role')).toBe('role must be one of: admin, user');
        expect(Guard.oneOf('admin', ['admin', 'user'] as const, 'role')).toBeNull();

        const errors = Guard.combine(
            Guard.againstEmpty('', 'name'),
            null,
            Guard.inRange(100, 1, 5, 'score'),
        );

        expect(errors).toEqual(['name cannot be empty', 'score must be between 1 and 5']);
    });
});
