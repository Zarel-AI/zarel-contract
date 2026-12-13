// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `identity:` at publish (ADR-0148 D6, spec FR-011): the recovery method kinds a tenant offers,
 * through the same `ContractParser.parse` the publish path runs, and back out through the serializer.
 */

import { parse as parseYaml } from 'yaml';
import { ContractParser } from '../src/parser/index';
import { EntitySerializer } from '../src/serializer';

const BASE = 'entities:\n  - name: orders\n    fields:\n      - name: note\n        type: string\n';

function parse(yaml: string): { ok: true; value: ReturnType<typeof ContractParser.parse> } | { ok: false; message: string } {
    try {
        return { ok: true, value: ContractParser.parse(BASE + yaml) };
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
}

describe('identity: what publishes', () => {
    it('offers email recovery', () => {
        const result = parse('identity:\n  recovery:\n    methods: [email]\n');
        if (!result.ok) throw new Error(result.message);
        expect(result.value.identity).toEqual({ recovery: { methods: ['email'] } });
    });

    it('offers nothing when the list is empty or the root is absent', () => {
        const empty = parse('identity:\n  recovery:\n    methods: []\n');
        if (!empty.ok) throw new Error(empty.message);
        expect(empty.value.identity).toEqual({ recovery: { methods: [] } });
        const absent = parse('');
        if (!absent.ok) throw new Error(absent.message);
        expect(absent.value.identity).toBeUndefined();
    });

    it('refuses a kind it does not know', () => {
        const result = parse('identity:\n  recovery:\n    methods: [carrier_pigeon]\n');
        expect(result.ok).toBe(false);
    });

    it('refuses a kind listed twice', () => {
        const result = parse('identity:\n  recovery:\n    methods: [email, email]\n');
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.message).toContain('listed twice');
    });

    it('refuses a key it does not declare — an address, a server, a transport', () => {
        for (const extra of ['    from: no-reply@example.com\n', '    smtp: mail.example.com\n', '    transport: email\n']) {
            expect(parse(`identity:\n  recovery:\n    methods: [email]\n${extra}`).ok).toBe(false);
        }
        expect(parse('identity:\n  federation: {}\n').ok).toBe(false);
    });
});

describe('identity: round trip', () => {
    it('is emitted as it was declared', () => {
        const yaml = EntitySerializer.toYAMLMultiple([], { name: 'acme' }, undefined, { identity: { recovery: { methods: ['email'] } } });
        expect((parseYaml(yaml) as Record<string, unknown>).identity).toEqual({ recovery: { methods: ['email'] } });
        expect(ContractParser.parse(yaml).identity).toEqual({ recovery: { methods: ['email'] } });
    });
});
