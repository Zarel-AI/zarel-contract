// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0085 / FR-001 / FR-002 / FR-003: entity-name validator tests.
 *
 * Verifies the schema-level rules in entity-schemas.ts:
 *   - reserved namespace names are rejected (FR-001)
 *   - names shorter than 2 characters are rejected (FR-002)
 *   - error messages name the rule violated AND the offending value (FR-003)
 */

import { z } from 'zod';
import { EntitySchema, ENTITY_NAMES_A_TOOL_NAME_CLAIMS } from '../src/parser/entity-schemas';

function tryParseName(name: string): z.ZodSafeParseResult<z.output<typeof EntitySchema>> {
    return EntitySchema.safeParse({
        name,
        fields: [],
    });
}

describe('Entity name validator (ADR-0085 / FR-001 / FR-002 / FR-003)', () => {
    const RESERVED = [
        'entity', 'entities',
        'conversation',
        'state_machine',
        'external',
        'workflow',
        'query', 'system',
        'action', 'actions',
        'skill', 'skills',
    ];

    it.each(RESERVED)('rejects reserved name: %s', name => {
        const r = tryParseName(name);
        expect(r.success).toBe(false);
        if (!r.success) {
            const issue = r.error.issues.find(i => i.path[i.path.length - 1] === 'name');
            const msg = issue?.message ?? '';
            expect(msg).toContain('reserved-namespace');   // rule name
            expect(msg).toContain(name);                    // offending value
        }
    });

    it('rejects names shorter than 2 characters with the min-length rule', () => {
        const r = tryParseName('a');
        expect(r.success).toBe(false);
        if (!r.success) {
            const issue = r.error.issues.find(i => i.path[i.path.length - 1] === 'name');
            const msg = issue?.message ?? '';
            expect(msg).toContain('min-length');
            expect(msg).toContain('"a"');
        }
    });

    it.each(['orders', 'menu_items', 'order_items', 'users', 'tags'])(
        'accepts valid name: %s',
        name => {
            const r = tryParseName(name);
            expect(r.success).toBe(true);
        },
    );

    /**
     * The SECOND namespace an entity name can collide with, and the one the reserved
     * intent list could not see.
     *
     * `mcp-server` composes record tools as `<verb>_<entity>` into the same flat namespace as
     * tools with fixed names, and two fixed names decompose into a record verb plus a name this
     * validator otherwise ACCEPTS. `McpServer.registerTool` throws on a duplicate, so the tenant
     * lost its entire MCP session — not the colliding tool.
     */
    describe('an entity name a fixed MCP tool name already claims', () => {
        const shadowed = Object.keys(ENTITY_NAMES_A_TOOL_NAME_CLAIMS);

        it('the population is not empty, so the clause below cannot pass vacuously', () => {
            expect(shadowed.length).toBeGreaterThan(0);
        });

        it.each(shadowed)('rejects %s, naming the tool that claims it', name => {
            const r = tryParseName(name);
            expect(r.success).toBe(false);
            if (!r.success) {
                const issue = r.error.issues.find(i => i.path[i.path.length - 1] === 'name');
                const msg = issue?.message ?? '';
                expect(msg).toContain('tool-namespace');
                expect(msg).toContain(name);
                // PINNED TO THIS NAME'S OWN REASON, not to an alternation over both. The
                // alternation that stood here passed even when the two reasons were swapped —
                // so it could not detect the author being sent to the WRONG tool, which is the
                // only failure the clause exists to catch. `ENTITY_NAMES_A_TOOL_NAME_CLAIMS` is
                // in scope; the message must carry this key's own sentence.
                expect(msg).toContain(ENTITY_NAMES_A_TOOL_NAME_CLAIMS[name]);
            }
        });

        it('a name that merely CONTAINS a claimed one is still accepted', () => {
            // The rule is equality on the composed name, not a substring hunt: `flow_instances`
            // composes `get_flow_instances`, which no tool claims.
            expect(tryParseName('flow_instances').success).toBe(true);
        });
    });
});
