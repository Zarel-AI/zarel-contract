// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Scope profiles — one belt, N profiles, three dimensions.
 *
 * Every expression site declares what it admits along **three** dimensions, not one:
 *
 *  - **nodes** — which `ExpressionAST` shapes may appear
 *  - **operators** — which operators may appear. A SEPARATE dimension, because `%` is a `Binary`
 *    *operator*: admitting `Binary` wholesale would admit `%` at sites that have never supported it.
 *  - **roots** — which identifiers may be the base of a reference
 *
 * plus an evaluation mode, a clock flag, a reverse-aggregation placement and a context adapter.
 *
 * The profiles below are **parity with what each site accepts today**, not an opportunity to widen.
 * Widening past this table is a separate, deliberate decision.
 */

// Null semantics are declared once in `evaluation-mode.ts` and used both to
// select a profile's regime here and to implement it in the compiler.
import type { EvaluationMode } from './evaluation-mode.js';
import type { BinaryOperator, ExpressionAST } from './expression-ast.js';
import { backRefLinks } from './expression-ast.js';
import { ExpressionParseError } from './tokenizer.js';

// ============================================================================
// DIMENSIONS
// ============================================================================

/** The node types the parser can emit (8 of the AST's 13 shapes). */
export type ParserNodeType =
    | 'Literal' | 'Identifier' | 'Member' | 'Binary' | 'Unary' | 'Aggregation' | 'Call' | 'Conditional';

/** Every operator the grammar has — `-` is both binary and unary, and appears once. */
export type ExpressionOperator = BinaryOperator | 'not';

/**
 * Sentinel for "any bare identifier is admissible — it names a field of the current entity".
 * Contains a hyphen, which `IDENT` forbids, so it can never collide with a real field name.
 */
export const OWN_FIELDS = 'own-fields' as const;

/**
 * The pre-change-record root. One constant, because three sites name it (the binding
 * and event root sets here, and the checks resolution in `expression-validator`) and a
 * typo in any one of them is a silently-unresolvable reference.
 */
export const PERSISTED_BASE = 'persisted' as const;

/**
 * Which identifiers may root a reference.
 *
 * `type-scope` defers to the existing publish-time type scope (`expression-validator` /
 * `type-inference`), which already resolves own fields, `<refField>.<field>` navigation, a
 * single-record entity read by its name (`rootOf`) and collection targets against the real entity; here it holds only that a chain starts from a name, and
 * who the actor is. Restating that here would create a second source of
 * truth for one prohibition, which is exactly the failure to avoid.
 */
export type RootProfile =
    | {
        readonly kind: 'type-scope';
        /**
         * Whether `persisted.<field>` — the SAME record before the write — may root a
         * reference. Off by default, and off for a
         * `create`-only check, where there is no pre-change value: see
         * {@link profileForCheck}.
         */
        readonly persistedBase?: boolean;
        /**
         * Whether `actor.<member>` — who the write is made by, its owner identity, with the members
         * of {@link ACTOR_MEMBERS} — may root a reference. On for every check: a rule that
         * holds a value to the writer, such as "only the client's primary email writes the first
         * key", is a check over the actor, and no field of the record can say who is writing it.
         */
        readonly actorBase?: boolean;
    }
    | {
        readonly kind: 'closed';
        /** Admissible bare identifiers, or {@link OWN_FIELDS} for any field of the entity. */
        readonly bare: typeof OWN_FIELDS | ReadonlySet<string>;
        /** Admissible member bases beyond entity names — e.g. `persisted`. */
        readonly namedBases: ReadonlySet<string>;
        /**
         * The named bases whose members are a FIXED vocabulary rather than the subject's fields —
         * `actor`, whose members are {@link ACTOR_MEMBERS}. Each key is also in {@link namedBases}.
         * Empty at every site that reads no such base.
         */
        readonly fixedBases: ReadonlyMap<string, ReadonlySet<string>>;
        /**
         * What may base a member chain beyond {@link namedBases}: a field of the owning entity that reaches one
         * record (`link`: `<reference>.<field>`, the record that field points at), a single-record
         * entity read by its name (`<entity>.<field>`, its one record), both or nothing. What a base
         * IS, and whether this admits it, is `rootOf`'s and `admitsMemberRoot`'s (`expression-root.ts`).
         */
        readonly memberBases: ReadonlySet<MemberBase>;
        /** Maximum member-chain depth. `1` admits `a.b` and rejects `a.b.c`. */
        readonly maxDepth: number;
    };

