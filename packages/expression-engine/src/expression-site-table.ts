// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The expression-site table.
 *
 * One row per {@link ExpressionSite}, describing how to LOCATE that site's expressions in a contract
 * document and what each is evaluated against. It is the only new structure site validation adds,
 * and it is DATA, not logic: it makes "every expression-bearing schema key is covered" a property a
 * gate can assert mechanically (join on `schemaKeys`) instead of a claim re-audited by hand
 * whenever the schema grows.
 *
 * `schemaKeys` is the census join key. It is a LIST, not a single key, because one site can span
 * more than one schema key: `checks` covers both the check predicate (`entity.checks[].expression`)
 * and the check's detail expressions (`entity.checks[].details`), which record-service compiles and
 * evaluates just like the predicate.
 */

import type { AuthorizationConfig } from '@zarel-ai/contract-model/authoring/schemas';
import type { CalendarPeriod } from '@zarel-ai/core';
import { uniqueWhereOf } from '@zarel-ai/contract-model/field-types';
import { checkVerbsOf } from '@zarel-ai/contract-model/authoring/schemas';
import type { CheckTrigger } from '@zarel-ai/contract-model/authoring/schemas';
import type { EventTrigger, ExpressionSite, ScopeProfile } from '@zarel-ai/expression-core';
import { profileFor, profileForEventTrigger, profileForCheck, profileForCheckedRows, profileForSkillRule } from '@zarel-ai/expression-core';

// ============================================================================
// CONTRACT DOCUMENT — the minimal structural view `locate` reads
// ============================================================================
// The parsed `SystemContract` (parser output) satisfies this structurally; typing against a minimal
// interface keeps the table decoupled from the full parser-inferred type and makes each `locate`
// unit-testable with a plain object.

interface DocField {
    readonly name: string;
    /** A reference field's own display field (ADR-0134), and the entity it names. */
    readonly display_field?: string;
    readonly references?: string;
    // `binding` is a discriminated union in the schema (`{ bind } | { assert } | { immutable_after_set }`);
    // the index signature keeps the OTHER arms structurally assignable while typing `assert` for the
    // one arm this site reads.
    readonly binding?: { readonly assert?: string; readonly [key: string]: unknown };
    readonly compute?: { readonly expression: string };
    /** `unique: { where }` declares the condition a record holds to claim its value. */
    readonly constraints?: unknown;
}

/** A window limit's declaration: judged whole by `windowLimitErrors`. */
export interface DocWindowLimit {
    readonly over: string;
    readonly aggregate: string;
    readonly where?: string;
    readonly window?: string;
    readonly calendar?: CalendarPeriod;
    readonly max: string;
}

/** An exclusion's declaration: judged whole by `exclusiveErrors`. */
export interface DocExclusion {
    readonly over: string;
    readonly from: string;
    readonly to: string;
    readonly where?: string;
    /** The hours the interval lies within: judged by `exclusionHoursFaults`. */
    readonly within?: {
        readonly entity: string;
        readonly match: ReadonlyArray<{ readonly field: string; readonly is: string }>;
        readonly from: string;
        readonly to: string;
    };
}

/** A check is a guard expression, a window limit or an exclusion: one of them, never two. */
export type DocCheck = {
    readonly name: string;
    readonly details?: ReadonlyArray<{ readonly label: string; readonly expression: string }>;
    /**
     * What fires the check, read as the verbs it runs on (`checkVerbsOf`) — read because it DECIDES the root vocabulary:
     * a `create`-only check has no pre-change record, so `persisted.<field>` must
     * not resolve there.
     */
    readonly on: ReadonlyArray<CheckTrigger>;
} & (
    | { readonly expression: string; readonly limit?: undefined; readonly exclusive?: undefined }
    | { readonly expression?: undefined; readonly limit: DocWindowLimit; readonly exclusive?: undefined }
    | { readonly expression?: undefined; readonly limit?: undefined; readonly exclusive: DocExclusion }
);

interface DocEntity {
    readonly name: string;
    /** The field a record of this entity is labelled and found by (ADR-0134). */
    readonly display_field?: string;
    readonly fields: ReadonlyArray<DocField>;
    readonly checks?: ReadonlyArray<DocCheck>;
}

interface DocEventRule {
    readonly on: string;
    readonly name: string;
    readonly entity?: string;
    readonly condition?: string;
}

/**
 * The minimal view of one capability. `config` is `unknown` and narrowed at the one place that
 * reads it: the capability schema is a discriminated union whose arms carry unrelated `config`
 * shapes, and a structural type naming only the `rule_engine` arm's keys is a WEAK type — every
 * other arm has no property in common with it, so the whole document stops being assignable and
 * the public `contract-validate` package fails to compile. Measured, not guessed.
 */
