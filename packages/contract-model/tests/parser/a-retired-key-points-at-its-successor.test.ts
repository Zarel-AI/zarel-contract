// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A key retired AFTER production contracts declared it is refused naming its successor
 * (`retired-keys.ts`). The key registry holds the four retired guard keys, at the three places a
 * guard sits; no precondition operator has been retired, so that registry is EMPTY, and what keeps a
 * retired name from being silently dropped there is that every level of the contract — the root
 * included — refuses an unknown key.
 *
 * The mechanism is held here with injected entries, so it is ready, and proven, for the first real one.
 */

import { ContractParser } from '../../src/parser/contract-parser.js';
import { PreconditionRuleSchema } from '../../src/parser/actions-and-process-model-schemas.js';
import { McpToolPreconditionSchema } from '../../src/parser/mcp-server-schemas.js';
import {
    findRetiredKeys,
    findRetiredOnPaths,
    findRetiredOpsInPreconditions,
    findRetiredPreconditionOps,
    RETIRED_KEY_PATHS,
    RETIRED_PRECONDITION_OP_NAMES,
} from '../../src/parser/retired-keys.js';

const base = `
spec_version: '1.0'
metadata:
  name: retired_probe
roles:
  - name: agent
entities:
  - name: tickets
    fields:
      - name: status
        type: string
`.trimStart();

function parseError(yaml: string): string {
    try {
        ContractParser.parse(yaml);
        throw new Error('EXPECTED_PUBLISH_TO_FAIL');
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message === 'EXPECTED_PUBLISH_TO_FAIL') throw err;
        const detail = (err as { errors?: unknown }).errors;
        return `${message}\n${Array.isArray(detail) ? detail.join('\n') : ''}`;
    }
}

describe('what is retired: the four guard keys, the two retired blocks, the retired transition keys and a quota entry\'s `hard`, and nothing else', () => {
    it('names the guard keys at the three places a guard sits, and no retired operator', () => {
        const keys = ['effect', 'confirm_roles', 'timeout_seconds', 'remind_every_seconds', 'approval', 'confirmation'];
        const sites = ['entities.[].fields.[].transitions.[]', 'entities.[].checks.[]', 'mcp_servers.[].allowed_tools.[].checks.[]'];
        expect([...RETIRED_KEY_PATHS].sort()).toEqual([
            ...sites.flatMap((site) => keys.map((key) => `${site}.${key}`)),
            'entities.[].fields.[].transitions.[].allowed_roles',
            'entities.[].fields.[].transitions.[].actions',
            'entities.[].fields.[].transitions.[].from',
            'entities.[].fields.[].transitions.[].rules',
            'entities.[].fields.[].transitions.[].to',
            'authorization.[].grants.[].actions.[].update.edges',
            'authorization.[].grants.[].actions.[].approve.edges',
            'entities.[].checks.[].on.[].edge',
            'actions.[].effects.triggers',
            'actions.[].enforcement',
            'actions.[].phases',
            'mcp_servers.[].allowed_tools.[].phases',
            'process_model',
            'quotas.[].hard',
        ].sort());
        expect([...RETIRED_PRECONDITION_OP_NAMES].sort()).toEqual(['entity_state', 'entity_state_not', 'field_present']);
    });

    it.each([
        ['effect', 'effect: confirm', /effect.*declare `approved_by: actor` or `approved_by: others`/s],
        ['confirm_roles', 'confirm_roles: [a]', /confirm_roles.*`approved_by: actor`.*`approve` grant/s],
        ['timeout_seconds', 'timeout_seconds: 60', /timeout_seconds.*`approval_timeout_seconds`/s],
        ['remind_every_seconds', 'remind_every_seconds: 60', /remind_every_seconds.*`approval_reminder_seconds`/s],
    ])('a check carrying %s is refused with its successor named', (_key, line, expected) => {
        const found = findRetiredKeys({ entities: [{ name: 'e', checks: [{ name: 'c', [line.split(':')[0]!]: 1 }] }] });
        expect(found).toHaveLength(1);
        expect(found[0]).toMatch(expected);
    });

    it('an edge declaring allowed_roles is refused naming the `update` grant that opens it', () => {
        const found = findRetiredKeys({ entities: [{ name: 'e', fields: [{ name: 's', transitions: [{ name: 'a->b', allowed_roles: ['x'] }] }] }] });
        expect(found).toHaveLength(1);
        expect(found[0]).toContain('`entities[0].fields[0].transitions[0].allowed_roles`');
        expect(found[0]).toMatch(/`update` grant.*`transitions:`/);
    });

    it('the process model and a phase scope are refused naming what replaced them', () => {
        const model = findRetiredKeys({ process_model: { default_phase: 'intake', phases: [{ name: 'intake' }] } });
        expect(model).toHaveLength(1);
        expect(model[0]).toContain('`process_model`');
        const action = findRetiredKeys({ actions: [{ name: 'a', entity: 'e', type: 'update', phases: ['intake'] }] });
        expect(action).toHaveLength(1);
        expect(action[0]).toContain('`actions[0].phases`');
        const tool = findRetiredKeys({ mcp_servers: [{ namespace: 'n', allowed_tools: [{ tool_name: 't', phases: ['intake'] }] }] });
        expect(tool).toHaveLength(1);
        expect(tool[0]).toContain('`mcp_servers[0].allowed_tools[0].phases`');
    });

    it('CONTROL: an action and a tool declaring no phases are not refused', () => {
        expect(findRetiredKeys({ actions: [{ name: 'a', entity: 'e', type: 'update' }] })).toEqual([]);
        expect(findRetiredKeys({ mcp_servers: [{ namespace: 'n', allowed_tools: [{ tool_name: 't' }] }] })).toEqual([]);
    });

    it('a clean contract publishes — the control', () => {
        expect(() => ContractParser.parse(base)).not.toThrow();
    });

    it('an unknown ROOT key is refused, not silently dropped', () => {
        expect(parseError(`${base}runtime:\n  timezone: UTC\n`)).toMatch(/runtime/);
    });

    it('a removed precondition operator is refused by the closed enum', () => {
        expect(() => PreconditionRuleSchema.parse({ op: 'phase_is', phase: 'decision' })).toThrow();
        expect(() => PreconditionRuleSchema.parse({ op: 'entity_exists', entity: 'tickets', scope: 'owner' })).not.toThrow();
        // The state operators are deleted — a record's state is the transitions' and the checks'.
        for (const op of ['entity_state', 'entity_state_not', 'field_present']) {
            expect(() => PreconditionRuleSchema.parse({ op, entity: 'tickets', field: 'status', values: ['a'] })).toThrow();
        }
    });

    it('refuses an `entity_exists` precondition that names no entity, which the engine could never meet', () => {
        const refused = PreconditionRuleSchema.safeParse({ op: 'entity_exists' });
        expect(refused.success).toBe(false);
        expect(refused.error?.issues.map(i => i.path.join('.'))).toEqual(['entity']);
    });

    it('an external tool\'s precondition takes the same closed set: the engine refuses any other at every call', () => {
        expect(() => McpToolPreconditionSchema.parse({ op: 'phase_is' })).toThrow();
        // The same shape, not just the same operators: an entity that is no slug names no entity.
        expect(() => McpToolPreconditionSchema.parse({ op: 'entity_exists', entity: 'Orders!' })).toThrow();
        expect(() => McpToolPreconditionSchema.parse({ op: 'entity_exists', entity: 'orders', zz: 1 })).toThrow();
        expect(() => McpToolPreconditionSchema.parse({ op: 'entity_exists', entity: 'tickets' })).not.toThrow();
        for (const op of ['entity_state', 'entity_state_not', 'field_present']) {
            expect(() => McpToolPreconditionSchema.parse({ op, entity: 'tickets' })).toThrow();
        }
    });
});

