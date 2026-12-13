// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * FR-007 — a confirm a headless flow can reach must have someone who can decide it. Since
 * A headless run's confirm HOLDS its write for an approval request instead of failing, so a
 * decidable guard publishes; one nobody could decide — no role among its confirmers once `public`
 * and `owner` are set aside — is refused, because its request would wait forever. Each clause
 * refuses its planted contract and passes its decidable twin.
 */

import { ValidationError } from '@zarel-ai/core';
import { ContractParser } from '../src/authoring/validators/index.js';
import { rolesDecidingApproval } from '../src/domain/types/authorization.js';

interface Plant {
    /** The step's input, keyed by field. */
    readonly input?: Record<string, unknown>;
    /** The action's verb. */
    readonly verb?: 'update' | 'delete' | 'create';
    /** The roles taking that transition (an `update` grant each) and confirming it. Default `[operator, robot]`: two roles that can decide it. */
    readonly transitionAllowed?: string;
    /** A confirm check on the entity, as YAML lines under `checks:`. */
    readonly check?: string;
    /** `as_role` on the flow effect. */
    readonly asRole?: string;
    readonly trigger?: 'headless' | 'conversational';
    /** Whether a rule starts the flow. Default: only when it is headless (a headless flow needs one). */
    readonly ruleStarts?: boolean;
    /** `actor`: the transition's check asks whoever acts, which a headless run has none of to answer. Default `others`: `operator` signs it. */
    readonly transitionAsks?: 'actor';
}

function contract(p: Plant): string {
    const verb = p.verb ?? 'update';
    // Who takes the transition is the grants' verdict: `transitionAllowed` names the roles whose `update` opens it, and a role left out
    // holds an `update` on `note` alone, which takes no transition.
    const takers = (p.transitionAllowed ?? '[operator, robot]').replace(/[[\]\s]/g, '').split(',');
    const updateOf = (role: string): string => takers.includes(role) ? '{ update: { fields: { kind: all } } }' : '{ update: { fields: { kind: only, only: [{ field: note }] } } }';
    const ownerGrant = takers.includes('owner')
        ? '\n  - role: owner\n    grants:\n      - on: records/apps\n        actions:\n          - update:\n              fields: { kind: only, only: [{ field: note }, { field: status, transitions: { kind: only, only: [{ transition: \'active->suspended\' }, { transition: \'suspended->active\' }] } }] }'
        : '';
    return `
spec_version: "1.0"
metadata:
  domain: test
roles:
  - name: operator
  - name: robot
    assumable: true
authorization:
  - role: operator
    grants:
      - on: records/apps
        actions: [{ read: { fields: { kind: all } } }, { create: { fields: { kind: all } } }, ${updateOf('operator')}, { delete: { fields: { kind: all } } }, { approve: { transitions: { kind: all }, checks: { kind: all } } }]
  - role: robot
    grants:
      - on: records/apps
        actions: [{ read: { fields: { kind: all } } }, ${updateOf('robot')}, { delete: { fields: { kind: all } } }]${ownerGrant}
entities:
  - name: apps
    checks:
      - name: confirm_suspend
        on: [{ kind: transition, transition: status.active->suspended }]
        expression: 'true'
        approved_by: ${p.transitionAsks ?? 'others'}
        message: confirm_suspend
${p.check ?? ''}    fields:
      - name: note
        type: string
      - name: status
        type: enum
        options: [active, suspended]
        default: active
        transitions:
          - name: active->suspended
          - name: suspended->active
  - name: orders
    fields:
      - name: note
        type: string
actions:
  - name: touch_app
    entity: apps
    type: ${verb}
${verb === 'delete' ? '' : '    effects:\n      writes:\n        - entity: apps\n          field: note\n'}flows:
  - name: touch
    trigger:
      type: ${p.trigger ?? 'headless'}
${p.trigger === 'conversational' ? '      intent: touch an app\n' : ''}    steps:
      - name: touch
        action: touch_app
        input:
${Object.entries(p.input ?? { id: '{{state.id}}' }).map(([k, v]) => `          ${k}: ${JSON.stringify(v)}`).join('\n')}
${(p.ruleStarts ?? (p.trigger ?? 'headless') === 'headless') ? `events:
  rules:
    - name: on_app
      on: record.created
      entity: apps
      do:
        - type: flow
          start: touch
${p.asRole ? `          as_role: ${p.asRole}\n` : ''}          payload:
            id: "{{record.id}}"
` : ''}`;
}