interface DocCapability {
    readonly type: string;
    readonly name: string;
    readonly config?: unknown;
}

interface RuleEngineConfig {
    readonly rules?: ReadonlyArray<{ readonly condition: string }>;
}

const ruleEngineConfig = (config: unknown): RuleEngineConfig =>
    (typeof config === 'object' && config !== null ? config as RuleEngineConfig : {});

interface DocFlowStep {
    readonly capability?: string;
    readonly input: Readonly<Record<string, unknown>>;
}

/** The minimal view of one external MCP server: its tools' declared arguments and guards. */
interface DocMcpInput {
    readonly name: string;
    readonly type: string;
    readonly references?: string;
    readonly send?: string;
    readonly binding?: { readonly assert?: string } | { readonly bind: string };
}

interface DocMcpServer {
    readonly namespace: string;
    readonly allowed_tools: ReadonlyArray<{
        readonly name: string;
        readonly inputs?: ReadonlyArray<DocMcpInput>;
        readonly checks?: ReadonlyArray<{ readonly name: string; readonly expression: string }>;
    }>;
}

export interface ContractDocument {
    readonly entities: ReadonlyArray<DocEntity>;
    /** The grants: a records grant's `when` names a field SQL must evaluate on a `read` or `list`. */
    readonly authorization?: AuthorizationConfig | undefined;
    readonly mcp_servers?: ReadonlyArray<DocMcpServer>;
    readonly events?: { readonly rules?: ReadonlyArray<DocEventRule> };
    readonly capabilities?: ReadonlyArray<DocCapability>;
    readonly flows?: ReadonlyArray<{ readonly steps?: ReadonlyArray<DocFlowStep> }>;
}

// ============================================================================
// LOCATED EXPRESSION + SITE ROW
// ============================================================================

/** One expression found at a site, with everything needed to validate its references. */
export interface LocatedExpression {
    /** The source expression text. */
    readonly expression: string;
    /** The entity a bare reference resolves against. Absent where there is no record catalog. */
    readonly entityName?: string;
    /** The author-facing site prefix, prepended to every error. */
    readonly where: string;
    /** The site's scope profile — for `events.rule`, selected per trigger. */
    readonly profile: ScopeProfile;
    /**
     * The fields the expression's references resolve against when they belong to no entity: an
     * external tool's declared arguments, which `args.<name>` reads. Present only at `mcp_tool.check`.
     */
    readonly subject?: {
        readonly name: string;
        readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string; readonly references?: string; readonly send?: string }>;
    };
    /**
     * The field whose own value the expression is ABOUT, where the site has one.
     *
     * `binding.assert` and `mcp_tool.input_assert` do: their `value` root is the proposed value for
     * THIS field (or argument), so it carries its declared type. Without it `value` typed as `unknown` — the permissive
     * answer — and `value <= quote.cap` with a `currency` field against a `number` cap published
     * clean, which is exactly the shape `inferMoneyType` exists to refuse. `persisted.<field>` and
     * `<reference>.<field>` were already typed through the field catalog; `value` was the one root
     * with no field behind it.
     */
    readonly valueFieldName?: string;
    /**
     * What the expression must YIELD for its site to decide on it — see {@link ExpectedResult}.
     *
     * Required, and on every located expression rather than once per row, because one row can
     * yield expressions with different answers: a `checks` row yields the check's PREDICATE, which
     * decides a write, and its `details`, which are display values of any type. A row that forgot
     * to say would not compile.
     */
    readonly expects: ExpectedResult;
}

/**
 * The result type a site requires of an expression.
 *
 * - `boolean` — the site DECIDES on the value: a check fires, a transition is admitted, an event
 *   rule matches, a binding holds, an external tool's guard fires, a capability rule passes. Every runtime
 *   evaluator reads that answer by JavaScript truthiness, so an expression yielding a number or a
 *   string published clean and then decided every evaluation by coercion — `quantity + 1` is a
 *   guard that always fires.
 * - `declared-field-type` — the type the owning field declares. Only `computed`, whose dedicated
 *   pass (`validateExpression`) holds it there.
 * - `any` — the site renders the value and decides nothing on it: a check's `details`.
 */
export type ExpectedResult = 'boolean' | 'declared-field-type' | 'any';

/** One row of the site table. */
export interface ExpressionSiteRow {
    readonly site: ExpressionSite;
    /** The contract-schema key(s) this row covers — the census join key. */
    readonly schemaKeys: readonly string[];
    /** Yield every expression at this site in the document. */
    readonly locate: (contract: ContractDocument) => LocatedExpression[];
}

// ============================================================================
// THE TABLE
// ============================================================================