describe('the mechanism, with injected entries', () => {
    it('names every authored location of a retired key, array indices resolved, with its guidance', () => {
        const errors = findRetiredKeys(
            { treatment: { profiles: [{ name: 'a' }, { name: 'b', constraints: {} }] } },
            [{ path: ['treatment', 'profiles', '[]', 'constraints'], guidance: 'Rename it `output`.' }],
        );
        expect(errors).toEqual(['`treatment.profiles[1].constraints` is no longer part of the contract schema.\nRename it `output`.']);
    });

    it('names a grant whose `on:` is a retired section, at its authored index', () => {
        const errors = findRetiredOnPaths(
            { authorization: [{ role: 'admin', grants: [{ on: 'records/x' }, { on: 'old_section/sub' }] }] },
            { old_section: 'Grant its successor.' },
        );
        expect(errors).toEqual([
            '`authorization[0].grants[1].on: old_section/sub` names a section that is no longer part of the contract schema.\nGrant its successor.',
        ]);
    });

    it('names a retired operator on both precondition sites', () => {
        const retired = { old_op: 'Use `phases:`.' };
        const errors = findRetiredPreconditionOps({
            actions: [{ preconditions: [{ op: 'entity_exists' }, { op: 'old_op' }] }],
            mcp_servers: [{ allowed_tools: [{ preconditions: [{ op: 'old_op' }] }] }],
        }, retired);
        expect(errors).toEqual([
            '`actions[0].preconditions[1].op: old_op` names an operator that is no longer part of the contract schema.\nUse `phases:`.',
            '`mcp_servers[0].allowed_tools[0].preconditions[0].op: old_op` names an operator that is no longer part of the contract schema.\nUse `phases:`.',
        ]);
    });

    it('never answers a prototype key — `toString` is not a retired name', () => {
        expect(findRetiredOpsInPreconditions([{ op: 'toString' }, { op: 'constructor' }], 'preconditions', {})).toEqual([]);
        expect(findRetiredOnPaths({ authorization: [{ role: 'r', grants: [{ on: 'toString' }] }] }, {})).toEqual([]);
    });
});

describe('a quota entry\'s `hard`', () => {
    it('is refused naming `enforcement: hard`', () => {
        const found = findRetiredKeys({ quotas: [{ role: 'public', hard: true }] });
        expect(found).toHaveLength(1);
        expect(found[0]).toContain('`quotas[0].hard`');
        expect(found[0]).toMatch(/enforcement: soft \| hard/);
    });
});
