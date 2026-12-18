// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { channelTemplateViolations, type ChannelTemplateShape, type TemplateFieldDeclaration } from '../src/parser/index.js';
import { ChannelTemplateSchema } from '../src/schemas/channels.js';

const fieldsOf = (transport: string): ReadonlyArray<TemplateFieldDeclaration> | undefined => (transport === 'needs-category' ? [{ field: 'category', values: ['alpha', 'beta'] }] : transport === 'none' ? [] : undefined);
const channel = (transport: string | undefined, template: { category?: string }): ChannelTemplateShape => ({ channels: [{ name: 'c', transport, templates: [{ id: 't', version: 1, ...template }] }] });

describe('channelTemplateViolations', () => {
    it('refuses a template missing a field its transport requires, naming the field and the template', () => {
        const refusals = channelTemplateViolations(channel('needs-category', {}), fieldsOf);
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain('channels[0].templates[0].category');
        expect(refusals[0]).toContain('template \'t\' version 1');
    });

    it('accepts a template that states every required field', () => {
        expect(channelTemplateViolations(channel('needs-category', { category: 'alpha' }), fieldsOf)).toEqual([]);
    });

    it('refuses a value the transport does not accept, naming the accepted ones', () => {
        const refusals = channelTemplateViolations(channel('needs-category', { category: 'gamma' }), fieldsOf);
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain('channels[0].templates[0].category');
        expect(refusals[0]).toContain('\'gamma\'');
        expect(refusals[0]).toContain('alpha, beta');
    });

    it('refuses a field the transport does not take, because data silently ignored is not allowed', () => {
        const refusals = channelTemplateViolations(channel('none', { category: 'alpha' }), fieldsOf);
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain('channels[0].templates[0].category');
        expect(refusals[0]).toContain('takes no category');
    });

    it('judges nothing for a template with no field on a transport that takes none, an unknown transport, or a channel with no transport', () => {
        expect(channelTemplateViolations(channel('none', {}), fieldsOf)).toEqual([]);
        expect(channelTemplateViolations(channel('unknown', { category: 'alpha' }), fieldsOf)).toEqual([]);
        expect(channelTemplateViolations(channel(undefined, { category: 'alpha' }), fieldsOf)).toEqual([]);
    });
});

describe('ChannelTemplateSchema category and no language', () => {
    const base = { id: 't', version: 1, body: 'hi' };
    it('admits a category as a slug, whatever the value: its transport judges it at publish', () => {
        expect(ChannelTemplateSchema.safeParse({ ...base, category: 'promo' }).success).toBe(true);
    });
    it('refuses a category that is no slug, and a language, which belongs to the sidecars', () => {
        expect(ChannelTemplateSchema.safeParse({ ...base, language: 'es' }).success).toBe(false);
        expect(ChannelTemplateSchema.safeParse({ ...base, category: 'Not A Slug' }).success).toBe(false);
    });
});
