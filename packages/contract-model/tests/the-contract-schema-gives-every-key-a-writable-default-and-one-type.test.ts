// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The contract language's two standing rules, held over the zod schema itself:
 *
 *  1. A default is one of the values a contract can write, and the expected one. An absent key may never produce
 *     a behaviour no writable value expresses. This test judges what a schema can show: an OPTIONAL key with no
 *     `.default(...)` must be declared here as a kind whose absence is its own meaning (EXCEPTIONS), and a
 *     `.default(...)` must parse as a value of its own key. That the value is the EXPECTED one is a judgement no
 *     schema carries, so a default known to be wider than the expected one is listed in PENDING until it is fixed.
 *  2. Each key has one type. A union of differently-shaped members (a scalar or a block, blocks told apart by
 *     which keys appear) is refused unless it carries a named discriminator, or is declared here with its reason.
 *
 * PENDING is the census of the change list: every entry is a change not yet delivered and carries its change number.
 * A pending entry that no longer fires FAILS the test, so a change that lands deletes its entry and the list only
 * shrinks. The test is the seam: nothing new enters the language without a declared default or a declared reason.
 */
import { z } from 'zod';
import { SystemContractSchema } from '../src/parser/contract-schema.js';

interface Finding { readonly rule: 'absent-key' | 'default' | 'union'; readonly path: string; readonly detail: string }

/** `$.a|3.b` (union member index) is `$.a.b` for a declaration; the tail of a repeated constraint tree collapses. */
const normal = (path: string): string => path.replace(/\|\d+/g, '');

const findings = new Map<string, Finding>();
const seenObjects = new Set<unknown>();
const seenLazies = new Set<unknown>();
type Def = { type: string; innerType?: z.ZodType; shape?: Record<string, z.ZodType>; options?: z.ZodType[]; discriminator?: string; element?: z.ZodType; valueType?: z.ZodType; in?: z.ZodType; getter?: () => z.ZodType; left?: z.ZodType; right?: z.ZodType; defaultValue?: unknown };
const defOf = (s: z.ZodType): Def => (s as unknown as { _zod: { def: Def } })._zod.def;

/** Defaults known to be wider than the expected one (the judgement no schema carries): path to the value it holds. */
const WIDE_DEFAULTS: Record<string, unknown> = {};

function record(f: Finding): void { findings.set(`${f.rule} ${normal(f.path)}`, { ...f, path: normal(f.path) }); }

/** The kind a union member has: a scalar, or a block (object/record), or a list. */
function shapeOf(s: z.ZodType): string {
    const d = defOf(s);
    if (d.type === 'object' || d.type === 'record') return 'block';
    if (d.type === 'array') return 'list';
    if (d.type === 'pipe') return shapeOf(d.in as z.ZodType);
    if (d.type === 'optional' || d.type === 'default' || d.type === 'nullable') return shapeOf(d.innerType as z.ZodType);
    if (d.type === 'number' || d.type === 'int' || d.type === 'boolean') return d.type === 'boolean' ? 'boolean' : 'number';
    if (d.type === 'literal' || d.type === 'enum' || d.type === 'string') return 'string';
    return 'scalar';
}

