// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-001 — every expression-bearing key in the contract schema is validated through ONE mechanism,
 * or is a NAMED exclusion with a reason (spec 20260723 / T004).
 *
 * **Source of truth: the contract SCHEMA, not the `ExpressionSite` union.** The union lists the
 * sites someone remembered to add, so a gate that enumerates it can only confirm its own premise —
 * the vacuous formulation `/speckit-analyze` rejected (research R9). Expression-bearing keys are
 * where expressions actually appear, so this censuses the schema files for them and requires
 * each occurrence to resolve to a site-table row (via `schemaKeys`) or a deliberate exclusion.
 *
 * The census is grained by (file, key-name): the scan counts occurrences of each expression-key
 * name and this table declares one disposition per occurrence, so a NEW `condition:` / `expression:`
 * / `assert:` / `rule:` / `details:` key anywhere in the schema trips the count and forces the
 * author to classify it — cover it, or exclude it with a reason. A silent gap is a build failure.
 *
 * The residual is a genuinely novel expression key-NAME (e.g. `guard:`) not in the vocabulary below.
 * The vocabulary is the schema's own expression-key language today; extending it is a deliberate act
 * recorded here, not a silent default.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExpressionSite } from '@zarel-ai/expression-core';
import { EXPRESSION_SITE_TABLE } from '../../src/expression-site-table';

const PARSER_DIR = join(__dirname, '../../../contract-model/src/parser');
const read = (file: string): string => readFileSync(join(PARSER_DIR, file), 'utf8');
/** `unique_where` is declared with the field-type constraints, beside the parser. */
const readConstraints = (file: string): string => readFileSync(join(PARSER_DIR, '../field-types', file), 'utf8');

/**
 * The expression-key vocabulary — the key names under which an expression may appear in a Zod
 * schema: `expression | assert | condition | rule | details | where | unique_where | max`. The last two are a
 * window limit's: its `where` filters the counted records and its `max` may be an expression.
 */
const EXPRESSION_KEYS = ['expression', 'assert', 'condition', 'rule', 'details', 'where', 'unique_where', 'max'] as const;

/**
 * Comments out, LINE comments first.
 *
 * Order is load-bearing and the other way round is a live incident in this repo: stripping block
 * comments first pairs the earliest stray block-comment OPENER inside a `//` line with the
 * first block-comment TERMINATOR anywhere
 * after it, and 1 287 lines of DDL disappeared from what six gates believed existed. Here it is
 * a `//` line naming `{ assert: <rule> }` in prose that must not count as an occurrence.
 */