/**
 * What PUBLISHING the planted contract answers: `[]` when it parses, the refusal's messages when it
 * does not. Through the parser, not the validator alone, so a clause that stopped being wired fails
 * here too — and a fixture broken for any other reason fails its `[]` case loudly.
 */
function findings(p: Plant): string[] {
    try {
        ContractParser.parse(contract(p));
        return [];
    } catch (error) {
        if (error instanceof ValidationError) return error.errors;
        throw error;
    }
}

const CONFIRM_DELETE = `      - name: confirm_delete
        on: [{ kind: verb, verb: delete }]
        expression: 'true'
        approved_by: others
        message: confirm_delete
`;

/** The same check asking `actor`, not `others`: it asks every writer present, and nobody decides a run's write. */
const CONFIRM_DELETE_UNDECIDABLE = `      - name: confirm_delete
        on: [{ kind: verb, verb: delete }]
        expression: 'true'
        approved_by: actor
        message: confirm_delete
`;

describe('rolesDecidingApproval — who decides a held write (one derivation, publish; the runtime\'s is approvalDecidingRoles)', () => {
    const auth = [
        { role: 'operator', grants: [{ on: 'records/apps', actions: [{ read: { fields: { kind: 'all' } } }, { approve: { transitions: { kind: 'all' }, checks: { kind: 'all' } } }] }] },
        { role: 'lead', grants: [{ on: 'records/apps', actions: [{ read: { fields: { kind: 'all' } } }, { approve: { transitions: { kind: 'only', only: [{ field: 'status', transitions: { kind: 'only', only: [{ transition: 'a->b' }] } }] }, checks: { kind: 'none' } } }] }] },
        { role: 'finance', grants: [{ on: 'records/apps', actions: [{ read: { fields: { kind: 'all' } } }, { approve: { transitions: { kind: 'none' }, checks: { kind: 'only', only: ['big'] } } }] }] },
        { role: 'public', grants: [{ on: 'records/apps', actions: [{ approve: { transitions: { kind: 'all' }, checks: { kind: 'all' } } }] }] },
    ] as unknown as Parameters<typeof rolesDecidingApproval>[0];
    it('is the roles whose grant names the transition or the check, and those naming neither', () => {
        expect(rolesDecidingApproval(auth, 'apps', { transition: 'status.a->b' })).toEqual(['operator', 'lead']);
        expect(rolesDecidingApproval(auth, 'apps', { check: 'big' })).toEqual(['operator', 'finance']);
        expect(rolesDecidingApproval(auth, 'apps', { check: 'other' })).toEqual(['operator']);
    });
    it('is nobody on another entity, and never a pseudo-role — `public` is every principal', () => {
        expect(rolesDecidingApproval(auth, 'orders', { check: 'big' })).toEqual([]);
        expect(rolesDecidingApproval([auth![3]!], 'apps', { check: 'big' })).toEqual([]);
    });
    it('is nobody when nothing is granted', () => {
        expect(rolesDecidingApproval(undefined, 'apps', { transition: 'a->b' })).toEqual([]);
    });
});

