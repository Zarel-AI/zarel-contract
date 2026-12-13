// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-1 — the contract language holds no surface nothing reads. Each key below was declarable and
 * accepted, and no runtime path used it (or only a copy of it); the parser now refuses it as an unknown
 * key or an unknown field type, with no compatibility shim.
 */

import { ContractParser } from '@zarel-ai/contract-model/authoring';

const BASE = [
    'spec_version: "1.0"',
    'metadata:',
    '  name: retired_surface',
    'roles:',
    '  - name: admin',
    'entities:',
    '  - name: orders',
    '    fields:',
    '      - name: title',
    '        type: string',
];

function parse(extra: string[], entityTail: string[] = []): unknown {
    return ContractParser.parse([...BASE, ...entityTail, ...extra].join('\n'));
}

describe('the retired contract surface is refused', () => {
    it('control: the base contract without any retired key parses', () => {
        expect(() => parse([])).not.toThrow();
    });

    it('refuses a root `skills:` section', () => {
        expect(() => parse([
            'skills:',
            '  - name: greet',
            '    version: 1.0.0',
            '    intent_triggers: [say hello]',
            '    required_entities: [orders]',
        ])).toThrow();
    });

    it('refuses a root `approvals:` section', () => {
        expect(() => parse([
            'approvals:',
            '  notify_requester: false',
        ])).toThrow();
    });

    it('refuses the `ref` field-type alias', () => {
        expect(() => parse([], [
            '      - name: client',
            '        type: ref',
            '        references: orders',
        ])).toThrow();
    });

    it('refuses the `ref[]` field-type alias', () => {
        expect(() => parse([], [
            '      - name: clients',
            '        type: ref[]',
            '        references: orders',
        ])).toThrow();
    });

    // `entity_action` is added by T7, with the step form that replaces it: a capability of that kind is
    // refused today for the unrelated reason that no flow step names it, so a test now would be green for
    // the wrong reason.
});
