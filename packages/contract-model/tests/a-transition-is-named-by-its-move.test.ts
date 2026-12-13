// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/** A transition is named `<from>-><to>`: the parser derives the states from the name, refuses `from`/`to`, and refuses a name declared twice on one field. */
import { parse } from 'yaml';
import { StateTransitionSchema } from '../src/parser/transition-schemas';
import { SystemContractSchema } from '../src/parser/contract-schema';

const doc = (transitions: string): string => `entities:\n  - name: tickets\n    fields:\n      - { name: status, type: enum, options: [open, closed], default: open, transitions: [${transitions}] }\n`;

describe('a transition is named by its move', () => {
    it('reads its two states off the name', () => {
        expect(StateTransitionSchema.parse({ name: 'open->closed' })).toMatchObject({ name: 'open->closed', from: 'open', to: 'closed' });
    });

    it.each(['open', 'open->', '->closed', 'open->a->b', 'Open->closed', 'open-closed'])('refuses the name %j', (name) => {
        expect(StateTransitionSchema.safeParse({ name }).success).toBe(false);
    });

    it('refuses `from` and `to`, which are not keys of a transition any more', () => {
        expect(StateTransitionSchema.safeParse({ name: 'open->closed', from: 'open', to: 'closed' }).success).toBe(false);
        expect(StateTransitionSchema.safeParse({ from: 'open', to: 'closed' }).success).toBe(false);
    });

    it('refuses a name declared twice on one field, naming it', () => {
        const result = SystemContractSchema.safeParse(parse(doc('{ name: open->closed }, { name: open->closed }')));
        expect(result.success).toBe(false);
        if (!result.success) expect(result.error.issues.map((i) => i.message).join()).toMatch(/duplicate transition "open->closed" on field 'status'/);
        expect(SystemContractSchema.safeParse(parse(doc('{ name: open->closed }, { name: closed->open }'))).success).toBe(true);
    });
});
