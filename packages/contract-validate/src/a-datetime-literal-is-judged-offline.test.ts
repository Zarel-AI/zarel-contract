// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A follow-up: the offline validator judges a datetime literal as publish does.
 *
 * It passed no judge, because the zone rules lived in the private runtime plane, so a literal
 * naming no instant validated clean here and was refused only at publish. The judge is
 * `@zarel-ai/temporal-zones`' now, the one parse a write and a publish share, so the author sees
 * the refusal where they write the contract. Both directions: the literal New York does not have on
 * 18 March 2026 is refused by name at a check and in a computed field, and the one it has is not.
 */
import { CONTRIBUTED_NAMES, validateContractYaml } from './index.js';

const dueBefore = (literal: string): string => `spec_version: "1.0"
metadata:
  name: support
roles:
  - name: admin
entities:
  - name: tickets
    fields:
      - name: due_at
        type: datetime
      - name: late
        type: boolean
        compute:
          expression: due_at > '${literal}'
    checks:
      - name: not_too_late
        on: [{ kind: verb, verb: create }]
        expression: due_at < '${literal}'
        message: not_too_late_msg
`;

describe('a datetime literal naming no instant is refused offline', () => {
    const UNNAMED = '2026-03-18T14:30:00-05:00[America/New_York]';

    it('at a check and in a computed field, by name', () => {
        const unnamed = validateContractYaml(dueBefore(UNNAMED), CONTRIBUTED_NAMES).errors
            .filter((e) => e.includes(`datetime literal '${UNNAMED}' names no instant`));
        expect({
            check: unnamed.some((e) => e.includes('Check \'tickets.not_too_late\'')),
            computed: unnamed.some((e) => e.includes('Field \'late\' on \'tickets\'')),
        }).toEqual({ check: true, computed: true });
    });

    it('a literal naming its instant is not (the control)', () => {
        const errors = validateContractYaml(dueBefore('2026-03-18T14:30:00-04:00[America/New_York]'), CONTRIBUTED_NAMES).errors;
        expect(errors.filter((e) => e.includes('names no instant'))).toEqual([]);
    });
});