function walk(schema: z.ZodType, path: string, ctx: { optional: boolean; hasDefault: boolean }): void {
    const d = defOf(schema);
    switch (d.type) {
    case 'optional':
        if (!ctx.hasDefault) record({ rule: 'absent-key', path, detail: 'optional with no declared default' });
        return walk(d.innerType as z.ZodType, path, { optional: true, hasDefault: ctx.hasDefault });
    case 'default':
    case 'prefault': {
        const inner = d.innerType as z.ZodType;
        const value = d.defaultValue;
        const wide = WIDE_DEFAULTS[normal(path)];
        if (wide !== undefined && JSON.stringify(wide) === JSON.stringify(value)) record({ rule: 'default', path, detail: `default ${JSON.stringify(value)} is wider than the expected one` });
        if (!inner.safeParse(value).success) record({ rule: 'default', path, detail: `default ${JSON.stringify(value)} is not a value of its own key` });
        return walk(inner, path, { optional: ctx.optional, hasDefault: true });
    }
    case 'nullable': case 'readonly': case 'catch': case 'nonoptional':
        return walk(d.innerType as z.ZodType, path, ctx);
    case 'pipe': return walk(d.in as z.ZodType, path, ctx);
    case 'lazy': {
        if (seenLazies.has(d)) return;
        seenLazies.add(d);
        return walk((d.getter as () => z.ZodType)(), path, ctx);
    }
    case 'array': return walk(d.element as z.ZodType, `${path}[]`, { optional: false, hasDefault: false });
    case 'record': return walk(d.valueType as z.ZodType, `${path}{}`, { optional: false, hasDefault: false });
    case 'intersection':
        walk(d.left as z.ZodType, path, { optional: false, hasDefault: false });
        return walk(d.right as z.ZodType, path, { optional: false, hasDefault: false });
    case 'union': {
        const members = d.options as z.ZodType[];
        const shapes = new Set(members.map(shapeOf));
        const objects = members.filter(m => shapeOf(m) === 'block').length;
        if (d.discriminator === undefined && (shapes.size > 1 || objects > 1)) {
            record({ rule: 'union', path, detail: `${shapes.size > 1 ? [...shapes].join(' or ') : 'blocks told apart by their keys'}, no named discriminator` });
        }
        members.forEach((m, i) => walk(m, `${path}|${i}`, { optional: false, hasDefault: false }));
        return;
    }
    case 'object': {
        if (seenObjects.has(schema)) return;
        seenObjects.add(schema);
        for (const [key, sub] of Object.entries(d.shape ?? {})) walk(sub, `${path}.${key}`, { optional: false, hasDefault: false });
        return;
    }
    default: return;
    }
}

walk(SystemContractSchema, '$', { optional: false, hasDefault: false });

// ---------------------------------------------------------------------------------------------------------
// What an absent optional key may mean, by KIND. Each is a declared reason; a key matches by its path.
// ---------------------------------------------------------------------------------------------------------
interface Kind { readonly kind: string; readonly reason: string; readonly match: RegExp }
const EXCEPTIONS: readonly Kind[] = [
    { kind: 'filter', reason: 'absence is "no filter": the rule, event or grant applies to everything the filter would have narrowed (as `required: false` does)',
        match: /\.(when|conditions|condition|actor_is|verb|from|to|flow|schedule|channel|where|window|calendar|link_by_verified_email|within|scope)$|^\$\.events\.rules\[\]\.(field|fields)$/ },
    { kind: 'constraint', reason: 'a constraint that is not written constrains nothing: absence is "unconstrained", which is the value the key would hold',
        match: /\.constraints(\.|$)|\.constraints\[\]/ },
    { kind: 'annotation', reason: 'prose, a label, a link or a hint addressed to a reader or to the model: absence declares nothing and changes no behaviour',
        match: /\.(description|persona|instructions|instruction|tool_hints|when_to_use|when_not_to_use|prerequisites|semantic_triggers|branding|logo_url|accent_color|terms_url|privacy_url|example|version|domain|name|display_field|details|context_data|expression|position|off_topic_instruction|config|fallback|output_key|send|url|target|format)$|^\$\.metadata$|\.tool_hints$/ },
    { kind: 'section', reason: 'a root section or a list the contract may leave out: absence is the same as declaring none of it (an empty list or no block)',
        match: /^\$\.(roles|entities|authorization|llm|embeddings|payments|treatment|channels|mcp_servers|quotas|identity|actions|schemas|capabilities|flows|constraints|events|schedules)$|\.(templates|variables|upstreams|recovery|rules|profiles|rails|coercion|safety|checks|preconditions|inputs|outputs|resolve_roles|options|options_from|references|depends_on|applies_to_none|caps|on_completion|default_sort|sync|records|compute|retry|effects|opens|transitions|set|lines|amount|scopes|fields|locales|schemas|capability|action|intent|output_schema|on_low_confidence|on_failure|default|binding)$/ },
    { kind: 'kind-payload', reason: 'the block a named `kind` owns (`kind: limit` holds `limit:`): present exactly when its kind is named and refused beside any other, so absence is the other kinds, never a hidden behaviour',
        match: /^\$\.entities\[\]\.checks\[\]\.(limit|exclusive)$/ },
    { kind: 'inheritance', reason: 'absence means "the base\'s value": a profile, a service or a schedule reads what the level above declares, and that value is one a contract can write',
        match: /^\$\.treatment\.(drift_detection|style|format|output|locale)$|^\$\.treatment\.profiles\[\]\.|\.confidence_threshold$|^\$\.treatment\.style\.(greeting|signature|emojis)$|^\$\.schedules\[\]\.timezone$|\.(tone|verbosity|max_length|type|envelope|strategy|description|hard_refusals|embedding_service|forbid_text_body|enforce_machine_format|enforce_email_envelope|require_structured_for_machine_audience)$/ },
    { kind: 'flag', reason: 'a boolean refinement whose absence is `false`, a value one can write (`required: false`, `personal: false`)',
        match: /\.(required|personal|auto_assign|assumable|data_subject|single|expose_as_mcp_tool|requires_reason|non_negative|unique_items|unique)$/ },
    { kind: 'role-silent-bound', reason: 'a per-role bound a role may leave unsaid: the roles of an actor resolve by MAX over the roles that DECLARE it, so a role that says nothing contributes nothing (a materialised default would win the MAX over a tighter declaration), and when no role declares it the platform default applies, which is a value one can write (max_chained_actions_per_turn 1; composite_write 5 / 200 / 5000) and is documented beside the key',
        match: /^\$\.quotas\[\]\.(max_chained_actions_per_turn|composite_write(\.max_depth|\.max_records|\.max_duration_ms)?)$/ },
    { kind: 'no-expected-value', reason: 'a tenant has no expected zone: any default (UTC) would read a shop\'s wall-clock hours in a zone nobody declared, so absence is declared-none and every feature that reads a zone (schedules, hours, calendar limits) is refused at publish naming the key; the safe default is none, and the zone is written',
        match: /^\$\.timezone$/ },
    { kind: 'refinement', reason: 'a dispatch-time refinement of a declared block: absence is the block\'s own documented base case, and every value is writable',
        match: /\.(approved_by|approvers|approval_timeout_seconds|approval_reminder_seconds|after|timeout_seconds|as|as_role|modality|audience|category|transport|subject_field|writes|on_error|applies_to)$|^\$\.entities\[\]\.records\.writer$/ },
];

