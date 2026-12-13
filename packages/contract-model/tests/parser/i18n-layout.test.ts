// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec-044 T017 — round-trip parse/serialize tests for the `i18n.layout`
 * sibling on `LocalizedContent`.
 *
 * The JSONB column persists `LocalizedContent` directly; there is no
 * intermediate Zod validator (the authoring YAML schema validates
 * `i18n.<locale>.yaml` files, not the runtime JSONB shape). So this test
 * focuses on what we DO control: TypeScript-level structural integrity
 * across a JSON serialize/parse cycle, plus the resolveLocaleLabel helper
 * staying oblivious to the new sibling.
 *
 * See: data-model.md §7 "i18n schema extension — layout sibling".
 */
import type { LayoutBlock, LocalizedContent } from '../../src/domain/types/localized-content.js';
import { resolveLocaleLabel } from '../../src/domain/resolve-locale-label.js';
import type { Locale } from '../../src/parser/locale';

const EN = 'en' as Locale;
const ES = 'es' as Locale;

describe('i18n layout sibling (Spec-044)', () => {
    it('round-trips a row with layout.nodes through JSON.stringify/parse', () => {
        const before: LocalizedContent = {
            en: { label: 'Orders' },
            es: { label: 'Pedidos' },
            layout: {
                nodes: {
                    submitted: { x: 0, y: 0 },
                    approved: { x: 200, y: 0 },
                    fulfilled: { x: 400, y: 0 },
                },
            },
        } as LocalizedContent;

        const after = JSON.parse(JSON.stringify(before)) as LocalizedContent;
        expect(after).toEqual(before);
        expect(after.layout?.nodes?.['submitted']).toEqual({ x: 0, y: 0 });
        expect(after.layout?.nodes?.['approved']).toEqual({ x: 200, y: 0 });
    });

    it('round-trips a row WITHOUT layout (backward compatibility)', () => {
        const before: LocalizedContent = {
            en: { label: 'Orders' },
        } as LocalizedContent;

        const after = JSON.parse(JSON.stringify(before)) as LocalizedContent;
        expect(after).toEqual(before);
        expect(after.layout).toBeUndefined();
    });

    it('resolveLocaleLabel ignores the layout sibling', () => {
        const i18n: LocalizedContent = {
            en: { label: 'Orders' },
            es: { label: 'Pedidos' },
            layout: { nodes: { a: { x: 0, y: 0 } } },
        } as LocalizedContent;

        // resolveLocaleLabel must remain locale-only — it should not pick up
        // `layout` as if it were a locale block.
        expect(resolveLocaleLabel(i18n, EN, 'orders')).toEqual({ label: 'Orders' });
        expect(resolveLocaleLabel(i18n, ES, 'orders')).toEqual({ label: 'Pedidos' });
    });

    it('LayoutBlock.nodes accepts arbitrary string keys (state names are arbitrary)', () => {
        const layout: LayoutBlock = {
            nodes: {
                'under_review': { x: -100, y: 50 },
                'awaiting-approval': { x: 100, y: -50 },
            },
        };
        expect(Object.keys(layout.nodes ?? {})).toContain('under_review');
        expect(Object.keys(layout.nodes ?? {})).toContain('awaiting-approval');
    });
});