export const EXPRESSION_SITE_TABLE: readonly ExpressionSiteRow[] = [
    {
        // `computed` is registered here so its schema key is covered, but its references are
        // validated by the dedicated `validateAllComputedFields` pass (self-reference rule + temporal
        // algebra + cycle detection), which shares the SAME resolution core. The all-sites walk skips
        // it to avoid double-validation.
        site: 'computed',
        schemaKeys: ['entity.fields[].compute.expression'],
        locate: (contract) =>
            contract.entities.flatMap((entity) =>
                entity.fields.flatMap((f) =>
                    f.compute
                        ? [{
                            expression: f.compute.expression,
                            entityName: entity.name,
                            where: `Field '${f.name}' on '${entity.name}'`,
                            profile: profileFor('computed'),
                            expects: 'declared-field-type',
                        }]
                        : [],
                ),
            ),
    },
    {
        // A check contributes its predicate AND each of its detail expressions — record-service
        // compiles and evaluates `check.details` values against the same entity scope, swallowing
        // errors to null (the silent-failure mode this validation closes).
        //
        // A window limit has no predicate. Its `max`, when it is an expression, is read over
        // the written record as a predicate is; its `where` is read over each COUNTED record, which
        // is a record of the same entity, so it resolves against the same fields — and what it may
        // read beyond them (no navigation, no `persisted`, no clock) is the SQL push's to refuse,
        // in `windowLimitErrors`, which judges the limit whole. An exclusion's `where` is read
        // the same way, and `exclusiveErrors` judges the exclusion whole.
        site: 'checks',
        schemaKeys: ['entity.checks[].expression', 'entity.checks[].details', 'entity.checks[].details[].expression', 'entity.checks[].limit.where', 'entity.checks[].limit.max', 'entity.checks[].exclusive.where', 'entity.fields[].constraints.unique_where'],
        locate: (contract) =>
            contract.entities.flatMap((entity) => [
                // A field's `unique: { where }` is read over the record that would claim the
                // value, as a check's predicate is over the record written; `uniqueWhereErrors` judges
                // that it lowers to the closed tree a trigger can evaluate.
                ...entity.fields.flatMap((field): LocatedExpression[] => {
                    const where = uniqueWhereOf(field.constraints);
                    return where !== undefined ? [{
                        expression: where,
                        entityName: entity.name,
                        where: `Field '${field.name}' unique where on '${entity.name}'`,
                        profile: profileForCheckedRows(['create', 'update']),
                        expects: 'boolean' as const,
                    }] : [];
                }),
                ...(entity.checks ?? []).flatMap((check): LocatedExpression[] => [
                    ...(check.exclusive !== undefined
                        ? (check.exclusive.where !== undefined
                            ? [{
                                expression: check.exclusive.where,
                                entityName: entity.name,
                                where: `Check '${entity.name}.${check.name}' exclusive where on '${entity.name}'`,
                                profile: profileForCheckedRows(checkVerbsOf(check.on)),
                                expects: 'boolean' as const,
                            }]
                            : [])
                        : check.limit === undefined
                            ? [{
                                expression: check.expression,
                                entityName: entity.name,
                                where: `Check '${entity.name}.${check.name}' on '${entity.name}'`,
                                profile: profileForCheck(checkVerbsOf(check.on)),
                                expects: 'boolean' as const,
                            }]
                            : [
                                {
                                    expression: check.limit.max,
                                    entityName: entity.name,
                                    where: `Check '${entity.name}.${check.name}' limit max on '${entity.name}'`,
                                    profile: profileForCheckedRows(checkVerbsOf(check.on)),
                                    expects: 'any' as const,
                                },
                                ...(check.limit.where !== undefined
                                    ? [{
                                        expression: check.limit.where,
                                        entityName: entity.name,
                                        where: `Check '${entity.name}.${check.name}' limit where on '${entity.name}'`,
                                        profile: profileForCheckedRows(checkVerbsOf(check.on)),
                                        expects: 'boolean' as const,
                                    }]
                                    : []),
                            ]),
                    ...(check.details ?? []).map(({ label, expression }): LocatedExpression => ({
                        expression,
                        entityName: entity.name,
                        where: `Check '${entity.name}.${check.name}' detail '${label}' on '${entity.name}'`,
                        // A limit's or exclusion's details are rendered once its row is written, where no lookup is read.
                        profile: check.expression !== undefined ? profileForCheck(checkVerbsOf(check.on)) : profileForCheckedRows(checkVerbsOf(check.on)),
                        expects: 'any',
                    })),
                ]),
            ]),
    },
    {
        // An external MCP tool's guard: an expression over the call's `args.<name>`, resolved and
        // typed against the tool's DECLARED arguments, which stand in for an entity's fields:
        // an argument the tool does not declare is refused at publish, and a `currency` argument is a
        // coded amount to the algebra like a `currency` field; a `reference` argument is read as the
        // field it SENDS (ADR-0152 D5), which the validator types from the catalog. `actor.<member>`
        // is a fixed root.
        site: 'mcp_tool.check',
        schemaKeys: ['mcp_servers[].allowed_tools[].checks[].expression'],
        locate: (contract) =>
            (contract.mcp_servers ?? []).flatMap((server) =>
                server.allowed_tools.flatMap((tool) =>
                    (tool.checks ?? []).map((check) => ({
                        expression: check.expression,
                        where: `Check '${server.namespace}.${tool.name}.${check.name}'`,
                        profile: profileFor('mcp_tool.check'),
                        subject: { name: `${server.namespace}.${tool.name}`, fields: tool.inputs ?? [] },
                        expects: 'boolean',
                    })),
                ),
            ),
    },
    {
        // An external tool argument's `binding.assert` (ADR-0152 D5): `value` is the argument as
        // proposed, typed as it is declared; `<referenceArgument>.<field>` is a field of the record a
        // `reference` argument of the same tool names, so the tool's declared arguments stand in for
        // an entity's fields exactly as an entity's `binding.assert` reads `<reference>.<field>`.
        site: 'mcp_tool.input_assert',
        schemaKeys: ['mcp_servers[].allowed_tools[].inputs[].binding.assert'],
        locate: (contract) =>
            (contract.mcp_servers ?? []).flatMap((server) =>
                server.allowed_tools.flatMap((tool) =>
                    (tool.inputs ?? []).flatMap((input) => {
                        const assert = input.binding !== undefined && 'assert' in input.binding ? input.binding.assert : undefined;
                        return assert === undefined ? [] : [{
                            expression: assert,
                            where: `Constraint on '${server.namespace}.${tool.name}' argument '${input.name}'`,
                            profile: profileFor('mcp_tool.input_assert'),
                            subject: { name: `${server.namespace}.${tool.name}`, fields: tool.inputs ?? [] },
                            valueFieldName: input.name,
                            expects: 'boolean' as const,
                        }];
                    }),
                ),
            ),
    },
    {
        site: 'binding.assert',
        schemaKeys: ['entity.fields[].binding.assert'],
        locate: (contract) =>
            contract.entities.flatMap((entity) =>
                entity.fields.flatMap((f) => {
                    const assert = f.binding?.assert;
                    return assert
                        ? [{
                            expression: assert,
                            entityName: entity.name,
                            where: `Constraint on '${entity.name}.${f.name}'`,
                            profile: profileFor('binding.assert'),
                            // `value` IS this field's proposed value, so it carries this field's type.
                            valueFieldName: f.name,
                            expects: 'boolean',
                        }]
                        : [];
                }),
            ),
    },
    {
        site: 'events.rule',
        schemaKeys: ['events.rules[].condition'],
        locate: (contract) =>
            (contract.events?.rules ?? [])
                // A `system.event` rule reads an undeclared event PAYLOAD, not a record — there is no
                // field catalog to resolve bare references against, so its references cannot be
                // validated here (validating would reject valid contracts). Record and state triggers
                // carry a real owning entity and ARE validated.
                .filter((rule): rule is DocEventRule & { condition: string; entity: string } =>
                    rule.condition !== undefined && rule.entity !== undefined && rule.on !== 'system.event')
                .map((rule) => ({
                    expression: rule.condition,
                    entityName: rule.entity,
                    where: `Event rule '${rule.name}' on '${rule.entity}'`,
                    profile: profileForEventTrigger(rule.on as EventTrigger),
                    expects: 'boolean',
                })),
    },
    {
        // A `rule_engine` capability's conditions. Its vocabulary is not declared on the capability
        // — it is the `input:` map of the flow steps that INVOKE it, so the profile is built per
        // capability from the call sites. A capability nothing invokes gets an empty vocabulary and
        // every bare reference in it is unresolvable, which is the right answer for a rule that can
        // never run.
        site: 'skill.rule',
        schemaKeys: ['capabilities[].config.rules[].condition'],
        locate: (contract): LocatedExpression[] => {
            const boundKeys = (capabilityName: string): ReadonlySet<string> => {
                const keys = new Set<string>();
                for (const flow of contract.flows ?? []) {
                    for (const step of flow.steps ?? []) {
                        if (step.capability !== capabilityName) continue;
                        for (const key of Object.keys(step.input)) keys.add(key);
                    }
                }
                return keys;
            };
            return (contract.capabilities ?? [])
                .filter((cap) => cap.type === 'rule_engine')
                .flatMap((cap) => {
                    const profile = profileForSkillRule(boundKeys(cap.name));
                    return (ruleEngineConfig(cap.config).rules ?? []).map((rule, index) => ({
                        expression: rule.condition,
                        where: `Rule ${index + 1} of capability '${cap.name}'`,
                        profile,
                        expects: 'boolean',
                    }));
                });
        },
    },
];