/** A kind of member-chain base a closed profile may admit beyond its named bases. */
export type MemberBase = 'link' | 'single';

const NO_MEMBER_BASES: ReadonlySet<MemberBase> = new Set();
const REFERENCE_BASES: ReadonlySet<MemberBase> = new Set(['link']);
const SINGLE_BASES: ReadonlySet<MemberBase> = new Set(['single']);

export interface ScopeProfile {
    readonly site: ExpressionSite;
    readonly nodes: ReadonlySet<ParserNodeType>;
    readonly operators: ReadonlySet<ExpressionOperator>;
    readonly roots: RootProfile;
    /** Whether clock-dependent functions (`now()`/`today()`) are admissible. */
    readonly clock: boolean;
    /** Where a reverse aggregation may stand — see {@link ReverseAggregationPlacement}. */
    readonly reverseAggregation: ReverseAggregationPlacement;
    readonly mode: EvaluationMode;
    /** Which context adapter turns this site's context into an `ExecutionContext`. */
    readonly adapter: 'engine-record' | 'rule-context';
}

/**
 * Where a reverse aggregation (`<entity>@<backRef>.fn(...)`) may stand at a site.
 *
 * A reverse aggregation reads the rows of ANOTHER entity that point back at this record, and only
 * one evaluator can do that: the computed-field engine, which pushes an expression that IS one
 * aggregation down to SQL scoped by the record's id. Every other evaluation runs the in-memory
 * compiler over a context that serves forward `reference[]` collections only, so the aggregation
 * counted an empty collection — `count()` 0, the others `null` — and
 * `transfers@payee.count() > 5` as a `deny` check published clean and never fired.
 *
 * - `whole-expression` — admissible only as the ENTIRE expression, the one shape the SQL path
 *   takes. A composed one (`transfers@payee.count() > 5`) is declared as its own computed field
 *   and composed from there.
 * - `lookup` — a ROOTED reverse aggregation (`<reference>.<entity>@<back>.fn(...)`), any number
 *   of them inside a composed expression: the engine resolves each to a value BEFORE the in-memory
 *   compile and substitutes it, so the compiler never sees an aggregation. Only `checks`. A
 *   reverse aggregation with no root has no id to key on at a write and is refused.
 * - `refused` — nothing at the site can resolve one.
 */
export type ReverseAggregationPlacement = 'whole-expression' | 'lookup' | 'refused';

/** The expression sites. */
export type ExpressionSite =
    'computed' | 'checks' | 'binding.assert' | 'events.rule' | 'skill.rule' | 'mcp_tool.check'
    | 'mcp_tool.input_assert';

export const EXPRESSION_SITES: readonly ExpressionSite[] =
    ['computed', 'checks', 'binding.assert', 'events.rule', 'skill.rule', 'mcp_tool.check',
        'mcp_tool.input_assert'];

// ============================================================================
// THE DIMENSION SETS
// ============================================================================

const RICH_NODES: ReadonlySet<ParserNodeType> = new Set<ParserNodeType>([
    'Literal', 'Identifier', 'Member', 'Binary', 'Unary', 'Aggregation', 'Call', 'Conditional',
]);

/** The narrow sites admit five node types — no `Aggregation`, `Call` or `Conditional`. */
const NARROW_NODES: ReadonlySet<ParserNodeType> = new Set<ParserNodeType>([
    'Literal', 'Identifier', 'Member', 'Binary', 'Unary',
]);

const RICH_OPERATORS: ReadonlySet<ExpressionOperator> = new Set<ExpressionOperator>([
    '+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', 'and', 'or', 'not',
]);

/**
 * The narrow sites admit `+ - * /`, the comparisons and `and`/`or`. **No `%`** and **no `not`** —
 * neither has ever parsed at a rule site, and `Unary` is admitted for `-` only.
 */
const NARROW_OPERATORS: ReadonlySet<ExpressionOperator> = new Set<ExpressionOperator>([
    '+', '-', '*', '/', '==', '!=', '<', '<=', '>', '>=', 'and', 'or',
]);

const TYPE_SCOPE_ROOTS: RootProfile = { kind: 'type-scope' };

/** No named base with a fixed vocabulary: every closed site but an external tool's. */
const NO_FIXED_BASES: ReadonlyMap<string, ReadonlySet<string>> = new Map();

