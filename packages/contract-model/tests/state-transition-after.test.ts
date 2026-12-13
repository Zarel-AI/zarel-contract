// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `after:` on a state transition gives the state a lifetime: the record leaves the transition's source
 * state that long after it entered it. The system takes the transition, so the transition asks nobody.
 */
import { StateTransitionSchema } from '../src/parser/entity-schemas';

const transition = (more: Record<string, unknown>): Record<string, unknown> => ({ name: 'held->released', ...more });

describe('StateTransition.after', () => {
    it.each(['PT15M', 'PT24H', 'P1D', 'P2W', 'P1DT12H'])('accepts the fixed-length span %s', (after) => {
        const parsed = StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span: after } }));
        expect(parsed.success).toBe(true);
        if (parsed.success) expect(parsed.data.after).toEqual({ kind: 'span', span: after });
    });

    it.each(['', 'PT0S', 'P1M', 'P1Y', '-PT1H', '+PT1H', '24H', 'PT1.5H', 'soon'])('refuses %j', (span) => {
        expect(StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span } })).success).toBe(false);
    });

    it('refuses the bare string, naming its successor', () => {
        const parsed = StateTransitionSchema.safeParse(transition({ after: 'PT1H' }));
        expect(parsed.success).toBe(false);
        if (!parsed.success) expect(parsed.error.issues.map((i) => i.message).join()).toContain('after: { kind: span, span: PT1H }');
    });

    it('is refused beside `requires_reason` and `opens`: a timed transition is taken by the system and asks nobody', () => {
        const reason = StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span: 'PT1H' }, requires_reason: true }));
        expect(reason.success).toBe(false);
        if (!reason.success) expect(reason.error.issues.map((i) => i.message).join()).toMatch(/after.*asks nobody/);
    });

    it('is refused beside requires_reason, which the clock cannot give, and when longer than its column holds', () => {
        expect(StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span: 'PT1H' }, requires_reason: true })).success).toBe(false);
        expect(StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span: 'PT1H' }, requires_reason: false })).success).toBe(true);
        expect(StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span: 'P0000000000000001D' } })).success).toBe(false);
    });

    it('is refused on a transition that leaves nothing: a state to itself', () => {
        expect(StateTransitionSchema.safeParse({ name: 'held->held', after: { kind: 'span', span: 'PT1H' } }).success).toBe(false);
        expect(StateTransitionSchema.safeParse({ name: 'held->held' }).success).toBe(true);
    });

    it('is refused beside a payment block, which a person or a provider drives', () => {
        expect(StateTransitionSchema.safeParse(transition({ after: { kind: 'span', span: 'PT1H' }, checkout: { outcomes: {} } })).success).toBe(false);
    });
});

describe('StateTransition.after read from a field of the record', () => {
    it.each(['PT1S', 'PT1M', 'PT1H', 'P1D', 'P1W'])('accepts { field, unit: %s }', (unit) => {
        const parsed = StateTransitionSchema.safeParse(transition({ after: { kind: 'field', field: 'sla_hours', unit } }));
        expect(parsed.success).toBe(true);
        if (parsed.success) expect(parsed.data.after).toEqual({ kind: 'field', field: 'sla_hours', unit });
    });

    it.each([{ kind: 'field', field: 'sla' }, { kind: 'field', unit: 'PT1H' }, { kind: 'field', field: 'sla', unit: 'hours' }, { kind: 'field', field: 'sla', unit: 'P1M' }, { kind: 'field', field: 'sla', unit: 'PT0S' }, { kind: 'field', field: 'sla', unit: 'PT1H', extra: 1 }, { kind: 'field', field: 'Not A Slug', unit: 'PT1H' }, { field: 'sla', unit: 'PT1H' }])('refuses %j', (after) => {
        expect(StateTransitionSchema.safeParse(transition({ after })).success).toBe(false);
    });

    it('carries the same refusals as the span form: it asks nobody and leaves its state', () => {
        const after = { kind: 'field', field: 'sla', unit: 'PT1H' };
        expect(StateTransitionSchema.safeParse(transition({ after, requires_reason: true })).success).toBe(false);
        expect(StateTransitionSchema.safeParse({ name: 'held->held', after }).success).toBe(false);
    });
});

describe('a timed transition names the role the clock takes it as', () => {
    const contractWith = (roles: string, allowed: string, after = '{ kind: span, span: PT2H }'): string => `
spec_version: "1.0"
metadata:
  name: t1
  domain: test
roles:
${roles}
entities:
  - name: holds
    fields:
      - name: status
        type: enum
        options: [held, released]
        default: held
        transitions:
          - name: held->released
            after: ${after}
authorization:
${[...new Set(['staff', ...allowed.replace(/[[\]\s]/g, '').split(',')])].filter((r) => r !== 'owner').map((r) => `  - role: ${r}
    grants:
      - on: records/holds
        actions:
          - read: { fields: { kind: all } }${allowed.includes(r) ? '\n          - update: { fields: { kind: all } }' : ''}`).join('\n')}
`;
    const staff = '  - name: staff';
    const runner = '  - name: runner\n    assumable: true';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ContractParser } = require('../src/parser/contract-parser') as typeof import('../src/parser/contract-parser');

    it('publishes when a role taking the transition is a declared assumable role, which the clock takes the transition as', () => {
        expect(() => ContractParser.parse(contractWith(`${staff}\n${runner}`, '[staff, runner]'))).not.toThrow();
    });

    it('is refused when no role that takes the transition is assumable: the clock has nobody to take the transition as', () => {
        expect(() => ContractParser.parse(contractWith(`${staff}\n${runner}`, '[staff]')))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'holds\.status' 'held' → 'released' has `after` and no role with `assumable: true` holds an `update` grant that opens it/)]) }));
        expect(() => ContractParser.parse(contractWith(staff, '[staff, owner]'))).toThrow();
    });

    const withField = (type: string, name = 'sla_hours'): string => contractWith(`${staff}\n${runner}`, '[staff, runner]')
        .replace('      - name: status', `      - name: ${name}\n        type: ${type}\n      - name: status`)
        .replace('after: { kind: span, span: PT2H }', 'after: { kind: field, field: sla_hours, unit: PT1H }');

    it('an `after.field` must be a number field of the entity', () => {
        expect(() => ContractParser.parse(withField('number'))).not.toThrow();
        expect(() => ContractParser.parse(withField('string')))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/`after.field` 'sla_hours', which is not a `number` field/)]) }));
    });
});