// ---------------------------------------------------------------------------------------------------------
// PENDING — the change list. Each entry fires today; the change that lands deletes it.
// ---------------------------------------------------------------------------------------------------------
interface Pending { readonly change: number; readonly rule: Finding['rule']; readonly path: string; readonly why: string }
const PENDING: readonly Pending[] = [
];

/** A union whose members are told apart by something other than a key of the block, declared with its reason. */
const UNION_EXCEPTIONS: Readonly<Record<string, string>> = {
    '$.entities[].fields[].transitions[].opens.outcomes{}.set[].value': 'a JSON scalar: the key is one type, "a value", and the field it sets judges which scalar is valid',
    '$.entities[].fields[].constraints': 'one block per field type: the field\'s own `type` (a sibling key) selects the member, and the parser refuses a block that does not match it',
    '$.schemas[].fields[].constraints': 'one block per field type: the field\'s own `type` (a sibling key) selects the member, and the parser refuses a block that does not match it',
};
const exceptionOf = (f: Finding): Kind | undefined => {
    if (f.rule === 'union') { const reason = UNION_EXCEPTIONS[f.path]; return reason === undefined ? undefined : { kind: 'union', reason, match: /./ }; }
    return f.rule === 'absent-key' ? EXCEPTIONS.find(k => k.match.test(f.path)) : undefined;
};
const pendingOf = (f: Finding): Pending | undefined => PENDING.find(p => p.rule === f.rule && p.path === f.path);

describe('the contract schema gives every key a writable default and one type', () => {
    const all = [...findings.values()];

    it('walked the whole language', () => {
        expect(all.length).toBeGreaterThan(100);
    });

    it('has no optional key, default or union outside a declared exception or the pending list', () => {
        const undeclared = all.filter(f => exceptionOf(f) === undefined && pendingOf(f) === undefined)
            .map(f => `${f.rule} ${f.path}: ${f.detail}`);
        expect(undeclared).toEqual([]);
    });

    it('holds no pending entry for a key the schema no longer fires on (a landed change deletes its entry)', () => {
        const fired = new Set(all.map(f => `${f.rule} ${f.path}`));
        const stale = PENDING.filter(p => !fired.has(`${p.rule} ${p.path}`)).map(p => `change ${p.change}: ${p.rule} ${p.path}`);
        expect(stale).toEqual([]);
    });

    it('declares every exception with a reason', () => {
        for (const k of EXCEPTIONS) expect(k.reason.length).toBeGreaterThan(20);
        for (const reason of Object.values(UNION_EXCEPTIONS)) expect(reason.length).toBeGreaterThan(20);
    });
});