/**
 * Who the call is for, as an external tool reads it (ADR-0152 D5): `actor.<member>`.
 *
 * **The members are declared ONCE, here**, in the lowest layer, and `contract`'s binding sources are
 * derived from them as `actor.<member>` (`SUPPORTED_BINDING_SOURCES`), so a member added here is a
 * binding source too, and the reverse import — which would be a cycle — is never needed. On a tool
 * the actor is its OWNER IDENTITY (`ownerIdOf`): a person's `user_name`, a channel party's
 * `party:<channel>:<party_ref>`, because every party's token says `anonymous`.
 */
export const ACTOR_BASE = 'actor' as const;
export const ACTOR_MEMBERS = ['user_name', 'tenant_name'] as const;
export type ActorMember = typeof ACTOR_MEMBERS[number];

/**
 * What an entity check reads of who writes: {@link ACTOR_MEMBERS} and `name`, a person's name as they sign in
 * with it, which `user_name` no longer is (ADR-0153 Amendment 15). It is no binding source, and no tool guard reads
 * it: a value bound from it would store the name, and a check keeps nothing of it (`keptReadOf`).
 */
export const ACTOR_NAME_MEMBER = 'name' as const;
/**
 * Who acts is a condition like any other: `actor.present` is true when a person is present (false for a run, an
 * API key, any identity that cannot consent), `actor.roles` the roles the actor holds, and `actor.has_role('<role>')`
 * the one spelling the parser reads `contains(actor.roles, '<role>')` from. Checks only, never a binding source.
 */
export const ACTOR_PRESENT_MEMBER = 'present' as const;
export const ACTOR_ROLES_MEMBER = 'roles' as const;
export const ACTOR_HAS_ROLE = 'has_role' as const;
export const CHECK_ACTOR_MEMBERS = [...ACTOR_MEMBERS, ACTOR_NAME_MEMBER, ACTOR_PRESENT_MEMBER, ACTOR_ROLES_MEMBER] as const;

const ACTOR_FIXED_BASES: ReadonlyMap<string, ReadonlySet<string>> = new Map([[ACTOR_BASE, new Set<string>(ACTOR_MEMBERS)]]);

/** The checks type scope: own fields, navigation, and `actor.<member>`. */
const CHECK_ROOTS: RootProfile = { kind: 'type-scope', actorBase: true };

/** The checks type scope, additionally admitting the pre-change record. */
const CHECK_ROOTS_WITH_PERSISTED: RootProfile = { kind: 'type-scope', persistedBase: true, actorBase: true };

/**
 * `value`, `persisted.<field>`, `<reference>.<field>`. A related record is named by the reference
 * field that points at it, not by its entity, so two references to one entity are two records.
 * This profile is structural: it admits any one-hop base, and so does
 * `assertSupportedBinding`, which applies it. That the base IS a single reference field of the
 * owning entity, with the field on its target, is the reference pass's (`rootOf`, asked by
 * expression-engine), which needs the entity catalog.
 */
const BINDING_ROOTS: RootProfile = {
    kind: 'closed',
    bare: new Set(['value']),
    namedBases: new Set([PERSISTED_BASE]),
    fixedBases: NO_FIXED_BASES,
    memberBases: REFERENCE_BASES,
    maxDepth: 1,
};

/**
 * Event-condition roots, as a function of the TRIGGER.
 *
 * The whole point: `persisted.<field>` is the PRE-change value, and a create has no pre-change
 * value. One root set once served every trigger, so `persisted.x` under `record.created`
 * published cleanly and then returned false forever — the defect this stage exists to close.
 * Resolving roots WITH the trigger in hand turns that from a silent runtime non-match into a
 * publish error.
 */
const EVENT_ROOTS_WITH_PERSISTED: RootProfile = {
    kind: 'closed',
    bare: OWN_FIELDS,
    namedBases: new Set([PERSISTED_BASE]),
    fixedBases: NO_FIXED_BASES,
    memberBases: NO_MEMBER_BASES,
    maxDepth: 1,
};

const EVENT_ROOTS_NO_PERSISTED: RootProfile = {
    kind: 'closed',
    bare: OWN_FIELDS,
    namedBases: new Set(),
    fixedBases: NO_FIXED_BASES,
    memberBases: NO_MEMBER_BASES,
    maxDepth: 1,
};

