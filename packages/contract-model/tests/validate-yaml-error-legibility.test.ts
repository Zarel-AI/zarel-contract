// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// Publish-error legibility — `validateYAMLContent` must name what is wrong.
//
// Found by driving a real contract publish over HTTP (T054): every schema-invalid
// contract came back as `YAML parsing error: Unknown error`, naming nothing an author
// could act on. The cause is a Zod v4 breaking change — `ZodError` NO LONGER EXTENDS
// `Error` (verified against zod 4.4.3: the thrown value's prototype chain is
// `ZodError -> Object`) — so an `err instanceof Error ? err.message : 'Unknown error'`
// guard silently discards a fully-detailed report and substitutes a constant.
//
// These tests pin the OUTPUT an author sees, not the mechanism, so they keep their
// meaning if zod's class hierarchy shifts again.

import { validateYAMLContent } from '../src/serializer-extractors';

/**
 * Schema-invalid two ways, each a WRONG SHAPE: `roles` an object not a list, `entities`
 * an object not a list.
 *
 * `roles` used to be absent here instead, which was a fault only because it was the one
 * required section. T129 made it optional like its twenty neighbours, so an absent
 * `roles` is now valid and this fixture had to state a real fault to keep testing what
 * it claims — legibility over MORE THAN ONE issue. The alternative, dropping the second
 * clause, would have quietly narrowed the test to what still failed.
 */
const INVALID_YAML = [
    'tenant_name: probe',
    'tenant_label: Probe',
    'spec_version: "1.0"',
    'roles:',
    '  admin:',
    '    label: Admin',
    'entities:',
    '  users:',
    '    label: Users',
    '',
].join('\n');

describe('validateYAMLContent — error legibility', () => {
    it('never reports the bare "Unknown error" placeholder', () => {
        const result = validateYAMLContent(INVALID_YAML);

        expect(result.valid).toBe(false);
        expect(result.errors.join('\n')).not.toContain('Unknown error');
    });

    it('names the offending paths so an author can find them', () => {
        const result = validateYAMLContent(INVALID_YAML);
        const joined = result.errors.join('\n');

        // The two structural faults above, each addressable by path.
        expect(joined).toContain('roles');
        expect(joined).toContain('entities');
        // And it carries zod's own explanation, not just the path.
        expect(joined.toLowerCase()).toContain('expected');
    });

    it('reports one entry per issue rather than one opaque blob', () => {
        const result = validateYAMLContent(INVALID_YAML);

        expect(result.errors.length).toBeGreaterThan(1);
        for (const e of result.errors) {
            expect(e.trim()).not.toBe('');
        }
    });

    it('still passes a well-formed contract', () => {
        const valid = [
            'spec_version: "1.0"',
            'roles:',
            '  - name: staff',
            'entities:',
            '  - name: users',
            '    fields:',
            '      - name: name',
            '        type: string',
            '',
        ].join('\n');

        expect(validateYAMLContent(valid)).toEqual({ valid: true, errors: [] });
    });

    it('reports a genuine YAML syntax error legibly too', () => {
        // Not a schema fault — malformed YAML, which throws a real Error.
        const result = validateYAMLContent('tenant_name: [unclosed\n');

        expect(result.valid).toBe(false);
        expect(result.errors.join('\n')).not.toContain('Unknown error');
        expect(result.errors.join('\n').length).toBeGreaterThan(20);
    });
});