describe('FR-007 — a confirm a headless flow can reach must have someone to decide it', () => {
    describe('clause 1 — the action\'s verb carries a confirm check', () => {
        it('PUBLISHES a delete step under a confirm `operator` decides — the run\'s write is held for it', () => {
            expect(findings({ verb: 'delete', check: CONFIRM_DELETE })).toEqual([]);
        });

        it('REFUSES a delete step under a confirm with no `approval` — nobody could decide it', () => {
            const found = findings({ verb: 'delete', check: CONFIRM_DELETE_UNDECIDABLE });
            expect(found).toHaveLength(1);
            expect(found[0]).toMatch(/Flow 'touch' is headless, but step 'touch' .* confirm nobody could decide: check 'apps\.confirm_delete'/);
        });

        it('passes an update step — the undecidable check is on another verb', () => {
            expect(findings({ check: CONFIRM_DELETE_UNDECIDABLE })).toEqual([]);
        });

    });

    describe('clause 2 — a literal target reached by a confirm transition', () => {
        it('PUBLISHES `status: suspended` — the roles taking the transition decide it', () => {
            expect(findings({ input: { id: '{{state.id}}', status: 'suspended' } })).toEqual([]);
        });

        it('REFUSES `status: suspended` when only `owner` may take the transition — nobody could decide it', () => {
            const found = findings({ input: { id: '{{state.id}}', status: 'suspended' }, transitionAllowed: '[owner]', transitionAsks: 'actor' });
            expect(found).toHaveLength(1);
            expect(found[0]).toContain('\'apps.status\' is set to \'suspended\', and the check \'confirm_suspend\' on \'status.active->suspended\' has no role granted `approve` on it to decide it');
        });

        it('passes `status: active` — no confirm transition leads there', () => {
            expect(findings({ input: { id: '{{state.id}}', status: 'active' }, transitionAllowed: '[owner]', transitionAsks: 'actor' })).toEqual([]);
        });

        it('a headless transition whose takers hold a real role beside `owner` has someone to decide it', () => {
            expect(findings({
                input: { id: '{{state.id}}', status: 'suspended' },
                transitionAllowed: '[owner, operator]',
            })).toEqual([]);
        });
    });

    describe('clause 3 — a template on a field with a confirm transition', () => {
        it('REFUSES `status: "{{state.next}}"` when the field has an undecidable confirm transition', () => {
            const found = findings({ input: { id: '{{state.id}}', status: '{{state.next}}' }, transitionAllowed: '[owner]', transitionAsks: 'actor' });
            expect(found).toHaveLength(1);
            expect(found[0]).toContain('\'apps.status\' is set from a template and has a transition check (\'confirm_suspend\') no role could decide');
        });

        it('PUBLISHES the same template when the transition is decidable', () => {
            expect(findings({ input: { id: '{{state.id}}', status: '{{state.next}}' } })).toEqual([]);
        });

        it('passes a template on a field the step does not name — writing `id` traverses nothing', () => {
            expect(findings({ input: { id: '{{state.id}}' }, transitionAllowed: '[owner]', transitionAsks: 'actor' })).toEqual([]);
        });
    });

    it('passes a CONVERSATIONAL flow — it has someone to ask', () => {
        expect(findings({ input: { id: '{{state.id}}', status: 'suspended' }, trigger: 'conversational', transitionAllowed: '[owner]', transitionAsks: 'actor' })).toEqual([]);
    });

    it('refuses a rule that starts a CONVERSATIONAL flow — a rule-started run has nobody to ask either', () => {
        // Otherwise the conversational flow above would be the loophole: started by a rule, it runs
        // with no conversation, and this check — reading its declared mode — would never see it.
        const found = findings({ input: { id: '{{state.id}}', status: 'suspended' }, trigger: 'conversational', ruleStarts: true });
        expect(found).toHaveLength(1);
        expect(found[0]).toMatch(/Event rule 'on_app' starts flow 'touch', which is 'conversational'/);
    });

    it('names EVERY rule that starts a conversational flow, in one refusal', () => {
        const one = contract({ input: { id: '{{state.id}}' }, trigger: 'conversational', ruleStarts: true });
        const rule = one.slice(one.indexOf('    - name: on_app'));
        const two = one + rule.replace('- name: on_app', '- name: on_app_again');
        let errors: string[] = [];
        try { ContractParser.parse(two); } catch (e) { if (e instanceof ValidationError) errors = e.errors; else throw e; }
        expect(errors.filter((m) => m.includes('which is \'conversational\''))).toHaveLength(2);
    });

    it('a create step traverses no transition — it sets an initial state', () => {
        // A template, which clause 3 refuses on an update: a create stating a LITERAL later state is
        // refused by `validateCreateStepsStateNoLaterState` instead, which is not this check.
        expect(findings({ verb: 'create', input: { status: '{{state.next}}' }, transitionAllowed: '[owner]', transitionAsks: 'actor' })).toEqual([]);
    });
});