/**
 * The default event profile used when no trigger is supplied — the CONSERVATIVE one.
 *
 * Defaulting to the permissive union would reintroduce exactly the bug being fixed at any call
 * site that forgot to pass a trigger. Failing closed means such a site rejects `persisted.x`
 * loudly instead of admitting it silently.
 */
const EVENT_ROOTS: RootProfile = EVENT_ROOTS_NO_PERSISTED;

/** Transition rules: `<field>` and `<reference>.<field>`, as a `binding.assert` reads one. No `persisted`. */
/**
 * The roots of a `rule_engine` capability's condition.
 *
 * The vocabulary is the flow step's `input:` map — the keys the step binds when it invokes the
 * capability — so it is not a fixed set and {@link profileForSkillRule} supplies it per capability,
 * derived from the steps that actually call it.
 *
 * The three flow roots (`state`, `trigger`, `context`) stay admissible at ONE hop, which is what
 * the compiler's strict member resolution can honour. The retired ad-hoc evaluator accepted them at
 * ARBITRARY depth by re-running the template resolver — which nothing can validate at publish, and
 * which stringified the value on the way through, so a numeric comparison silently compared text.
 * A condition needing a deeper value binds it in the step's `input:` map and reads it by name;
 * that map is where a flow already states what a condition may read.
 *
 * A single-record entity is read by its name (`credit_policy.approval_ratio`, FR-010): the policy a
 * rule holds a request to is a record, read under the flow's actor before the rules run, so a
 * threshold changes with a record write and never with a publication.
 */
const skillRuleRoots = (bare: ReadonlySet<string>): RootProfile => ({
    kind: 'closed',
    bare,
    namedBases: new Set(['state', 'trigger', 'context']),
    fixedBases: NO_FIXED_BASES,
    memberBases: SINGLE_BASES,
    maxDepth: 1,
});

/**
 * An external MCP tool's guard: `args.<name>` and `actor.<member>`, one hop, and nothing else. A
 * tool call has no record and no entity, so there is no bare field and no `<entity>.<field>`; the
 * call's arguments and who it is for are the whole world the guard reads. The contract declares the
 * arguments (`allowed_tools[].inputs`), and the site table hands them to the validator as the
 * expression's subject, so `args.<name>` is resolved and typed at publish exactly as a field is; for
 * a `reference` input it is the value sent, never the record's id (ADR-0152 D5).
 */
export const MCP_ARGS_BASE = 'args' as const;

const MCP_TOOL_CHECK_ROOTS: RootProfile = {
    kind: 'closed',
    bare: new Set(),
    namedBases: new Set([MCP_ARGS_BASE, ACTOR_BASE]),
    fixedBases: ACTOR_FIXED_BASES,
    memberBases: NO_MEMBER_BASES,
    maxDepth: 1,
};

/**
 * An external tool input's `binding.assert` (ADR-0152 D5): `value`, the argument the model proposed;
 * `actor.<member>`; and `<referenceInput>.<field>`, a field of the record a `reference` input of the
 * same tool names, read under the actor's own read scope. The tool's declared inputs stand in for an
 * entity's fields, so a reference input is a `referenceField` base exactly as an entity's
 * `binding.assert` reads `<reference>.<field>`. No `persisted`: a call has no prior state.
 */
const MCP_TOOL_INPUT_ASSERT_ROOTS: RootProfile = {
    kind: 'closed',
    bare: new Set(['value']),
    namedBases: new Set([ACTOR_BASE]),
    fixedBases: ACTOR_FIXED_BASES,
    memberBases: REFERENCE_BASES,
    maxDepth: 1,
};

// ============================================================================
// THE REGISTRY
// ============================================================================

