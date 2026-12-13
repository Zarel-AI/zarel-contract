// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-N3 fitness gate (NG-2 — flow lifecycle events as system events).
 *
 * There is exactly ONE non-record occurrence mechanism: `system.event`. The
 * `flow.completed`/`flow.failed` `on:` discriminants have been collapsed into it
 * (`event: flow.completed|flow.failed` + a condition), so NEITHER literal may
 * survive as an `on:` discriminant in any of the three grammar homes:
 *   - the domain union (`domain/types/flow.ts` `EventTriggerType`/`EventRule`),
 *   - the Zod discriminated union (`parser/event-schemas.ts` `EventRuleSchema`),
 *   - the DB CHECK (`docker/schema/` `chk_events_on`). That one is not read
 *     here: `event-rule-kinds-are-declared-once.test.ts` holds the CHECK equal to
 *     the Zod union's kinds, and the first clause below holds that union free of
 *     both literals, so the CHECK cannot carry either.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EventRuleSchema } from '../../src/parser/index';

const CONTRACT_SRC = resolve(__dirname, '../../src');

describe('QI-N3 — one non-record occurrence mechanism (system.event)', () => {
    it('the Zod union rejects a flow.completed / flow.failed `on:` discriminant', () => {
        for (const on of ['flow.completed', 'flow.failed']) {
            const result = EventRuleSchema.safeParse({
                name: 'x_rule',
                on,
                flow: 'some_flow',
                do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
            });
            expect({ on, ok: result.success }).toEqual({ on, ok: false });
        }
    });

    it('the domain union carries no flow.completed / flow.failed `on:` discriminant', () => {
        const src = readFileSync(resolve(CONTRACT_SRC, 'domain/types/flow.ts'), 'utf8');
        expect(src).not.toMatch(/'flow\.completed'/);
        expect(src).not.toMatch(/'flow\.failed'/);
    });

    it('the Zod source declares no Flow{Completed,Failed}RuleSchema', () => {
        const src = readFileSync(resolve(CONTRACT_SRC, 'parser/event-schemas.ts'), 'utf8');
        expect(src).not.toMatch(/FlowCompletedRuleSchema/);
        expect(src).not.toMatch(/FlowFailedRuleSchema/);
        expect(src).not.toMatch(/'flow\.completed'/);
        expect(src).not.toMatch(/'flow\.failed'/);
    });
});