function stripComments(src: string): string {
    return src.replace(/(^|[^:])\/\/[^\n]*/g, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Count occurrences of each expression key BY NAME, whatever its value type.
 *
 * It used to count `<key>: z.string` (and `details: z.record`), which reads as a tighter rule and
 * is a hole: a key whose TYPE changes stops being counted, so the census entry describing it turns
 * "stale" and the honest move looks like deleting it. That is exactly what happened —
 * `flow.constraints[].rule` became `ConstraintRuleSchema` (a closed enum), the count went to zero,
 * and this suite failed asking for the entry to be removed. Had the key instead moved to another
 * imported string schema, the count would ALSO have gone to zero and nothing here would have said
 * a word about an expression site that stopped being validated. Counting by name means a type
 * change forces a re-disposition rather than a silent disappearance.
 */
function scanKeyCounts(src: string): Record<string, number> {
    const code = stripComments(src);
    const counts: Record<string, number> = {};
    for (const key of EXPRESSION_KEYS) {
        // `key?:` counts too. An optional property is the same key, and a census that reads
        // `\\bkey\\s*:` drops it the moment a schema or an interface spells it optional —
        // reproducing, one character over, the `<key>: z.string` hole this rewrite exists to
        // close.
        const re = new RegExp(`\\b${key}\\s*\\??\\s*:`, 'g');
        counts[key] = (code.match(re) ?? []).length;
    }
    return counts;
}

/** One site a key occurrence feeds. */
interface SiteDisposition { readonly site: ExpressionSite; readonly schemaKey: string }

type Disposition =
    /**
     * `also` names the OTHER sites the same declaration feeds — one occurrence, several schema
     * keys. An entity check's guard fields are declared once (`GUARD_FIELDS`) and spread into an
     * external MCP tool's check too, so that one `expression:` is two sites. Counting it
     * twice would demand a second declaration, which is the drift sharing it removed.
     */
    | ({ readonly kind: 'site'; readonly also?: ReadonlyArray<SiteDisposition> } & SiteDisposition)
    | { readonly kind: 'excluded'; readonly reason: string; readonly schemaKey: string }
    /**
     * The key NAME is in the vocabulary, and at this occurrence it does not carry an expression
     * at all — a closed enum, an opaque record. A third disposition rather than a deletion,
     * because deleting the entry is how a key that merely CHANGED TYPE leaves the census
     * silently, and a key can change back.
     */
    | { readonly kind: 'not-an-expression'; readonly reason: string; readonly schemaKey: string };

/**
 * The census: one entry per expression-key occurrence in the three schema files, dispositioned to a
 * site (with the schema key the site row must cover) or excluded (with a reason). Grouped by
 * (file, key) so the scan's per-key count can be asserted against the number of entries.
 */
const CENSUS: ReadonlyArray<{
    readonly file: string;
    readonly key: string;
    readonly entries: ReadonlyArray<Disposition>;
}> = [
    {
        file: 'entity-schemas.ts',
        key: 'expression',
        entries: [
            { kind: 'site', site: 'computed', schemaKey: 'entity.fields[].compute.expression' },
            // `GUARD_FIELDS.expression`, which an external tool's check spreads. An entity check
            // declares its own (below): it carries no default, so a window limit is told apart from
            // a guard that omitted its expression.
            { kind: 'site', site: 'mcp_tool.check', schemaKey: 'mcp_servers[].allowed_tools[].checks[].expression' },
            { kind: 'site', site: 'checks', schemaKey: 'entity.checks[].expression' },
            // `CheckDetailSchema.expression`: what a refused check renders beside its message.
            { kind: 'site', site: 'checks', schemaKey: 'entity.checks[].details[].expression' },
        ],
    },
    {
        file: 'entity-schemas.ts',
        key: 'where',
        entries: [
            {
                kind: 'excluded',
                reason: '`assertSupportedConstraints(fieldType, constraints, where?)` — a parameter naming the prefix of an error message, not a schema key',
                schemaKey: 'assertSupportedConstraints(where)',
            },
            { kind: 'site', site: 'checks', schemaKey: 'entity.checks[].limit.where' },
            { kind: 'site', site: 'checks', schemaKey: 'entity.checks[].exclusive.where' },
        ],
    },
    {
        file: 'constraint-schemas.ts',
        key: 'unique_where',
        entries: [
            { kind: 'site', site: 'checks', schemaKey: 'entity.fields[].constraints.unique_where' },
        ],
    },
    {
        file: 'entity-schemas.ts',
        key: 'max',
        entries: [
            { kind: 'site', site: 'checks', schemaKey: 'entity.checks[].limit.max' },
        ],
    },
    {
        file: 'entity-schemas.ts',
        key: 'assert',
        entries: [
            {
                kind: 'not-an-expression',
                reason: 'the PARSED spelling of a binding\'s rule (`{ kind: assert, rule }` transforms to `{ assert }`): the expression is the `rule` entry\'s, judged once, at the `binding.assert` site',
                schemaKey: 'entity.fields[].binding.assert',
            },
        ],
    },
    {
        file: 'entity-schemas.ts',
        key: 'rule',
        entries: [
            {
                // A binding is written `{ kind: assert, rule }` and parsed to `{ assert }`; the site names the parsed key.
                kind: 'site', site: 'binding.assert', schemaKey: 'entity.fields[].binding.assert',
                // ADR-0152 D5: an external tool's argument takes the SAME binding schema
                // (`McpToolInputBindingSchema` refines `FieldBindingSchema`), judged at its own site.
                also: [{ site: 'mcp_tool.input_assert', schemaKey: 'mcp_servers[].allowed_tools[].inputs[].binding.assert' }],
            },
        ],
    },
    {
        file: 'entity-schemas.ts',
        key: 'details',
        // `check.details` values ARE expressions — compiled and evaluated at record-service
        // (`check-service.ts` evalDetails), with the error currently swallowed to null. That is the
        // silent-failure mode US1 exists to close, so it is COVERED under the `checks` site, whose
        // `locate` yields both the predicate and each detail expression.
        entries: [
            { kind: 'site', site: 'checks', schemaKey: 'entity.checks[].details' },
        ],
    },
    {
        file: 'event-schemas.ts',
        key: 'condition',
        entries: [
            { kind: 'site', site: 'events.rule', schemaKey: 'events.rules[].condition' },
        ],
    },
    {
        file: 'flow-schemas.ts',
        key: 'condition',
        entries: [
            // Was excluded as "a different language" (uppercase AND/OR, `IN [...]`, `{{template}}` paths,
            // evaluated by flow-engine's own parser). That language is retired: a `rule_engine`
            // condition is compiled by the ONE grammar, so it is a SITE now. The exclusion was
            // honest about what existed and is what let a condition with arithmetic in it publish
            // and then evaluate to `false` forever — the evaluator had no `*`.
            { kind: 'site', site: 'skill.rule', schemaKey: 'capabilities[].config.rules[].condition' },
            { kind: 'excluded', reason: 'NG-003: flow step condition — flow-engine language, not the unified grammar', schemaKey: 'flow.steps[].condition' },
            { kind: 'excluded', reason: 'NG-003: flow step condition (second form) — flow-engine language, not the unified grammar', schemaKey: 'flow.transitions[].condition' },
        ],
    },
    {
        file: 'flow-schemas.ts',
        key: 'rule',
        entries: [
            {
                kind: 'not-an-expression',
                reason: 'flow.constraints[].rule is ConstraintRuleSchema — a CLOSED z.enum validated as a PAIR with `type`, not an expression string. It was excluded as NG-003 flow-engine language while it was a free string; it stopped being a string, which is a different fact and one the census has to record rather than lose.',
                schemaKey: 'flow.constraints[].rule',
            },
        ],
    },
    {
        file: 'flow-schemas.ts',
        key: 'details',
        entries: [
            { kind: 'excluded', reason: 'flow details is z.record(z.string(), z.unknown()) opaque metadata — not expression strings; and flow is NG-003 regardless', schemaKey: 'flow.details' },
        ],
    },
];

/** Every site a census entry feeds, an entry's `also` included. */
function siteDispositions(): SiteDisposition[] {
    return CENSUS.flatMap(c => c.entries).flatMap(e => (e.kind === 'site' ? [e, ...(e.also ?? [])] : []));
}

describe('QI-001 expression-site coverage census', () => {
    const byFile: Record<string, string> = {
        'entity-schemas.ts': read('entity-schemas.ts'),
        'transition-schemas.ts': read('transition-schemas.ts'),
        'event-schemas.ts': read('event-schemas.ts'),
        'flow-schemas.ts': read('flow-schemas.ts'),
        'constraint-schemas.ts': readConstraints('constraint-schemas.ts'),
    };

    it('the census accounts for every expression-key occurrence in the schema (no undeclared key)', () => {
        for (const [file, src] of Object.entries(byFile)) {
            const counts = scanKeyCounts(src);
            for (const [key, count] of Object.entries(counts)) {
                if (count === 0) continue;
                const declared = CENSUS.find(c => c.file === file && c.key === key);
                expect({ file, key, declared: declared?.entries.length ?? 0, found: count })
                    .toEqual({ file, key, declared: count, found: count });
            }
        }
    });

    it('every census entry maps to a live schema occurrence (no stale entry)', () => {
        for (const { file, key, entries } of CENSUS) {
            const counts = scanKeyCounts(byFile[file]);
            expect({ file, key, found: counts[key] ?? 0 }).toEqual({ file, key, found: entries.length });
        }
    });

    it('every excluded or not-an-expression key carries a non-empty reason', () => {
        for (const { entries } of CENSUS) {
            for (const e of entries) {
                if (e.kind !== 'site') expect(e.reason.length).toBeGreaterThan(10);
            }
        }
    });

    it('a key dispositioned `not-an-expression` really does not carry z.string', () => {
        // The disposition a reader cannot check by eye, so it is checked here: it claims the
        // occurrence is not an expression, and the way that stops being true is a schema going
        // back to a free string. Then the entry must move to `site` or `excluded`, and this is
        // what makes it move.
        for (const { file, key, entries } of CENSUS) {
            if (!entries.some((e) => e.kind === 'not-an-expression')) continue;
            const asString = new RegExp(`\\b${key}\\s*\\??\\s*:\\s*z\\.string`);
            expect({ file, key, carriesZString: asString.test(byFile[file]) })
                .toEqual({ file, key, carriesZString: false });
        }
    });

    it('the site table is the ONLY producer of validated sites — its schemaKeys equal the site-dispositioned census keys', () => {
        const censusSiteKeys = new Set(
            siteDispositions().map(e => e.schemaKey),
        );
        const tableKeys = new Set(EXPRESSION_SITE_TABLE.flatMap(r => r.schemaKeys));
        expect([...tableKeys].sort()).toEqual([...censusSiteKeys].sort());
    });

    it('every site-dispositioned census key is covered by the row whose site it names', () => {
        for (const entry of siteDispositions()) {
            const row = EXPRESSION_SITE_TABLE.find(r => r.site === entry.site);
            expect({ site: entry.site, exists: !!row }).toEqual({ site: entry.site, exists: true });
            expect(row!.schemaKeys).toContain(entry.schemaKey);
        }
    });
});