const PROFILES: Readonly<Record<ExpressionSite, ScopeProfile>> = Object.freeze({
    computed: {
        site: 'computed',
        nodes: RICH_NODES,
        operators: RICH_OPERATORS,
        roots: TYPE_SCOPE_ROOTS,
        clock: false,
        reverseAggregation: 'whole-expression',
        mode: 'engine',
        adapter: 'engine-record',
    },
    checks: {
        site: 'checks',
        nodes: RICH_NODES,
        operators: RICH_OPERATORS,
        roots: CHECK_ROOTS,
        clock: true,
        reverseAggregation: 'lookup',
        mode: 'engine',
        adapter: 'engine-record',
    },
    'binding.assert': {
        site: 'binding.assert',
        nodes: NARROW_NODES,
        operators: NARROW_OPERATORS,
        roots: BINDING_ROOTS,
        clock: false,
        reverseAggregation: 'refused',
        mode: 'fail-closed',
        adapter: 'rule-context',
    },
    'events.rule': {
        site: 'events.rule',
        nodes: NARROW_NODES,
        operators: NARROW_OPERATORS,
        roots: EVENT_ROOTS,
        clock: false,
        reverseAggregation: 'refused',
        mode: 'fail-closed',
        adapter: 'rule-context',
    },
    // The registry entry carries an EMPTY vocabulary on purpose: a `rule_engine` condition's roots
    // are its calling step's input keys, so every real use goes through `profileForSkillRule`. A
    // caller that reaches for the bare entry gets a profile that resolves nothing, which is the
    // safe direction.
    'skill.rule': {
        site: 'skill.rule',
        nodes: NARROW_NODES,
        operators: NARROW_OPERATORS,
        roots: skillRuleRoots(new Set()),
        clock: false,
        reverseAggregation: 'refused',
        mode: 'fail-closed',
        adapter: 'rule-context',
    },
    'mcp_tool.check': {
        site: 'mcp_tool.check',
        nodes: NARROW_NODES,
        operators: NARROW_OPERATORS,
        roots: MCP_TOOL_CHECK_ROOTS,
        clock: false,
        reverseAggregation: 'refused',
        mode: 'fail-closed',
        adapter: 'rule-context',
    },
    'mcp_tool.input_assert': {
        site: 'mcp_tool.input_assert',
        nodes: NARROW_NODES,
        operators: NARROW_OPERATORS,
        roots: MCP_TOOL_INPUT_ASSERT_ROOTS,
        clock: false,
        reverseAggregation: 'refused',
        mode: 'fail-closed',
        adapter: 'rule-context',
    },
});

/**
 * **Fail-LOUD coupling.** A site added to {@link EXPRESSION_SITES} without a profile would
 * otherwise fall through to `undefined` and default permissive at the one place that is supposed to
 * be restrictive. This throws at MODULE LOAD (the call below), in the shape `CONDITION_KEY_SHAPES`
 * already uses in `authorization-conditions.ts`, so the failure is a startup crash rather than a
 * silent widening discovered in production. Exported so the fitness test runs THIS check over a
 * doctored registry, never a copy of it.
 */
export function assertEverySiteProfiled(
    sites: readonly ExpressionSite[],
    profiles: Readonly<Partial<Record<ExpressionSite, Pick<ScopeProfile, 'nodes' | 'operators'>>>>,
): void {
    for (const site of sites) {
        const profile = Object.prototype.hasOwnProperty.call(profiles, site) ? profiles[site] : undefined;
        if (profile === undefined) {
            throw new Error(
                `scope-profile: expression site '${site}' has no ScopeProfile entry — declare its `
                + 'admissible nodes, operators and roots',
            );
        }
        if (profile.nodes.size === 0 || profile.operators.size === 0) {
            throw new Error(
                `scope-profile: expression site '${site}' declares an empty node or operator set — a `
                + 'profile that admits nothing is a declaration bug, not a restriction',
            );
        }
    }
}

assertEverySiteProfiled(EXPRESSION_SITES, PROFILES);

/**
 * The event triggers a rule may bind. `system.event` is not a record/state trigger like the
 * others; it is included here because `events.rules[]` does
 * admit it and its condition is evaluated over the event PAYLOAD, which likewise has no
 * pre-change value.
 */
export type EventTrigger =
    | 'record.created' | 'record.updated' | 'record.deleted' | 'record.due' | 'state.transitioned' | 'approval.requested'
    | 'approval.expired' | 'system.event';

export const EVENT_TRIGGERS: readonly EventTrigger[] = [
    'record.created', 'record.updated', 'record.deleted', 'record.due', 'state.transitioned', 'approval.requested',
    'approval.expired', 'system.event',
];

/**
 * Which triggers can resolve `persisted.<field>`.
 *
 * - `record.created` — no prior value exists. **This is the defect the trigger split closes.**
 * - `record.updated` — the pre-update value.
 * - `record.deleted` — the last snapshot (bare and `persisted` are the same record).
 * - `record.due` — the record as it stands at `field + offset`: nothing wrote it, so there is
 *   no pre-change value, and a `persisted.<field>` would read nothing forever.
 * - `state.transitioned` — the pre-transition value. `from`/`to` are TRIGGER-SHAPING, matched by
 *   the trigger layer, and are deliberately NOT condition identifiers.
 * - `approval.requested`, `approval.expired` — take no condition at all (refused at publish), so
 *   nothing to resolve.
 * - `system.event` — the condition is over an event payload; there is no record, prior or current.
 */
