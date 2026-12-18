// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The offline validator judges a template's fields against its transport's descriptor, as publish does: a field the transport
 * takes of a template, a value it accepts, and a field it does not take. The descriptors of the installed transports ship with the
 * validator (`INSTALLED_TEMPLATE_FIELDS`), so what validates here is not refused at deploy for the template.
 */
import { INSTALLED_TEMPLATE_FIELDS } from './installed-template-fields.generated.js';
import { validateContractYaml } from './index.js';

const contractWith = (transport: string, template: string): string => `spec_version: "1.0"
metadata:
  name: notify
roles:
  - name: admin
entities:
  - name: notices
    fields:
      - name: title
        type: string
channels:
  - name: out
    transport: ${transport}
    audience: human
    modality: asynchronous
    templates:
      - id: hello
        version: 1
        body: Hello
${template}`;

describe('a template\'s fields are judged against its transport, offline', () => {
    it('refuses a category on a transport that takes none, as publish does', () => {
        const result = validateContractYaml(contractWith('telegram-bot', '        category: utility\n'));
        expect(result.ok).toBe(false);
        expect(result.errors).toEqual([expect.stringContaining('transport \'telegram-bot\' takes no category')]);
    });

    it('refuses a category that the transport requires and the template omits', () => {
        expect(validateContractYaml(contractWith('whatsapp-cloud', '')).errors)
            .toEqual([expect.stringContaining('states no category, which its transport \'whatsapp-cloud\' requires')]);
    });

    it('refuses a value the transport does not accept, naming the accepted ones', () => {
        expect(validateContractYaml(contractWith('whatsapp-cloud', '        category: promo\n')).errors)
            .toEqual([expect.stringContaining('does not accept; it accepts utility, marketing, authentication')]);
    });

    it('accepts a category the transport takes', () => {
        expect(validateContractYaml(contractWith('whatsapp-cloud', '        category: utility\n')).errors).toEqual([]);
    });

    it('holds every transport the engine installs, so a channel on one is judged, never passed over', () => {
        expect(Object.keys(INSTALLED_TEMPLATE_FIELDS)).toEqual(expect.arrayContaining(['whatsapp-cloud', 'telegram-bot', 'smtp', 'smtp-relay', 'web-session', 'principal-direct']));
    });
});
