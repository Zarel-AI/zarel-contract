// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * GATE — a channel NAME and a reference to a channel name accept exactly the same
 * strings.
 *
 * THE SAME GATE, FOLLOWING THE REFERENCE IT GUARDS. It was written for
 * `channels[].profile` -> `treatment.profiles[].name`: the definition was snake_case
 * and the reference kebab-case, across four independent hand-written regexes, so
 * their intersection was `^[a-z][a-z0-9]*$` and no channel could name any profile
 * that ships. Nothing detected it, because each regex was individually
 * correct-looking.
 *
 * ADR-0141 FR-034 reverses that reference — the profile now names its channels
 * (`treatment.profiles[].channels[]`) — so the pair to pin is the CHANNEL name and
 * its reference. The defect class is identical and the exposure is worse, because a
 * channel name is kebab-case while almost every other identifier in the document is
 * snake_case, so a plausible-looking copy would be wrong in the SAME direction as
 * last time.
 *
 * The cure is derivation, not agreement-by-inspection: the reference takes the SAME
 * `ChannelNameSchema` its target is defined with. This gate compares the two
 * schemas' DECISIONS over a corpus, so a copied regex that drifts by one character
 * fails here even though it still "looks right" at both sites.
 *
 * The profile-name vocabulary keeps its own two sides in SQL — `contract.profile_name`
 * types both `treatment/profiles.name` and `treatment/profiles/channels.profile_name`
 * — and that half is gated in data-access.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProfileSchema } from '../../src/parser/config-schemas';
import { ChannelDeclarationSchema } from '../../src/schemas/channels';
import { SLUG_PATTERN, SlugSchema } from '../../src/parser/common';
import { EntityNameSchema, FieldNameSchema } from '../../src/parser/common';
import { PolicyRoleSchema } from '../../src/parser/reserved-roles';

/**
 * Names spanning every axis the two patterns could differ on: separator character,
 * leading character class, case, digits, emptiness, and the `__` carve-out. Chosen
 * to be discriminating — several of these were accepted by one side and rejected by
 * the other before the reconciliation.
 */
const CORPUS: ReadonlyArray<string> = [
    'conversation_formal', 'conversation_support', // the real profiles in contracts/
    'a', 'a1', 'a_b', 'ab_cd_ef', 'x9_y9',
    'kebab-name', 'mesa-de-ayuda', 'has-1-dash', // kebab: the OLD reference vocabulary
    'Upper', 'mixedCase', 'UPPER_SNAKE',
    '1leading', '_leading', '-leading',
    'trailing_', 'trailing-', 'has space', 'has.dot', 'has/slash',
    'double__underscore', '',
];

const accepts = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: string): boolean =>
    schema.safeParse(value).success;

/** Does a channel declaration accept this `name`? — the DEFINING side. */
const channelAcceptsName = (value: string): boolean =>
    ChannelDeclarationSchema.safeParse({ name: value }).success;

/** Does a profile accept this channel in `channels[]`? — the REFERENCING side. */
const profileAcceptsChannel = (value: string): boolean =>
    accepts(ProfileSchema, { name: 'p', channels: [value] } as never);