const TRIGGERS_WITH_PERSISTED: ReadonlySet<EventTrigger> =
    new Set<EventTrigger>(['record.updated', 'record.deleted', 'state.transitioned']);

/** The event-condition profile for a specific trigger. */
/**
 * The `skill.rule` profile for ONE `rule_engine` capability, given the vocabulary its callers bind.
 *
 * `inputKeys` is derived from the flow steps that invoke the capability, never authored: the
 * capability declares no input schema, so the only statement of what a condition may read is the
 * `input:` map at the call site. A capability nothing invokes gets an empty vocabulary and every
 * bare reference in it is unresolvable — which is the correct answer for a rule that can never run.
 */
export function profileForSkillRule(inputKeys: ReadonlySet<string>): ScopeProfile {
    return { ...PROFILES['skill.rule'], roots: skillRuleRoots(inputKeys) };
}

export function profileForEventTrigger(trigger: EventTrigger): ScopeProfile {
    const base = PROFILES['events.rule'];
    return {
        ...base,
        roots: TRIGGERS_WITH_PERSISTED.has(trigger)
            ? EVENT_ROOTS_WITH_PERSISTED
            : EVENT_ROOTS_NO_PERSISTED,
    };
}

/**
 * The `checks` profile for one check, as a function of the verbs it runs on.
 *
 * Exactly the `profileForEventTrigger` reasoning, for the same reason: `persisted.<field>`
 * is the PRE-change value, and a create has none. One root set once served every
 * event trigger, so `persisted.x` under `record.created` published cleanly and then
 * returned false forever — a guard that silently never fires. A `create`-only check has
 * the identical hazard, so resolving roots WITH the verbs in hand turns it into a publish
 * error instead. A check that runs on create AND update keeps `persisted` (it is
 * meaningful on the update leg); it is only the create-ONLY check that cannot have it.
 */
export function profileForCheck(on: ReadonlyArray<string>): ScopeProfile {
    const base = PROFILES.checks;
    const createOnly = on.length > 0 && on.every((verb) => verb === 'create');
    return createOnly ? base : { ...base, roots: CHECK_ROOTS_WITH_PERSISTED };
}

/**
 * The profile of a condition a check holds over ROWS rather than over the written record — a window
 * limit's or an exclusion's `where`, a limit's `max`, a unique `where`: {@link profileForCheck}'s, with no
 * lookup. A lookup is rooted at a reference of the written record, and those conditions are
 * evaluated for another row, or as SQL over many, where no record is being written.
 */
export function profileForCheckedRows(on: ReadonlyArray<string>): ScopeProfile {
    return { ...profileForCheck(on), reverseAggregation: 'refused' };
}

/** Whether a trigger can resolve `persisted.<field>` at all. */
export function triggerResolvesPersisted(trigger: EventTrigger): boolean {
    return TRIGGERS_WITH_PERSISTED.has(trigger);
}

/** The profile for a site. Total over {@link ExpressionSite} by the module-load check above. */
export function profileFor(site: ExpressionSite): ScopeProfile {
    return PROFILES[site];
}

// ============================================================================
// THE BELT
// ============================================================================

/**
 * Assert an AST is within a site's profile, across all three dimensions.
 *
 * Generalises the identifier-only check `assertSupportedBinding` performed: that one flattened
 * member chains to dotted strings and checked the root, but said nothing about node type or
 * operator — so `a % b` or a `Conditional` reached a rule site's evaluator and failed there rather
 * than at publish.
 *
 * @param where a human-readable site label (`orders.total`), prefixed onto every message.
 */
