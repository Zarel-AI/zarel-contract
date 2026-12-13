// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec 20260717-184532-accounts-trigger-model — QI-001 (C1).
 *
 * The flow trigger schema declares exactly one honest start mode:
 * `conversational` (surfaced to the assistant; requires an intent) or
 * `headless` (started by an ECA rule / system.event; carries no conversational
 * fields). The runtime-identical `event`/`manual` values and the dead
 * `entry_instruction` field are removed.
 */
import { FlowTriggerSchema } from '../src/parser/flow-schemas';

describe('FlowTriggerSchema — 2-mode honest start declaration (QI-001)', () => {
    it('accepts a conversational trigger with an intent (+ optional confidence_threshold)', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'conversational', intent: 'user wants X' }).success).toBe(true);
        expect(FlowTriggerSchema.safeParse({ type: 'conversational', intent: 'user wants X', confidence_threshold: 0.6 }).success).toBe(true);
    });

    it('accepts a bare headless trigger', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'headless' }).success).toBe(true);
    });

    it('rejects a conversational trigger with no intent', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'conversational' }).success).toBe(false);
    });

    it('rejects a headless trigger carrying conversational-only fields', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'headless', intent: 'x' }).success).toBe(false);
        expect(FlowTriggerSchema.safeParse({ type: 'headless', confidence_threshold: 0.5 }).success).toBe(false);
    });

    it('rejects the removed enum values event / manual', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'manual' }).success).toBe(false);
        expect(FlowTriggerSchema.safeParse({ type: 'event' }).success).toBe(false);
    });

    it('rejects the removed dead entry_instruction field (strict)', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'conversational', intent: 'x', entry_instruction: 'y' }).success).toBe(false);
    });

    it('accepts conversational inputs (QI-006)', () => {
        expect(FlowTriggerSchema.safeParse({
            type: 'conversational', intent: 'x',
            inputs: [{ name: 'app_key', type: 'string', description: 'the app key', required: true }],
        }).success).toBe(true);
    });

    it('rejects inputs on a headless trigger (QI-006)', () => {
        expect(FlowTriggerSchema.safeParse({ type: 'headless', inputs: [{ name: 'app_key', type: 'string' }] }).success).toBe(false);
    });
});
