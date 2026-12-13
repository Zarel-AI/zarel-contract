// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { channelTemplateViolations, type ChannelTemplateShape } from '../src/parser/index.js';
import { ChannelTemplateSchema } from '../src/schemas/channels.js';

const fieldsOf = (transport: string): ReadonlyArray<string> | undefined => (transport === 'needs-category' ? ['category'] : transport === 'none' ? [] : undefined);
const channel = (transport: string | undefined, template: { category?: string }): ChannelTemplateShape => ({ channels: [{ name: 'c', transport, templates: [{ id: 't', version: 1, ...template }] }] });

describe('channelTemplateViolations', () => {
    it('refuses a template missing a field its transport requires, naming the field and the template', () => {
        const refusals = channelTemplateViolations(channel('needs-category', {}), fieldsOf);
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain('channels[0].templates[0].category');
        expect(refusals[0]).toContain('template \'t\' version 1');
    });

    it('accepts a template that states every required field', () => {
        expect(channelTemplateViolations(channel('needs-category', { category: 'utility' }), fieldsOf)).toEqual([]);
    });

    it('judges nothing for a transport that requires none, an unknown one, or a channel with no transport', () => {
        expect(channelTemplateViolations(channel('none', {}), fieldsOf)).toEqual([]);
        expect(channelTemplateViolations(channel('unknown', {}), fieldsOf)).toEqual([]);
        expect(channelTemplateViolations(channel(undefined, {}), fieldsOf)).toEqual([]);
    });
});

describe('ChannelTemplateSchema category and no language', () => {
    const base = { id: 't', version: 1, body: 'hi' };
    it('admits a closed category', () => {
        expect(ChannelTemplateSchema.safeParse({ ...base, category: 'marketing' }).success).toBe(true);
    });
    it('refuses an unknown category, and a language, which belongs to the sidecars', () => {
        expect(ChannelTemplateSchema.safeParse({ ...base, language: 'es' }).success).toBe(false);
        expect(ChannelTemplateSchema.safeParse({ ...base, category: 'promo' }).success).toBe(false);
    });
});