export function assertExpressionScope(ast: ExpressionAST, profile: ScopeProfile, where?: string): void {
    const prefix = where ? `${where}: ` : '';
    const fail = (message: string): never => {
        throw new ExpressionParseError(`${prefix}${message}`);
    };

    const admits = (nodes: ReadonlySet<ParserNodeType>): string => [...nodes].join(', ');

    const walk = (node: ExpressionAST, insideAggregation = false): void => {
        // The five temporal shapes are never parser output — reaching one means the belt was
        // applied after the type-directed rewrite, which is a wiring bug worth naming.
        if (node.type === 'DateLiteral' || node.type === 'DatetimeLiteral' || node.type === 'TimeLiteral'
            || node.type === 'PeriodLiteral' || node.type === 'CalendarOp') {
            return fail(
                `'${node.type}' is produced by the temporal rewrite, not the parser — the scope `
                + 'belt must run on parser output',
            );
        }

        if (!profile.nodes.has(node.type)) {
            fail(
                `'${node.type}' is not allowed at '${profile.site}'; this site admits `
                + `${admits(profile.nodes)}`,
            );
        }

        switch (node.type) {
        case 'Binary':
            if (!profile.operators.has(node.operator)) {
                fail(`operator '${node.operator}' is not allowed at '${profile.site}'`);
            }
            walk(node.left, insideAggregation);
            walk(node.right, insideAggregation);
            return;
        case 'Unary':
            if (!profile.operators.has(node.operator)) {
                fail(`operator '${node.operator}' is not allowed at '${profile.site}'`);
            }
            walk(node.operand, insideAggregation);
            return;
        case 'Call':
            for (const arg of node.args) walk(arg, insideAggregation);
            return;
        case 'Conditional':
            walk(node.test, insideAggregation);
            walk(node.consequent, insideAggregation);
            walk(node.alternate, insideAggregation);
            return;
        case 'Aggregation':
            if (node.backRef !== undefined) checkReverseAggregation(node, node === ast, profile, fail, insideAggregation);
            if (node.expression) walk(node.expression, true);
            if (node.filter) walk(node.filter, true);
            return;
        case 'Identifier':
            checkBareRoot(node.name, profile, fail);
            return;
        case 'Member':
            checkMemberRoot(node, profile, fail);
            return;
        case 'Literal':
            return;
        }
    };

    walk(ast);
}

function checkReverseAggregation(
    node: Extract<ExpressionAST, { type: 'Aggregation' }>,
    isWholeExpression: boolean,
    profile: ScopeProfile,
    fail: (message: string) => never,
    insideAggregation: boolean,
): void {
    const placement = profile.reverseAggregation;
    // A lookup is resolved to a value before the check compiles, at the expression's own level: inside another
    // aggregation's value or filter nothing would resolve it, and it would read the aggregated row's record.
    if (node.via !== undefined && insideAggregation) {
        fail(
            `lookup '${node.via}.${node.collection}@${node.backRef ?? ''}.${node.fn}(...)' cannot stand inside another aggregation at `
            + `'${profile.site}': it is read once for the written record, so state it beside the aggregation`,
        );
    }
    if (node.via !== undefined && placement !== 'lookup') {
        fail(
            `lookup '${node.via}.${node.collection}@${node.backRef ?? ''}.${node.fn}(...)' is not allowed at `
            + `'${profile.site}': only an entity's checks read another entity's rows through a reference of the `
            + 'written record',
        );
    }
    if (placement === 'lookup') {
        if (node.via !== undefined) return;
        fail(
            `reverse aggregation '${node.collection}@${node.backRef ?? ''}.${node.fn}(...)' has no root at '${profile.site}': `
            + 'a write names no id for the rows to point at. Root it at a reference of the written record: '
            + `'<reference>.${node.collection}@${node.backRef ?? ''}.${node.fn}(...)', or declare it as a computed `
            + `field on ${holderOf(node)} and read that field here`,
        );
    }
    if (placement === 'whole-expression' && isWholeExpression) return;
    const args = node.expression !== undefined || node.filter !== undefined ? '...' : '';
    const text = `${node.collection}@${node.backRef ?? ''}.${node.fn}(${args})`;
    if (placement === 'refused') {
        fail(
            `reverse aggregation '${text}' is not allowed at '${profile.site}': nothing here can read `
            + `the '${node.collection}' rows that point back at this record, so it would aggregate an `
            + `empty collection. Declare it as a computed field whose whole expression is '${text}' `
            + `on ${holderOf(node)}, and read that field `
            + 'here — directly on that entity, or through a reference to it',
        );
    }
    fail(
        `reverse aggregation '${text}' must be the whole expression at '${profile.site}': it is `
        + 'evaluated as one SQL aggregate. Declare it as its own computed field and use that field '
        + 'here',
    );
}

