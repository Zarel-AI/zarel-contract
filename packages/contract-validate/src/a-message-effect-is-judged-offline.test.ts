// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The offline validator judges a `message` effect over the transport of its channel as publish does, with the same function
 * (`messageEffectViolations`) and the facts of the transports the engine installs: a transport that answers in the response sends
 * none, an address form it cannot reach is refused, and a transport the engine does not install is said, never passed in silence.
 */
import { validateContractYaml } from './index.js';

const contractOn = (transport: string, to: string): string => `spec_version: "1.0"
metadata:
  name: notify
roles:
  - name: admin
  - name: notifier
    assumable: true
entities:
  - name: customers
    data_subject: true
    fields:
      - name: phone
        type: string
        personal: true
        constraints: { format: phone }
  - name: bookings
    fields:
      - name: customer
        type: reference
        references: customers
      - name: note
        type: string
channels:
  - name: out
    transport: ${transport}
    templates:
      - { id: hello, version: 1, body: "Hello {{note}}", variables: [ { name: note, example: "x" } ] }
authorization:
  - role: notifier
    grants:
      - on: channels/out
        actions:
          - use: {}
      - on: records/bookings
        actions:
          - read: { fields: { kind: all } }
events:
  rules:
    - name: tell
      on: record.created
      entity: bookings
      do:
        - type: message
          as_role: notifier
          to: ${to}
          channel: out
          template: hello
          variables: [ { name: note, from: note } ]
`;

describe('a message effect is judged against its channel\'s transport, offline', () => {
    it('refuses a channel on a transport that answers in the response and sends no message', () => {
        expect(validateContractYaml(contractOn('web-session', 'owner')).errors)
            .toEqual([expect.stringContaining('answers in the response and sends no message to a party')]);
    });

    it('refuses an address form its transport cannot reach, and accepts the one it can', () => {
        expect(validateContractYaml(contractOn('telegram-bot', 'customer.phone')).errors)
            .toEqual([expect.stringContaining('reaches no one by an address')]);
        expect(validateContractYaml(contractOn('whatsapp-cloud', 'customer.phone')).errors.join('\n')).not.toMatch(/reaches/);
    });

    it('says, in its warnings, that a transport the engine does not install is known only to the installation', () => {
        const result = validateContractYaml(contractOn('sms', 'owner'));
        expect(result.warnings).toEqual(expect.arrayContaining([expect.stringContaining('names transport \'sms\', which the engine does not install')]));
    });

    it('refuses a channel on a transport that only delivers codes and notices, as publish does', () => {
        expect(validateContractYaml(contractOn('smtp', 'customer.phone')).errors)
            .toEqual(expect.arrayContaining([expect.stringContaining('carries no conversation and no notification')]));
        expect(validateContractYaml(contractOn('smtp-relay', 'customer.phone')).errors.join('\n')).not.toMatch(/carries no conversation/);
    });

    it('refuses `users` as the data subject, which publish refuses once the tenant holds its people', () => {
        const yaml = contractOn('whatsapp-cloud', 'customer.phone').replace('  - name: customers\n    data_subject: true', '  - name: users\n    data_subject: true').replace('references: customers', 'references: users');
        expect(validateContractYaml(yaml).errors).toEqual(expect.arrayContaining([expect.stringContaining('cannot declare `data_subject: true`')]));
    });
});
