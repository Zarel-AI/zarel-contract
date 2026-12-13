// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// spec-052 (Desk Spec 4) — QI-002 (validation): BrandingSchema rejects unsafe
// values at parse, so a bad logo URL / non-hex color can never be published.

import { BrandingSchema } from '@zarel-ai/contract-model/authoring';

describe('BrandingSchema', () => {
    it('accepts valid branding (https logo + hex accent)', () => {
        const r = BrandingSchema.safeParse({ logo_url: 'https://acme.example/logo.svg', accent_color: '#7C3AED' });
        expect(r.success).toBe(true);
    });

    it('accepts a site-relative logo and partial branding', () => {
        expect(BrandingSchema.safeParse({ logo_url: '/assets/logo.png' }).success).toBe(true);
        expect(BrandingSchema.safeParse({ accent_color: '#00b6b6' }).success).toBe(true);
        expect(BrandingSchema.safeParse({}).success).toBe(true);
    });

    it('rejects a non-hex accent color', () => {
        for (const bad of ['red', '#FFF', '#1234567', '7C3AED', 'rgb(0,0,0)', '#xyzxyz']) {
            expect(BrandingSchema.safeParse({ accent_color: bad }).success).toBe(false);
        }
    });

    it('rejects an unsafe / non-https / protocol-relative logo URL', () => {
        for (const bad of ['javascript:alert(1)', 'data:image/svg+xml,<svg>', 'http://acme.example/x.png', '//evil.example/x.png', 'ftp://x/y']) {
            expect(BrandingSchema.safeParse({ logo_url: bad }).success).toBe(false);
        }
    });

    it('accepts where the tenant\'s terms and privacy policy are, as absolute https URLs only (ADR-0148)', () => {
        expect(BrandingSchema.safeParse({ terms_url: 'https://acme.example/terms', privacy_url: 'https://acme.example/privacy' }).success).toBe(true);
        for (const bad of ['/terms', 'http://acme.example/terms', '//acme.example/terms', 'javascript:alert(1)', 'https://', 'https://acme.example/ terms']) {
            expect(BrandingSchema.safeParse({ terms_url: bad }).success).toBe(false);
            expect(BrandingSchema.safeParse({ privacy_url: bad }).success).toBe(false);
        }
    });

    it('rejects unknown keys (strict)', () => {
        expect(BrandingSchema.safeParse({ logo_url: 'https://a.example/l.svg', color: '#fff' }).success).toBe(false);
    });
});
