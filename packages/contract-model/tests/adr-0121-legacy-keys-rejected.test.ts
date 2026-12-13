// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0121 QI gate — legacy authoring vocabulary is rejected by the contract
 * parser. The schemas are `.strict()` Zod objects, so a deprecated key produces
 * a clean parse error BEFORE any DB write. There is no compatibility shim, no
 * warning path, no silent rename. The four renamed surfaces are:
 *   - field `validation_rules` → `constraints`
 *   - field `is_unique`        → `constraints.unique`
 *   - entity `validations`     → `checks`
 *   - binding `{ mode, source|rule }` → `{ bind }` / `{ assert }` / `{ immutable_after_set }`
 *
 * Modeled on `tests/legacy-rename-keys-rejected.test.ts`.
 */

import { ContractParser } from '@zarel-ai/contract-model/authoring';

function build(entityYaml: string[]): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: legacy_test',
        'roles:',
        '  - name: admin',
        'entities:',
        ...entityYaml,
    ].join('\n');
}

describe('ADR-0121 legacy authoring keys rejected', () => {
    it('rejects the legacy field key `validation_rules`', () => {
        const yaml = build([
            '  - name: orders',
            '    fields:',
            '      - name: id',
            '        type: string',
            '        validation_rules:',
            '          pattern: "^x$"',
        ]);
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects the legacy field flag `is_unique`', () => {
        const yaml = build([
            '  - name: orders',
            '    fields:',
            '      - name: id',
            '        type: string',
            '        is_unique: true',
        ]);
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects the legacy entity key `validations`', () => {
        const yaml = build([
            '  - name: orders',
            '    fields:',
            '      - name: client',
            '        type: reference',
            '        references: clients',
            '    validations:',
            '      - name: r',
            '        on: [{ kind: verb, verb: create }]',
            '        expression: "1 == 1"',
            '        message: m',
        ]);
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects the legacy binding shape `{ mode, source }`', () => {
        const yaml = build([
            '  - name: orders',
            '    fields:',
            '      - name: recipient',
            '        type: string',
            '        binding:',
            '          mode: bind',
            '          source: actor.user_name',
        ]);
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('still accepts the canonical renamed vocabulary (`constraints` / `checks` / `{ kind: bind }`)', () => {
        const yaml = build([
            '  - name: orders',
            '    fields:',
            '      - name: id',
            '        type: string',
            '        constraints:',
            '          unique: true',
            '          pattern: "^x$"',
            '      - name: recipient',
            '        type: string',
            '        binding:',
            '          kind: bind',
            '          from: actor.user_name',
            '    checks:',
            '      - name: r',
            '        on: [{ kind: verb, verb: create }]',
            '        expression: "1 == 1"',
            '        message: m',
        ]);
        expect(() => ContractParser.parse(yaml)).not.toThrow();
    });
});