describe('GATE — one channel-name vocabulary (ADR-0138 FR-011 / ADR-0141 FR-034)', () => {
    // Non-vacuity: a corpus the schemas reject wholesale (or accept wholesale) would
    // make the parity clause below trivially true.
    it('the corpus discriminates — it contains both accepted and rejected names', () => {
        const accepted = CORPUS.filter(channelAcceptsName);
        expect(accepted.length).toBeGreaterThan(3);
        expect(accepted.length).toBeLessThan(CORPUS.length);
    });

    it('the REFERENCE accepts exactly what the DEFINITION accepts', () => {
        const disagreements = CORPUS
            .filter((v) => profileAcceptsChannel(v) !== channelAcceptsName(v))
            .map((v) => `'${v}': channels[].name=${channelAcceptsName(v)} `
                + `profiles[].channels[]=${profileAcceptsChannel(v)}`);
        expect(disagreements).toEqual([]);
    });

    // The regression in its new direction: the channels that actually ship. A channel
    // name is KEBAB (`mesa-de-ayuda`), which is what makes a snake_case copy plausible.
    it.each(['desk', 'cli', 'api', 'mesa-de-ayuda'])(
        'a profile can name the real channel %s', (name) => {
            expect(channelAcceptsName(name)).toBe(true);
            expect(profileAcceptsChannel(name)).toBe(true);
        },
    );

    // …and the vocabulary a copy would plausibly reach for instead.
    it('a snake_case name is refused on BOTH sides, not accepted on one', () => {
        expect(channelAcceptsName('a_b')).toBe(false);
        expect(profileAcceptsChannel('a_b')).toBe(false);
    });

    // The reservation is what keeps `channels/keys` unambiguously the CONFIG
    // section once `channels/<name>` is an authorization on-path (FR-033), so it must
    // hold on BOTH sides of this reference too.
    it('a reserved channel name is refused on both sides', () => {
        for (const reserved of ['credentials', 'keys', 'directives', 'bindings', 'system', 'conversation', 'event']) {
            expect(channelAcceptsName(reserved)).toBe(false);
            expect(profileAcceptsChannel(reserved)).toBe(false);
        }
    });

    /**
     * Structural anti-fork clause. The behavioural clause above catches a drifted
     * copy; this catches a copy that happens to agree TODAY, which is exactly the
     * state the code was already in before it drifted.
     */
    it('the profile schema declares no channel-name pattern of its own', () => {
        const source = readFileSync(join(__dirname, '../../src/parser/config-schemas.ts'), 'utf8');
        // The reference must be the imported schema, verbatim.
        expect(source).toMatch(/channels:\s*z\.array\(ChannelNameSchema\)/);
        // No hand-written pattern may appear on a line that mentions `channels`.
        const forked = source.split('\n').filter((l) => /\bchannels\b/.test(l) && /regex|\^\[a-z\]/.test(l));
        expect(forked).toEqual([]);
    });

    it('SLUG_PATTERN is the pattern SlugSchema is built from', () => {
        // The constant exists so the DDL can be pinned to it; if it stopped being the
        // schema's own pattern, that pin would assert nothing.
        const boundary = ['a_b', 'a-b', 'A', '1a'];
        for (const v of boundary) {
            expect(accepts(SlugSchema, v)).toBe(new RegExp(SLUG_PATTERN).test(v));
        }
    });
});

/**
 * A REFUSAL STATES ONE MAXIMUM.
 *
 * `EntityNameSchema` and its siblings narrow the slug class to their own column width. Built as
 * `SlugSchema.max(32)` they would carry BOTH checks — Zod keeps them — and every renderer in the
 * tree joins the issues, so one field drew two contradictory limits in one sentence:
 * `name: must be at most 64 characters …, name: entity name must be at most 32 characters …`.
 * They are built from the unbounded character rule instead.
 *
 * The bound itself is pinned to the DDL by `slug-column-widths-bind-their-parsers`; this clause
 * is about the SENTENCE the caller reads, which no width check would notice.
 */
describe('a narrowed slug reports exactly one maximum', () => {
    const OVERLONG = 'a'.repeat(70);

    it.each([
        ['EntityNameSchema', EntityNameSchema, 32],
        ['FieldNameSchema', FieldNameSchema, 32],
    ] as const)('%s reports one too_big issue naming its own width', (_name, schema, width) => {
        const issues = schema.safeParse(OVERLONG).error?.issues ?? [];
        expect(issues.filter((i) => i.code === 'too_big')).toHaveLength(1);
        expect(issues.map((i) => i.message).join(' | ')).toContain(`${width} characters`);
        expect(issues.map((i) => i.message).join(' | ')).not.toContain('64 characters');
    });

    /** The base schema is the control: it has one bound and must keep reporting it. */
    it('SlugSchema itself still reports its own 64', () => {
        const issues = SlugSchema.safeParse(OVERLONG).error?.issues ?? [];
        expect(issues.filter((i) => i.code === 'too_big')).toHaveLength(1);
        expect(issues[0].message).toContain('64 characters');
    });

    /**
     * The POLICY-role vocabulary was spelled three times with no bound while its definition
     * gained one — the definition/reference drift this file exists about, on a different pair.
     */
    it('PolicyRoleSchema bounds a role reference at its column width', () => {
        expect(PolicyRoleSchema.safeParse('a'.repeat(64)).success).toBe(true);
        expect(PolicyRoleSchema.safeParse('a'.repeat(65)).success).toBe(false);
    });
});