function checkBareRoot(
    name: string,
    profile: ScopeProfile,
    fail: (message: string) => never,
): void {
    const roots = profile.roots;
    if (roots.kind === 'type-scope') return;
    if (roots.bare === OWN_FIELDS) return;
    if (roots.bare.has(name)) return;
    fail(
        `identifier '${name}' is not allowed at '${profile.site}'; use `
        + `${describeRoots(roots)}`,
    );
}

function checkMemberRoot(
    node: Extract<ExpressionAST, { type: 'Member' }>,
    profile: ScopeProfile,
    fail: (message: string) => never,
): void {
    const roots = profile.roots;
    const path: string[] = [node.property];
    let current: ExpressionAST = node.object;
    while (current.type === 'Member') {
        path.unshift(current.property);
        current = current.object;
    }
    // At every site: nothing declares what a computed value holds, and the one read it could be, a
    // value's member, is written on each branch that names it (`c ? a.place.city : b.place.city`).
    if (current.type !== 'Identifier') {
        fail(
            `a member chain at '${profile.site}' must start from a name, not a `
            + `${current.type} expression`,
        );
        return;
    }
    const base = current.name;
    if (roots.kind === 'type-scope') {
        if (base === ACTOR_BASE) checkTypeScopeActor(path, roots, profile, fail);
        return;
    }

    const dotted = [base, ...path].join('.');

    if (path.length > roots.maxDepth) {
        fail(
            `identifier '${dotted}' has too many segments for '${profile.site}'; use `
            + `${describeRoots(roots)}`,
        );
    }
    // A bare-root-only name (`value`) is a scalar — it has no fields.
    if (roots.bare !== OWN_FIELDS && roots.bare.has(base) && !roots.namedBases.has(base)) {
        fail(`'${base}' is a scalar and has no fields ('${dotted}')`);
    }
    const fixed = roots.fixedBases.get(base);
    if (fixed !== undefined && path.length > 0 && !fixed.has(path[0] as string)) {
        fail(`'${base}' has no member '${path[0] as string}' at '${profile.site}'; it has ${[...fixed].map((m) => `'${base}.${m}'`).join(', ')}`);
    }
    if (roots.namedBases.has(base)) return;
    if (roots.memberBases.size > 0) return;

    fail(`identifier '${dotted}' is not allowed at '${profile.site}'; use ${describeRoots(roots)}`);
}

/**
 * `actor.<member>` at a type-scope site: one hop, onto a member {@link ACTOR_MEMBERS}
 * declares. A deeper chain reads nothing — the actor's members are strings — so it is refused rather
 * than published to read `null` forever. `actor` is a reserved word, so no field shadows the base.
 */
function checkTypeScopeActor(
    path: readonly string[],
    roots: Extract<RootProfile, { kind: 'type-scope' }>,
    profile: ScopeProfile,
    fail: (message: string) => never,
): void {
    const dotted = [ACTOR_BASE, ...path].join('.');
    if (roots.actorBase !== true) {
        fail(`identifier '${dotted}' is not allowed at '${profile.site}': '${ACTOR_BASE}' is not a root here`);
    }
    if (path.length !== 1 || !(CHECK_ACTOR_MEMBERS as ReadonlyArray<string>).includes(path[0] as string)) {
        fail(`'${dotted}' is not a member of '${ACTOR_BASE}' at '${profile.site}'; it has ${CHECK_ACTOR_MEMBERS.map((m) => `'${ACTOR_BASE}.${m}'`).join(', ')}`);
    }
}

function describeRoots(roots: Extract<RootProfile, { kind: 'closed' }>): string {
    const parts: string[] = [];
    if (roots.bare === OWN_FIELDS) parts.push('\'<field>\'');
    else for (const b of roots.bare) parts.push(`'${b}'`);
    for (const n of roots.namedBases) {
        const fixed = roots.fixedBases.get(n);
        if (fixed === undefined) parts.push(`'${n}.<field>'`);
        else for (const m of fixed) parts.push(`'${n}.${m}'`);
    }
    if (roots.memberBases.has('link')) parts.push('\'<reference>.<field>\'');
    if (roots.memberBases.has('single')) parts.push('\'<single-record entity>.<field>\'');
    return parts.join(', ');
}

/** The entity that holds the computed field a misplaced reverse aggregation is declared as: where its path ends. */
function holderOf(node: { readonly collection: string; readonly backRef?: string }): string {
    const path = node.backRef ?? '';
    return backRefLinks(path).length === 1
        ? `the entity '${node.collection}.${path}' references`
        : `the entity the path '${node.collection}@${path}' ends at`;
}
