// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Expression Validator.
 *
 * Validates computed field expressions against entity schemas:
 * - Field references exist in the entity
 * - Navigation paths follow reference fields
 * - Aggregation targets are reference[] fields
 * - Output type compatibility
 *
 * Called during contract import and entity creation.
 */

import { iterateGrants, recordConditionOf } from '@zarel-ai/contract-model/authoring/schemas';
import { ValidationError, failureTextOf } from '@zarel-ai/core';
import { membersOf, recordReachOf, uniqueWhereOf } from '@zarel-ai/contract-model/field-types';
import { checkVerbsOf } from '@zarel-ai/contract-model/authoring/schemas';
import { MCP_TOOL_OPAQUE_INPUT_TYPE } from '@zarel-ai/contract-model/parser/mcp-server-schemas.js';
import { parseExclusiveEnd, parseLimitAggregate } from '@zarel-ai/contract-model/parser/entity-schemas.js';
import type { ModelDeclaration } from '@zarel-ai/contract-model/domain/model-visibility.js';
import type { ExpressionAST, ExpressionSite, IdentifierNode, MemberNode, ScopeProfile, RootProfile } from '@zarel-ai/expression-core';
import {
    parseExpression, extractDependencies, ExpressionParseError, OWN_FIELDS, PERSISTED_BASE, ACTOR_BASE, AS_OF_NAME, CHECK_ACTOR_MEMBERS, assertExpressionScope,
    datetimeLiteralText, datetimeLiteralsOf, profileFor, profileForCheckedRows,
    rootOf, closedRootOf, admitsMemberRoot, admitsAnyMemberRoot, ambiguousRootClause, describeMemberBases, entityReachedBy,
} from '@zarel-ai/expression-core';
import type { FieldDependency } from '@zarel-ai/expression-core';
import { isSuppliedName, readsActor, readsAsOf } from './supplied-values.js';
import { EXPRESSION_SITE_TABLE, type ContractDocument, type DocExclusion, type DocWindowLimit, type ExpectedResult } from './expression-site-table.js';
import {
    analyzeTemporalExpression, bareLiteralPromotesTo, inferExpressionType, fieldTypeToExpressionType, REFERENCE_LIST, STRUCTURED, type TypeScope, type ExpressionType,
} from './type-inference.js';
import { buildTypeScope } from './type-scope.js';
import { collectionFieldOf, resolveAggregationTarget, resolveBackChain, type BackLink } from './aggregation-target.js';
import { decideAggregationPush, explainAggregationPushRefusal } from './aggregation-push.js';
import { lowerLookup, lookupsOf } from './lookup-lowering.js';
import { buildDependencyGraph } from './schema-analyzer.js';
import { storedFieldCrossingOf } from './computed-reach.js';
import { keptReadOf } from './personal-read.js';
import { lowerWindowLimit } from './window-limit.js';
import { exclusionHoursFaults } from './exclusion-hours.js';
import { lowerUniqueWhere } from './unique-where.js';
import { lowerComputedValue } from './computed-value-lowering.js';

// ============================================================================
// TYPES
// ============================================================================

export interface ValidationResult {
    readonly valid: boolean;
    readonly errors: string[];
}

/**
 * Minimal field definition for validation purposes.
 * Matches the shape available in both parser output and FieldRecord.
 */
export interface ValidatableField {
    readonly name: string;
    readonly type: string; // field_type
    readonly references?: string;
    /**
     * An external tool's `reference` argument (ADR-0152 D5): the field of its `references` record that
     * is SENT. Read through a named base (`args.<name>`) the argument is that field, typed as it.
     */
    readonly send?: string;
    /** `strategy: read` is computed when a record is read and never stored, so SQL cannot read it. */
    readonly compute?: { expression: string; strategy: 'write' | 'read'; cache?: boolean };
    /** ADR-0153 D1: sealed outside `data`, so SQL cannot read it either; only the application does. */
    readonly personal?: boolean;
    /** What the model may see of it, as declared. Absent is derived (`modelVisibilityIn`). */
    readonly model?: ModelDeclaration;
    /** ADR-0106: the source a `bind` field is filled from, which it reads as a computation reads its expression. */
    readonly bind?: string;
}

/**
 * Minimal entity definition for cross-entity validation.
 */
export interface ValidatableEntity {
    readonly name: string;
    readonly fields: ReadonlyArray<ValidatableField>;
    /** `entities[].records`, as far as an expression reads it: a `single` entity is read by its name (FR-010). */
    readonly records?: { readonly single?: boolean } | undefined;
}

/** What this package reads of an entity as a contract DOCUMENT declares it (`type`, `personal`), before it is stored. */
export interface DocumentEntityDeclaration {
    readonly name: string;
    readonly fields: ReadonlyArray<{
        readonly name: string;
        readonly type: string;
        readonly references?: string | undefined;
        readonly compute?: { readonly expression: string; readonly strategy: 'write' | 'read'; readonly cache?: boolean | undefined } | null | undefined;
        readonly personal?: boolean | undefined;
    }>;
    readonly records?: { readonly single?: boolean | undefined } | null | undefined;
}

/**
 * An entity of a contract document as the expression engine reads it: the one mapper the publish and the offline
 * validator judge a document's expressions over, so both resolve the same names (a single-record entity read by its
 * name included).
 */
export function documentEntityToValidatable(e: DocumentEntityDeclaration): ValidatableEntity {
    return {
        name: e.name,
        fields: e.fields.map((f) => ({
            name: f.name,
            type: f.type,
            references: f.references,
            compute: f.compute ? { expression: f.compute.expression, strategy: f.compute.strategy, cache: f.compute.cache } : undefined,
            personal: f.personal === true,
        })),
        ...(e.records?.single === true ? { records: { single: true } } : {}),
    };
}

/**
 * Whether a datetime literal's RFC 9557 text names an instant: its zone exists, and has the offset
 * it states at that wall-clock. The zone rules are not this package's — it carries no time-zone
 * database — so the publish path INJECTS the judge, and holds a literal to the same parse a written
 * record value is held to.
 */
export type DatetimeLiteralJudge = (text: string) => boolean;

/** What the publish path injects into expression validation. */
export interface ExpressionPublishOptions {
    /**
     * Absent, no literal is judged. Publish always passes one, and so does the offline validator
     * (`@zarel-ai/contract-validate`). The options are a required argument of both publish entries,
     * so a caller cannot drop the judge by forgetting it.
     */
    readonly datetimeLiteral?: DatetimeLiteralJudge;
}

/**
 * The datetime literals of an analyzed AST that name no instant. Refused at publish: evaluated,
 * such a literal used to be `null`, and a comparison against it failed closed with nothing to say
 * why — a guard that always denied, a computed field that was always empty.
 */
function unnamedInstantErrors(ast: ExpressionAST, options: ExpressionPublishOptions): string[] {
    const judge = options.datetimeLiteral;
    if (!judge) return [];
    return datetimeLiteralsOf(ast)
        .map(datetimeLiteralText)
        .filter((text) => !judge(text))
        .map((text) => `datetime literal '${text}' names no instant: its zone does not exist, or does not have that offset at that wall-clock`);
}

// ============================================================================
// VALIDATOR
// ============================================================================

/**
 * Validate a computed field expression against the entity schema context.
 *
 * @param expression - The expression string to validate
 * @param entityName - The entity that owns the computed field
 * @param fieldName - The computed field name (for error messages)
 * @param allEntities - All entities in the tenant (for cross-entity references)
 * @param options - What the publish path injects (`ExpressionPublishOptions`)
 */
export function validateExpression(
    expression: string,
    entityName: string,
    fieldName: string,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): ValidationResult {
    const errors: string[] = [];

    // 1. Parse the expression
    let deps: FieldDependency[];
    let ast: ExpressionAST;
    try {
        ast = parseExpression(expression);
        deps = extractDependencies(ast);
    } catch (e) {
        if (e instanceof ExpressionParseError) {
            errors.push(`Field '${fieldName}' on '${entityName}': parse error — ${e.errors.join(', ')}`);
        } else {
            errors.push(`Field '${fieldName}' on '${entityName}': unexpected parse error`);
        }
        return { valid: false, errors };
    }

    // 1b. The `computed` scope profile — the same belt every other site passes at publish. Its node,
    //     operator and root dimensions admit everything the type pass judges; what it adds here is
    //     the reverse-aggregation placement (one is resolvable only as the WHOLE expression, so a
    //     composed one is refused instead of counting an empty collection at runtime) and that a
    //     member chain starts from a name. A refusal returns alone — the reference pass would only
    //     restate it.
    try {
        assertExpressionScope(ast, profileFor('computed'));
    } catch (e) {
        errors.push(`Field '${fieldName}' on '${entityName}': ${e instanceof ValidationError ? e.errors.join(', ') : failureTextOf(e)}`);
        return { valid: false, errors };
    }

    // 2. Resolve the owning entity
    const entity = allEntities.find(e => e.name === entityName);
    if (!entity) {
        errors.push(`Field '${fieldName}': entity '${entityName}' not found`);
        return { valid: false, errors };
    }

    // 3. Validate each dependency against the entity's type scope. The per-dependency resolution
    //    (own field, navigation, aggregation, reverse aggregation) is shared with the site-aware
    //    `checks` path (`validateExpressionReferences`), so both resolve references through one
    //    mechanism. `selfFieldName` applies the computed-only self-reference rule.
    errors.push(
        ...resolveTypeScopeDependencies(deps, entity, allEntities, {
            selfFieldName: fieldName,
            owningEntityName: entityName,
            admitsSupplied: true,
        }).map(clause => `Field '${fieldName}' on '${entityName}': ${clause}`),
    );

    // 4. Temporal algebra type-check. Illegal temporal ops
    // (`date + date`, `duration > date`, …) are publish-time errors. Non-temporal
    // and indeterminable expressions are untouched (non-regressive).
    const analysis = analyzeTemporalExpression(ast, buildTypeScope(entity, allEntities), 'computed');
    errors.push(...analysis.errors.map(e => `Field '${fieldName}' on '${entityName}': ${e}`));
    errors.push(...unnamedInstantErrors(analysis.ast, options).map(e => `Field '${fieldName}' on '${entityName}': ${e}`));

    // 5. Declared-versus-inferred RESULT type. Steps 3 and 4 type the operands INSIDE
    //    the expression so the algebra can judge each operation; neither ever compared what the
    //    expression yields against what the field says it is. Skipped when ANY earlier step
    //    complained — step 3's too, not just step 4's: an unresolved back-reference is still
    //    typed `number` by `count()`, so guarding on the temporal errors alone put two
    //    complaints on one mistake (the policy this file states in three other places).
    if (errors.length === 0) {
        const declared = entity.fields.find(f => f.name === fieldName);
        const clause = declared && declaredResultMismatch(declared.type, analysis.type, ast);
        if (clause) errors.push(`Field '${fieldName}' on '${entityName}': ${clause}`);
    }

    // 6. A reverse aggregation has ONE evaluator, the SQL aggregate, so one the push authority
    //    declines published clean and was then reported `failed` on every record. Asked of the
    //    rewritten AST — exactly what the runtime stores and pushes — and only once nothing else
    //    is wrong. A FORWARD aggregation the push declines is not refused: the in-memory evaluator
    //    reads the record's own collection.
    if (errors.length === 0) {
        const clause = unpushableReverseAggregation(analysis.ast, entity, allEntities);
        if (clause) errors.push(`Field '${fieldName}' on '${entityName}': ${clause}`);
    }

    return {
        valid: errors.length === 0,
        errors,
    };
}

/**
 * The clause refusing a reverse aggregation that is not one SQL aggregate, or `null`. The scope
 * pass has already held a reverse aggregation to the WHOLE expression, so only the root is asked.
 */
function unpushableReverseAggregation(
    ast: ExpressionAST,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): string | null {
    if (ast.type !== 'Aggregation' || ast.backRef === undefined) return null;
    const decision = decideAggregationPush(ast, owner, allEntities);
    if (decision.kind === 'push') return null;
    const args = ast.expression !== undefined || ast.filter !== undefined ? '...' : '';
    return `reverse aggregation '${ast.collection}@${ast.backRef}.${ast.fn}(${args})' cannot be evaluated: `
        + `it runs only as one SQL aggregate over the '${ast.collection}' rows, and `
        + explainAggregationPushRefusal(decision.refusal, ast.collection);
}

/**
 * The declared-versus-inferred clause for a computed field, or `null` when the two do not
 * disagree. A field declared `boolean` whose expression yields a string published
 * CLEAN before this — measured three ways against a shipped contract.
 *
 * FAIL-CLOSED on a determined disagreement, NON-REGRESSIVE otherwise — the same two invariants
 * the temporal pass carries, and the second is load-bearing rather than lax. A json-backed
 * declared type that carries no expression form (`reference`, `reference[]`, `address`,
 * `geolocation` — but NOT `currency`, which is json-backed and keeps its own identity in the
 * algebra, nor `enum[]`, which is a `string-set`) maps to `unknown`, and this pass claims nothing
 * about it. The environment mirror on `clients` is an `enum[]` computed as a passthrough of
 * another `enum[]`, so both sides are `string-set` and agree. An `unknown` INFERRED type is the same answer from the other end — an
 * unresolvable navigation or an aggregation over an unreachable collection is already reported by
 * the reference pass, and typing it here would put a second complaint on one mistake.
 *
 * The message names the declared type in the AUTHOR's vocabulary (`markdown`, `enum`) and the
 * inferred one in the expression grammar's, because those are the two words each side is written
 * in; collapsing `markdown` to `string` in the message would describe a field nobody declared.
 */
function declaredResultMismatch(
    declaredFieldType: string,
    inferred: ExpressionType,
    ast: ExpressionAST,
): string | null {
    const declared = fieldTypeToExpressionType(declaredFieldType);
    if (declared === 'unknown' || inferred === 'unknown' || declared === inferred) return null;
    // A list or a structured value is typed for what `==` may do with it, not for what a
    // computed field may hold: this pass claimed nothing about either before, and still does not.
    const typedForEqualityOnly = (t: ExpressionType): boolean => t === REFERENCE_LIST || t === STRUCTURED;
    if (typedForEqualityOnly(declared) || typedForEqualityOnly(inferred)) return null;
    // A whole expression that is ONE STRING LITERAL is judged by asking promotion, not by
    // restating it. Temporal promotion is SIBLING-gated — it fires at a Binary, from the type of
    // the other operand — so at the top level there is no sibling and `'2026-01-01'` types as
    // `string` however the field is declared. Refusing that outright would refuse the canonical
    // stored form of a `date` constant, which published cleanly before this check existed.
    //
    // ══ THE SIBLING IT DOES NOT HAVE IS THE TYPE IT DECLARES ══
    //
    // Which is the whole of the exemption, and three review rounds were spent finding
    // that out one step at a time. It exempted EVERY string literal first (`type: boolean` with
    // `'yes'`, `type: number` with `'oops'` — both published CLEAN, this bug class in its
    // simplest form); then every TEMPORAL-SHAPED one, which still let `type: boolean` computing a
    // datetime through, and a test written alongside it pinned that gap as intended; then every
    // temporal shape opposite a temporal DECLARED type, which is where round four found it — the
    // pairing was never checked. `promoteTemporalLiteral` admits a time-of-day literal opposite
    // `time` and NOTHING else (there is no legal `time ± duration`), so a `date`
    // field computed from `'09:30:00'` was exempted by a rule that promotion itself refuses; so
    // were `type: time` from a bare date, `date`/`time`/`period` from a bare datetime, and
    // `duration` — a NUMBER-backed field that can never hold a string — from any of them.
    //
    // Each of those three narrowings restated a piece of a rule that already exists in one place.
    // `bareLiteralPromotesTo` asks that place: promotion opposite the declared type, per shape.
    // There is no fourth step of this kind left to take, because there is nothing left restated.
    if (bareLiteralPromotesTo(ast, declared)) return null;
    return `declares type '${declaredFieldType}' but its expression yields '${inferred}'`;
}

/**
 * Resolve every dependency against an entity's TYPE SCOPE — the shared reference-resolution used by
 * `computed` and by the site-aware `checks` path. Returns violation CLAUSES (without a site prefix),
 * so each caller can name the site in its own words while the resolution logic lives in one place.
 *
 * `selfFieldName` applies the computed-only self-reference rule; omit it for `checks` (a check is
 * not a field, so it has no self). `owningEntityName` appears in the reverse-aggregation target
 * clause. The clause text is byte-identical to what `validateExpression` produced inline, so
 * `computed`'s messages are unchanged (the existing `expression-validator.test.ts`
 * pins them).
 */
function resolveTypeScopeDependencies(
    deps: ReadonlyArray<FieldDependency>,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    opts: { readonly selfFieldName?: string; readonly owningEntityName: string; readonly admitsSupplied?: boolean },
): string[] {
    const { selfFieldName, owningEntityName } = opts;
    const fieldMap = new Map(entity.fields.map(f => [f.name, f]));
    const clauses: string[] = [];

    for (const dep of deps) {
        if (!dep.entity) {
            // Local field reference
            if (selfFieldName !== undefined && dep.field === selfFieldName) {
                clauses.push('self-reference is not allowed');
                continue;
            }
            // `actor` and `as_of` are reserved words, so no field is named them: a computed field reads the value it is supplied.
            if (!fieldMap.has(dep.field) && !(opts.admitsSupplied === true && isSuppliedName(dep.field))) {
                clauses.push(`references unknown field '${dep.field}'`);
            }
        } else if (dep.field === '*' && dep.backRef) {
            // Reverse aggregation (`apps@client.count()`): `dep.entity` is an ENTITY
            // name and `dep.backRef` must be a reference/reference[] field ON that
            // entity pointing back to the owning entity.
            const targetEntity = allEntities.find(e => e.name === dep.entity);
            // A lookup is keyed on the record a reference of the WRITTEN record names, so the
            // back-reference must point at THAT entity, and the root must be a single `reference`.
            let owning = owningEntityName;
            if (dep.via !== undefined) {
                const hop = fieldMap.get(dep.via);
                if (hop?.type === 'reference[]') {
                    clauses.push(`lookup root '${dep.via}' is a list of records: a lookup is rooted at ONE record, a scalar 'reference' field`);
                    continue;
                } else if (hop?.type !== 'reference' || hop.references === undefined) {
                    clauses.push(hop
                        ? `lookup root '${dep.via}' is not a reference: a lookup is rooted at a scalar 'reference' field of the written record`
                        : `lookup root '${dep.via}' is not a field of '${owningEntityName}'`);
                    continue;
                } else {
                    owning = hop.references;
                }
            }
            if (!targetEntity) {
                clauses.push(`reverse aggregation target entity '${dep.entity}' not found`);
            } else {
                // Every link must be a SCALAR `reference`: SQL finds the rows that point back by the
                // single references records store (`runtime."records/references"`), and a reverse
                // aggregation models a one-owner relationship, so a `reference[]` link is rejected — as
                // the push authority refuses it too. The last link must reference the owner.
                const chain = resolveBackChain(targetEntity, dep.backRef, allEntities);
                const path = `${dep.entity}@${dep.backRef}`;
                if (chain.kind === 'refused') {
                    if (chain.reason === 'not-a-reference') {
                        clauses.push(chain.source === targetEntity && !dep.backRef.includes('.')
                            ? `reverse aggregation back-reference '${path}' must be a scalar 'reference' field on '${dep.entity}'`
                            : `reverse aggregation back-reference '${path}': '${chain.field}' must be a scalar 'reference' field on '${chain.source.name}', `
                                + 'and every link of the path a stored one');
                    } else if (chain.reason === 'unknown-entity') {
                        clauses.push(`reverse aggregation back-reference '${path}': '${chain.source.name}.${chain.field}' references an entity the contract does not declare`);
                    }
                } else {
                    const last = chain.links[chain.links.length - 1] as BackLink;
                    if (last.pointsAt !== owning) {
                        clauses.push(chain.links.length === 1
                            ? `reverse aggregation back-reference '${path}' points to '${last.pointsAt}', not '${owning}'`
                            : `reverse aggregation back-reference '${path}' ends at '${last.pointsAt}' ('${last.source.name}.${last.field.name}'), not at '${owning}': `
                                + 'the last link of the path must reference the entity that holds the aggregation');
                    }
                }
            }
        } else if (dep.backRef !== undefined) {
            // A field read inside a reverse aggregation's value or filter: `dep.entity` is the
            // aggregated ENTITY, so the field is that entity's own — never navigation through a
            // reference field of the owner. An unknown entity is the clause above's to report.
            const targetEntity = allEntities.find(e => e.name === dep.entity);
            if (targetEntity && !targetEntity.fields.some(f => f.name === dep.field)) {
                clauses.push(`target entity '${dep.entity}' has no field '${dep.field}'`);
            }
        } else if (dep.ofRows) {
            // A field read inside a forward aggregation's value or filter. An unreachable collection
            // is the clause below's to report.
            const targetEntity = resolveAggregationTarget({ collection: dep.entity }, entity, allEntities);
            if (targetEntity && !targetEntity.fields.some(f => f.name === dep.field)) {
                clauses.push(`target entity '${targetEntity.name}' has no field '${dep.field}'`);
            }
        } else if (dep.field === '*') {
            // A forward aggregation names its collection by a `reference[]` field of the record,
            // always: the evaluator keys a record's collections by that name.
            if (!collectionFieldOf(dep.entity, entity)) {
                clauses.push(notACollectionClause(dep.entity, entity));
            }
        } else {
            // Navigation: `dep.entity` names a single `reference` field of the owning entity, or a single-record entity
            // by its name (FR-010): the two things the evaluator loads a record for. Any other root reads `null` on
            // every record. What the base IS is `rootOf`'s, the one resolver.
            const root = rootOf({ entity, catalog: allEntities, reachOf: recordReachOf }, dep.entity);
            if (root.kind === 'ambiguous') {
                clauses.push(ambiguousRootClause(dep.entity, entity.name));
                continue;
            }
            if (root.kind === 'link' && root.field.type === 'reference[]') {
                clauses.push(`'${dep.entity}.${dep.field}' reads a member of '${dep.entity}', a list of records: aggregate it (\`${dep.entity}.max(${dep.field})\`)`);
                continue;
            }
            if (root.kind === 'own') {
                clauses.push(`'${dep.entity}.${dep.field}' reads a member of '${dep.entity}', a field of this record, and only a reference field starts a chain`);
                continue;
            }
            if (root.kind !== 'link' && root.kind !== 'single') {
                clauses.push(`navigation target '${dep.entity}' is not reachable via a reference field, and names no single-record entity`);
                continue;
            }
            // A reference whose target the catalog lacks is the reference pass's to refuse.
            const targetEntity = entityReachedBy(root);
            if (targetEntity) {
                const reached = targetEntity.fields.find(f => f.name === dep.field);
                if (!reached) {
                    clauses.push(`target entity '${targetEntity.name}' has no field '${dep.field}'`);
                } else if (dep.beyond !== undefined) {
                    const clause = memberChainRefusal(dep.entity, reached, dep.beyond, targetEntity.name);
                    if (clause) clauses.push(clause);
                }
            }
        }
    }

    return clauses;
}

/** Why `name` names no collection, and the fields that do hold those rows when it is their entity. */
function notACollectionClause(name: string, entity: ValidatableEntity): string {
    const pointing = entity.fields.filter(f => f.type === 'reference[]' && f.references === name).map(f => `'${f.name}'`);
    return pointing.length > 0
        ? `aggregation '${name}' is not a reference[] field of '${entity.name}': use ${pointing.join(' or ')}`
        : `aggregation '${name}' is not a reference[] field of '${entity.name}'`;
}

/**
 * Why a path cannot continue past `value`, the field it has reached from `base`, or `undefined` when
 * it reads a member of that value. A chain continues only through a value that has members, which the
 * field-type vocabulary declares. Anything else reads `null` on every record, and a decision comparing
 * `null` does not fire, so it would publish and never hold.
 *
 * `holder` is the record whose field reads the rest of a path through a reference, which is what a
 * chain through one is told to declare; there is none for a `persisted.` path, which reads a row.
 */
function memberChainRefusal(
    base: string,
    value: ValidatableField,
    beyond: readonly string[],
    holder: string | undefined,
): string | undefined {
    const dotted = [base, value.name, ...beyond].join('.');
    const [member, ...rest] = beyond as readonly [string, ...string[]];
    if (value.type === 'reference' || value.type === 'reference[]') {
        if (holder === undefined) return `'${dotted}' reads through '${value.name}', which holds no record here: '${base}' is the row as it was stored`;
        const reads = value.type === 'reference' ? [value.name, ...beyond].join('.') : `${value.name}.max(${member})`;
        return `'${dotted}' navigates through a second reference, and an expression reads one: `
            + `declare a read-strategy computed field on '${holder}' that reads '${reads}', and read that`;
    }
    const members = membersOf(value.type);
    if (members.length === 0) return `'${dotted}' reads '${member}' of '${value.name}', of type ${value.type}, which has no members`;
    if (!members.includes(member)) {
        return `'${dotted}' reads '${member}' of '${value.name}', of type ${value.type}, whose members are ${members.map(m => `'${m}'`).join(', ')}`;
    }
    return rest.length > 0 ? `'${dotted}' reads past '${member}' of '${value.name}', which has no members` : undefined;
}

/**
 * Resolve every dependency against a CLOSED root profile — the site-aware classification for
 * `binding.assert`, `events.rule` and `transition`, whose roots are an explicit vocabulary rather
 * than the entity type scope:
 *
 *   1. a declared root (an explicit `bare` member such as `value`, or a `namedBases` prefix such as
 *      `persisted`) resolves by its own rule and is NOT looked up as a field of the owning entity;
 *   2. a member chain on one of the profile's `memberBases` must name its target — a single
 *      `reference` field of the owning entity (`<reference>.<field>`, the record it points at), or
 *      a single-record entity by its name — and the field must exist on it. What the base is, is
 *      `rootOf`'s; a name with two meanings is refused, never resolved by precedence;
 *   3. a bare identifier under `OWN_FIELDS` must be a declared field of the owning entity;
 *   4. otherwise the reference is unresolved.
 *
 * The root vocabulary is READ from `roots` — nothing here restates it.
 */
function resolveClosedDependencies(
    deps: ReadonlyArray<FieldDependency>,
    roots: Extract<RootProfile, { kind: 'closed' }>,
    owningEntity: ValidatableEntity | undefined,
    allEntities: ReadonlyArray<ValidatableEntity>,
): string[] {
    const ownFields = new Set((owningEntity?.fields ?? []).map(f => f.name));
    const clauses: string[] = [];

    for (const dep of deps) {
        if (!dep.entity) {
            // Bare identifier. An explicit bare root (`value`) resolves by its own rule.
            if (roots.bare !== OWN_FIELDS && roots.bare.has(dep.field)) continue;
            // With no owning entity (an event's payload) there is no catalog to resolve a bare name against.
            if (roots.bare === OWN_FIELDS && (owningEntity === undefined || ownFields.has(dep.field))) continue;
            clauses.push(`references unknown field '${dep.field}'`);
            continue;
        }
        const base = dep.entity;
        const root = closedRootOf(roots, { entity: owningEntity, catalog: allEntities, reachOf: recordReachOf }, base);
        if (roots.namedBases.has(base) && root.kind === 'single') {
            // A site's own root (`state` of a flow) and a single-record entity of the same name: never a precedence.
            clauses.push(`references '${base}.${dep.field}': '${base}' names both a root of this site and the single-record entity '${base}': rename the entity`);
            continue;
        }
        if (root.kind === 'ambiguous') {
            clauses.push(`references '${base}.${dep.field}': ${ambiguousRootClause(base, owningEntity?.name ?? base)}`);
            continue;
        }
        const fixed = roots.fixedBases.get(base);
        if (fixed !== undefined) {
            // A root with a fixed vocabulary (`actor`): its members are the vocabulary, never fields.
            if (!fixed.has(dep.field)) clauses.push(`references unknown member '${base}.${dep.field}'`);
            continue;
        }
        if (roots.namedBases.has(base)) {
            // A pre-change root (`persisted`) is the SAME record before the write — its fields are
            // the owning entity's fields, so the referenced field must still exist there. (The base
            // itself is a declared root, never looked up as a field.) An external tool's arguments
            // (`args`) resolve the same way against the tool's declared inputs, and an OPAQUE one —
            // declared `json`, so nothing says what is inside — is named but never read.
            if (owningEntity && !ownFields.has(dep.field)) {
                clauses.push(`references unknown field '${dep.field}'`);
            } else if (owningEntity?.fields.find(f => f.name === dep.field)?.type === MCP_TOOL_OPAQUE_INPUT_TYPE) {
                clauses.push(`reads '${base}.${dep.field}', which is declared ${MCP_TOOL_OPAQUE_INPUT_TYPE}: nothing declares what is inside it, so a guard cannot read it`);
            }
            continue;
        }
        if (admitsAnyMemberRoot(roots)) {
            // A reference whose TARGET the catalog does not hold is the reference pass's to refuse
            // (`validateReferenceTargets`, `mcpToolInputReferenceViolations`), which a publish of a
            // fragment defers to the contract as stored, where the catalog is whole. One complaint
            // per mistake, and none for a target only storage declares.
            const admitted = admitsMemberRoot(roots, root);
            if (admitted && root.kind === 'link' && root.target === undefined) continue;
            const target = admitted ? entityReachedBy(root) : undefined;
            if (!target) {
                clauses.push(`references '${base}.${dep.field}', but '${base}' is not ${describeMemberBases(roots)}`);
            } else if (!target.fields.some(f => f.name === dep.field)) {
                clauses.push(`references unknown field '${base}.${dep.field}'`);
            }
            continue;
        }
        // The base is neither a declared named root nor an admissible entity base — unresolvable.
        clauses.push(`references unknown entity '${base}'`);
    }

    return clauses;
}

/**
 * Options for {@link validateExpressionReferences}.
 */
export interface SiteReferenceValidationOptions {
    /** The site's scope profile — its `roots` decides how each reference resolves. */
    readonly profile: ScopeProfile;
    /** The entity a bare reference resolves against. Absent only where there is no record catalog. */
    readonly owningEntity?: string;
    /**
     * The fields a site's references resolve against when they belong to no entity of the catalog —
     * an external tool's declared arguments. Takes the place of `owningEntity`.
     */
    readonly subject?: ValidatableEntity;
    /** The full entity catalog, for entity-based member chains and navigation. */
    readonly allEntities: ReadonlyArray<ValidatableEntity>;
    /** The author-facing site prefix (e.g. `Event rule 'x' on 'users'`), prepended to every error. */
    readonly where: string;
}

/**
 * Site-aware reference validation. Validates that every
 * reference in `expression` resolves at its site, returning accumulated error strings in the
 * three-part shape `<where>: references unknown field '<ref>'`.
 *
 * A `type-scope` profile (`checks`) resolves exactly as `computed` does — own fields, navigation and
 * aggregation against the real entity — reusing {@link resolveTypeScopeDependencies}. A `closed`
 * profile resolves against the site's explicit root vocabulary via {@link resolveClosedDependencies}.
 * `computed` itself is not routed here; it keeps its own entry point ({@link validateExpression}),
 * behaviour unchanged.
 */
export function validateExpressionReferences(
    expression: string,
    opts: SiteReferenceValidationOptions,
): string[] {
    const { profile, owningEntity, subject, allEntities, where } = opts;

    let deps: FieldDependency[];
    try {
        deps = extractDependencies(parseExpression(expression));
    } catch (e) {
        const detail = e instanceof ExpressionParseError ? ` — ${e.errors.join(', ')}` : '';
        return [`${where}: parse error${detail}`];
    }

    const entity = subject ?? (owningEntity !== undefined
        ? allEntities.find(e => e.name === owningEntity)
        : undefined);

    let clauses: string[];
    if (profile.roots.kind === 'type-scope') {
        if (!entity) return [`${where}: entity '${owningEntity}' not found`];
        // `persisted.<field>` is the SAME record before the write, so its fields are the
        // owning entity's fields — resolve it that way rather than as navigation through
        // a (non-existent) reference field named `persisted`. A profile that does NOT
        // admit the base rejects it loudly: for a `create`-only check there is no
        // pre-change value, and a guard that resolves to null forever is worse than one
        // that fails to publish (the event-trigger lesson, restated for checks).
        const persistedAllowed = profile.roots.persistedBase === true;
        const baseClauses: string[] = [];
        const rest: FieldDependency[] = [];
        // `actor.<member>` is who writes the record, with the members `expression-core`
        // declares once. `actor` is a reserved word, so no field of the entity shadows it.
        const actorAllowed = profile.roots.actorBase === true;
        for (const dep of deps) {
            if (actorAllowed && dep.entity === ACTOR_BASE) {
                if (!(CHECK_ACTOR_MEMBERS as ReadonlyArray<string>).includes(dep.field)) {
                    baseClauses.push(
                        `references '${ACTOR_BASE}.${dep.field}'; '${ACTOR_BASE}' has ${CHECK_ACTOR_MEMBERS.map((m) => `'${ACTOR_BASE}.${m}'`).join(', ')}`,
                    );
                }
                continue;
            }
            if (dep.entity !== PERSISTED_BASE) {
                rest.push(dep);
                continue;
            }
            if (!persistedAllowed) {
                baseClauses.push(
                    `references '${PERSISTED_BASE}.${dep.field}', which has no value on a create-only check`,
                );
                continue;
            }
            const read = entity.fields.find(f => f.name === dep.field);
            if (!read) {
                baseClauses.push(`references unknown field '${dep.field}'`);
            } else if (dep.beyond !== undefined) {
                const clause = memberChainRefusal(PERSISTED_BASE, read, dep.beyond, undefined);
                if (clause) baseClauses.push(clause);
            }
        }
        clauses = [
            ...baseClauses,
            ...resolveTypeScopeDependencies(rest, entity, allEntities, { owningEntityName: entity.name }),
        ];
    } else {
        clauses = resolveClosedDependencies(deps, profile.roots, entity, allEntities);
    }

    return clauses.map(clause => `${where}: ${clause}`);
}

/**
 * The `TypeScope` for a CLOSED-profile site — `transition`, `events.rule`, `binding.assert`.
 *
 * {@link buildTypeScope} cannot serve these, and the difference is not cosmetic: it resolves a
 * member chain by walking FIELDS, so `persisted.amount` finds no field named
 * `persisted` on the owning entity and types as `unknown`. `unknown` is the
 * permissive answer, so a type pass built on it would report clean over exactly the expression that
 * motivated this — a green gate over nothing.
 *
 * A closed profile names its own roots, so this resolves the way the REFERENCE pass already does
 * (see {@link resolveClosedDependencies}, whose rules it mirrors clause for clause): bare
 * identifiers are the owning entity's fields when the profile says so, a named base is the same
 * record before the write, and a member base is one hop: the target of a reference field, or a single-record entity
 * read by its name (`rootOf`).
 *
 * THE `value` ROOT IS TYPED, and it is the one explicit-vocabulary root with a field behind it.
 * `binding.assert`'s `value` is the proposed value for the field carrying the binding, so its type
 * IS that field's, and the site table now carries the name (`valueFieldName`). This closed a real
 * hole: with `value` typed `unknown` — the permissive answer — `value <= quote.cap` typed
 * `unknown <= number`, never reached {@link inferMoneyType}, and a `currency` field asserted
 * against a `number` cap validated clean. The money algebra had refused that shape all along; the
 * comparison simply never got to it.
 *
 * KNOWN LIMIT, stated rather than discovered later: the OTHER explicit-vocabulary roots (an event
 * payload's keys) still type as `unknown`. Their type is the SITE's and no field declares it, so
 * the pass stays permissive there rather than inventing one. Widening those is a change to the
 * table, not here.
 */
function buildClosedTypeScope(
    roots: Extract<RootProfile, { kind: 'closed' }>,
    owningEntity: ValidatableEntity | undefined,
    allEntities: ReadonlyArray<ValidatableEntity>,
    valueFieldName?: string,
): TypeScope {
    const ownFieldType = (name: string): ExpressionType => {
        const field = owningEntity?.fields.find(f => f.name === name);
        return field ? fieldTypeToExpressionType(field.type) : 'unknown';
    };
    // Through a named base (`args.<name>`) a `reference` argument is what it sends, never the id.
    const namedBaseFieldType = (name: string): ExpressionType => {
        const field = owningEntity?.fields.find(f => f.name === name);
        if (field?.send === undefined || field.references === undefined) return ownFieldType(name);
        const sent = allEntities.find(e => e.name === field.references)?.fields.find(f => f.name === field.send);
        return sent ? fieldTypeToExpressionType(sent.type) : 'unknown';
    };
    return {
        resolve(node: IdentifierNode | MemberNode): ExpressionType {
            if (node.type === 'Identifier') {
                if (roots.bare === OWN_FIELDS) return ownFieldType(node.name);
                // An explicit-vocabulary root. `value` is the only one a field declares a type for,
                // and only when the site named that field — so this stays permissive elsewhere.
                if (valueFieldName !== undefined && node.name === 'value' && roots.bare.has('value')) {
                    return ownFieldType(valueFieldName);
                }
                return 'unknown';
            }
            // These profiles cap the chain at one hop, so anything deeper is already a reference
            // error; typing it would put a second complaint on one mistake.
            if (node.object.type !== 'Identifier') return 'unknown';
            const base = node.object.name;
            // A fixed-vocabulary root declares its members' types: `actor.<member>` is an identity.
            if (roots.fixedBases.has(base)) return roots.fixedBases.get(base)?.get(node.property) ?? 'unknown';
            if (roots.namedBases.has(base)) return namedBaseFieldType(node.property);
            const root = closedRootOf(roots, { entity: owningEntity, catalog: allEntities, reachOf: recordReachOf }, base);
            const target = admitsMemberRoot(roots, root) ? entityReachedBy(root) : undefined;
            const field = target?.fields.find(f => f.name === node.property);
            return field ? fieldTypeToExpressionType(field.type) : 'unknown';
        },
        // The narrow profiles admit no aggregation, so there is no collection to scope.
        collectionScope: () => null,
    };
}

/**
 * Type-check ONE located expression against its own site's roots.
 *
 * Before this, the type pass ran on computed fields and on entity `checks` and nowhere else, so a
 * transition rule, an event condition and a `binding.assert` were reference-validated and never
 * typed. That is how `requested_amount <= account.current_limit * 1.5` — a bare number
 * against a coded amount — published clean and then refused every write it gated.
 *
 * A parse failure yields nothing: the reference pass reports it, and two complaints about one typo
 * is worse than one. The surface is `'check'` because the clock is a PROFILE decision here
 * (`transition` declares `clock: false`), and re-rejecting `now()` from the type pass would put one
 * rule in two places.
 */
/**
 * Assert ONE located expression against its site's scope profile — the node, operator, root and
 * depth dimensions the profile declares.
 *
 * Those four were asserted per site, in whatever code happened to own that site: event rules at
 * publish in the importer, transition rules and `binding.assert` at RUNTIME compile, and the new
 * `skill.rule` site nowhere at all. Doing it here means every site the table declares gets it, at
 * publish, from one place — a site added to the table cannot arrive without it.
 *
 * A parse failure yields nothing: the reference pass reports it.
 */
function scopeCheckLocatedExpression(
    located: { expression: string; profile: ScopeProfile; where: string },
): string[] {
    let ast: ExpressionAST;
    try {
        ast = parseExpression(located.expression);
    } catch {
        return [];
    }
    try {
        assertExpressionScope(ast, located.profile);
        return [];
    } catch (err) {
        const detail = err instanceof ValidationError ? err.errors.join(', ') : failureTextOf(err);
        return [`${located.where}: ${detail}`];
    }
}

function typeCheckLocatedExpression(
    located: {
        expression: string; entityName?: string; profile: ScopeProfile; where: string;
        valueFieldName?: string; subject?: ValidatableEntity;
    },
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): { readonly errors: string[]; readonly type: ExpressionType } {
    let ast: ExpressionAST;
    try {
        ast = parseExpression(located.expression);
    } catch {
        return { errors: [], type: 'unknown' };
    }
    const entity = located.subject ?? (located.entityName !== undefined
        ? allEntities.find(e => e.name === located.entityName)
        : undefined);
    const roots = located.profile.roots;
    let scope: TypeScope;
    if (roots.kind === 'closed') {
        scope = buildClosedTypeScope(roots, entity, allEntities, located.valueFieldName);
    } else {
        if (!entity) return { errors: [], type: 'unknown' };
        scope = buildTypeScope(entity, allEntities);
    }
    const analysis = analyzeTemporalExpression(ast, scope, 'check');
    // A lookup has ONE evaluator, the SQL aggregate its lowering plans, so one the lowering declines is
    // refused here, once nothing else is wrong, as a computed reverse aggregation is.
    const unreadable = analysis.errors.length === 0 && entity !== undefined && located.profile.reverseAggregation === 'lookup'
        ? lookupsOf(analysis.ast).flatMap((lookup): string[] => {
            const lowered = lowerLookup(lookup, inferExpressionType(lookup, scope), entity, allEntities);
            return lowered.kind === 'push' ? [] : [
                `lookup '${lookup.via ?? ''}.${lookup.collection}@${lookup.backRef ?? ''}.${lookup.fn}(...)' cannot be evaluated: it runs only as one SQL aggregate over the '${lookup.collection}' rows, and `
                + explainAggregationPushRefusal(lowered.refusal, lookup.collection),
            ];
        })
        : [];
    return {
        errors: [...analysis.errors, ...unreadable, ...unnamedInstantErrors(analysis.ast, options)].map(e => `${located.where}: ${e}`),
        type: analysis.type,
    };
}

/**
 * The clause refusing an expression whose result is not what its site decides on, or `null`.
 *
 * FAIL-CLOSED on a determined disagreement, NON-REGRESSIVE otherwise, as the computed pass is: an
 * `unknown` result claims nothing. That is load-bearing at a boolean site, because `and`/`or`
 * yield an OPERAND (`qty > 0 and sku` is the sku), which the type pass answers `unknown` for, and
 * a `null` literal is `unknown` too — neither is a determined disagreement.
 *
 * `declared-field-type` is `computed`'s, judged by its own pass against the field, which
 * the all-sites walk never reaches; `any` decides nothing.
 */
function expectedResultMismatch(expects: ExpectedResult, site: ExpressionSite, inferred: ExpressionType): string | null {
    if (expects !== 'boolean') return null;
    if (inferred === 'boolean' || inferred === 'unknown') return null;
    return `a '${site}' expression must yield 'boolean', and this one yields '${inferred}'`;
}

/**
 * Validate the references of EVERY expression site in a contract document — `checks`,
 * `binding.assert`, `events.rule` and `transition` — through the one site
 * table. `computed` is deliberately skipped here: it is validated by {@link validateAllComputedFields}
 * (self-reference rule + temporal algebra + cycle detection), which shares the same resolution core,
 * so walking it here too would double-report. Returns the existing `{ valid, errors }` shape — no new
 * error channel, no exceptions for control flow.
 */
export function validateContractExpressions(
    contract: ContractDocument,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): ValidationResult {
    const errors: string[] = [];
    for (const row of EXPRESSION_SITE_TABLE) {
        if (row.site === 'computed') continue;
        for (const located of row.locate(contract)) {
            // The SCOPE belt first, and if it rejected the expression the reference pass is
            // skipped. At a site whose `bare` is an explicit vocabulary the two describe the SAME
            // mistake in different words — `references unknown field 'x'` and `identifier 'x' is
            // not allowed at 'skill.rule'` — so a single typo produced two 422 messages. This file
            // states the one-complaint policy in three places; the new belt broke it.
            const scopeErrors = scopeCheckLocatedExpression(located);
            if (scopeErrors.length > 0) {
                errors.push(...scopeErrors);
                continue;
            }
            const referenceErrors = validateExpressionReferences(located.expression, {
                profile: located.profile,
                owningEntity: located.entityName,
                ...(located.subject !== undefined ? { subject: located.subject } : {}),
                allEntities,
                where: located.where,
            });
            errors.push(...referenceErrors);
            const typed = typeCheckLocatedExpression(located, allEntities, options);
            errors.push(...typed.errors);
            // The RESULT type, once nothing inside the expression is wrong — the reference pass's
            // complaints included: an unknown field still types (`'x' + nope` is a `string`), and
            // two complaints about one mistake is what this file refuses everywhere else.
            if (referenceErrors.length === 0 && typed.errors.length === 0) {
                const clause = expectedResultMismatch(located.expects, row.site, typed.type);
                if (clause) errors.push(`${located.where}: ${clause}`);
            }
        }
    }
    return { valid: errors.length === 0, errors };
}

/**
 * A display field that is a read-strategy computed field is found by a filter (the reference picker,
 * a conversation naming a record by its label) and read as a label: both are SQL over every row of
 * its entity, so the database must be able to compute it, which the computed-value authority
 * (`lowerComputedValue`) decides. One it refuses would find nothing and label nothing, so the
 * publish refuses it, saying why. A stored field, and a write-strategy one, are stored.
 */
function computedDisplayFieldErrors(contract: ContractDocument, entities: ReadonlyArray<ValidatableEntity>): string[] {
    const byName = new Map(entities.map((e) => [e.name, e] as const));
    const judge = (origin: string, targetName: string, displayField: string): string[] => {
        const target = byName.get(targetName);
        const field = target?.fields.find((f) => f.name === displayField);
        if (target === undefined || field?.compute?.strategy !== 'read') return [];
        const lowering = lowerComputedValue(displayField, target, entities);
        return lowering.kind === 'refused'
            ? [`${origin}: display_field '${displayField}' on entity '${targetName}' is computed when read, and the database cannot compute it for every row — ${lowering.reason} — so no record could be found or labelled by it`]
            : [];
    };
    return contract.entities.flatMap((entity) => [
        ...(entity.display_field !== undefined ? judge(`Entity '${entity.name}'`, entity.name, entity.display_field) : []),
        ...entity.fields.flatMap((f) => (f.display_field !== undefined && f.references !== undefined
            ? judge(`Entity '${entity.name}', field '${f.name}'`, f.references, f.display_field)
            : [])),
    ]);
}

/**
 * Validate all computed fields across all entities in a tenant.
 * Returns aggregated validation results.
 */
export function validateAllComputedFields(
    entities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): ValidationResult {
    const errors: string[] = [];

    for (const entity of entities) {
        for (const field of entity.fields) {
            if (!field.compute) continue;

            const result = validateExpression(
                field.compute.expression,
                entity.name,
                field.name,
                entities,
                options,
            );
            errors.push(...result.errors);
        }
    }

    return {
        valid: errors.length === 0,
        errors,
    };
}

/**
 * A records grant's `when: <field>` on a `read` or `list` is compiled to the SQL predicate that filters a list, so the
 * field must be one SQL evaluates for every row: the same authority a list's filter and order of a computed field ask
 * (`lowerComputedValue`). On `create`, `update` and `delete` it is judged on one record in memory, so any field is admitted.
 * A name no entity field answers is the contract validator's refusal, and is not repeated here.
 */
function whenLoweringErrors(contract: ContractDocument, entities: ReadonlyArray<ValidatableEntity>): string[] {
    const errors: string[] = [];
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records' || (grant.action !== 'read' && grant.action !== 'list')) continue;
        const condition = recordConditionOf(grant.when);
        if (condition === null || condition === undefined) continue;
        const entity = entities.find((e) => e.name === grant.name);
        if (entity?.fields.some((f) => f.name === condition.field) !== true) continue;
        const lowering = lowerComputedValue(condition.field, entity, entities, PUBLISH_PROBE);
        if (lowering.kind === 'refused') {
            errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}' says \`when: ${condition.field}\`, which SQL cannot evaluate for every row, so the ${grant.action} cannot be filtered by it: ${lowering.reason}. Grant it on a field SQL can evaluate, or move the rule to 'create', 'update' or 'delete'.`);
        }
    }
    return errors;
}

/** The person and the day a publish lowers a `when` for: whether SQL answers does not depend on which they are. */
const PUBLISH_PROBE = { actor: 'probe', asOf: 0 } as const;

/** The computed fields that read a supplied value, themselves or through another computed field. */
interface SuppliedReaders {
    readonly has: (entity: string, field: string) => boolean;
}

/** Reading a supplied value spreads along the dependency graph, to a fixpoint. */
function readersOf(entities: ReadonlyArray<ValidatableEntity>, readsIt: (expression: string) => boolean): SuppliedReaders {
    const graph = buildDependencyGraph(entities);
    const readers = new Set<string>();
    const key = (entity: string, field: string): string => `${entity}\u0000${field}`;
    for (let grown = true; grown;) {
        grown = false;
        for (const entity of entities) {
            for (const field of entity.fields) {
                if (field.compute === undefined || readers.has(key(entity.name, field.name))) continue;
                if (readsIt(field.compute.expression)
                    || graph.getDependencies({ entity: entity.name, field: field.name }).some((dep) => readers.has(key(dep.entity, dep.field)))) {
                    readers.add(key(entity.name, field.name));
                    grown = true;
                }
            }
        }
    }
    return { has: (entity, field) => readers.has(key(entity, field)) };
}

/** What a field reading each supplied value has one value per, and what a kept value would answer. */
const SUPPLIED_VALUE_RULES = [
    { name: ACTOR_BASE, per: 'reader', reads: readsActor, kept: 'keeps the first reader\'s value for every other' },
    { name: AS_OF_NAME, per: 'day', reads: readsAsOf, kept: 'keeps one day\'s value for the next' },
] as const;

/**
 * A computed field that reads `actor` or `as_of` has ONE VALUE PER READER, or per day, so nothing may keep it for the
 * record: `strategy: write` stores it in `data`, and `cache: true` (the default) keeps a read-strategy value for whoever
 * reads next. It is `strategy: read` with `cache: false`, or it is refused.
 */
function suppliedValueErrors(entities: ReadonlyArray<ValidatableEntity>): string[] {
    return SUPPLIED_VALUE_RULES.flatMap(({ name, per, reads, kept }) => {
        const readers = readersOf(entities, reads);
        return entities.flatMap((entity) => entity.fields.flatMap((field): string[] => {
            if (field.compute === undefined || !readers.has(entity.name, field.name)) return [];
            const why = `Field '${field.name}' on '${entity.name}': ${reads(field.compute.expression) ? '' : 'reads a field that '}reads '${name}', so it has one value per ${per}`;
            if (field.compute.strategy === 'write') return [`${why} and cannot be \`strategy: write\`, which stores one value in the record`];
            if (field.compute.cache !== false) return [`${why} and cannot be \`cache: true\`, which ${kept}; declare \`cache: false\``];
            return [];
        }));
    });
}

/**
 * What the field an event rule's `when` names cannot read: `actor`, since a rule is judged for no reader; and, for
 * `record.deleted`, another record, since the rule is judged once the delete has committed and took the records that hung
 * from it, so the field would be true of what is left and not of what was deleted.
 */
function eventRuleFieldErrors(contract: ContractDocument, entities: ReadonlyArray<ValidatableEntity>): string[] {
    const readers = readersOf(entities, readsActor);
    return (contract.events?.rules ?? []).flatMap((rule): string[] => {
        if (rule.when === undefined || rule.entity === undefined) return [];
        const says = `Event rule '${rule.name}' says \`when: ${rule.when}\`, but '${rule.when}'`;
        const entity = entities.find(({ name }) => name === rule.entity);
        const field = entity?.fields.find(({ name }) => name === rule.when);
        const found = rule.on !== 'record.deleted' || entity === undefined || field === undefined ? undefined : storedFieldCrossingOf(field, entity, entities);
        return [
            ...(readers.has(rule.entity, rule.when) ? [`${says} reads 'actor', the person reading a record, and an event rule has none`] : []),
            ...(found === undefined ? [] : [
                `${says} reads another record ('${found.crossing}')${found.through === undefined ? '' : `, through '${found.through}'`}, which the delete may have taken too: ` +
                'name a field that reads the deleted record alone',
            ]),
        ];
    });
}

/**
 * ADR-0153 D1 — a STORED computed field reads no `personal` value unless it is `personal` itself.
 *
 * A write-strategy computed field's result is stored in `data`, which the database reads and an
 * erasure does not reach, so a result taken over a `personal` value would be a plaintext copy of it.
 * What its expression reads is {@link keptReadOf}'s, the judge a refused check's `details` are
 * rendered through too. A read the judge cannot place is another pass's refusal of the same publish:
 * an undeclared name, an unreachable reference or collection, or a member of a computed value.
 */
function storedComputedPersonalReadErrors(entities: ReadonlyArray<ValidatableEntity>): string[] {
    const errors: string[] = [];
    for (const entity of entities) {
        // `keptReadOf`: a person's name is sealed outside `data` too, so a stored copy would keep it where no erasure reaches (ADR-0153 Amendment 15).
        const readOf = keptReadOf(entity, entities);
        for (const field of entity.fields) {
            if (field.compute?.strategy !== 'write' || field.personal === true) continue;
            let ast: ExpressionAST;
            try {
                ast = parseExpression(field.compute.expression);
            } catch {
                continue; // the syntax pass reports it
            }
            const read = readOf(ast);
            if (read?.kind !== 'personal') continue;
            errors.push(
                `Entity '${entity.name}', computed field '${field.name}' is stored (strategy: write) and reads the personal field '${read.entity}.${read.field}': ` +
                'its result is stored in `data`, where an erasure does not reach it. ' +
                `Declare '${field.name}' personal, or compute it when a record is read (strategy: read), which the model then sees as a reference unless the field declares \`model:\`.`,
            );
        }
    }
    return errors;
}

/**
 * A STORED computed field reads only its own record (the ruling of 2026-11-02): nothing rewrites
 * a copy of another record's value when that record changes, so the copy would stale for good. Followed
 * through a read-strategy field of its own record, which would otherwise carry it there.
 */
function storedComputedCrossRecordErrors(entities: ReadonlyArray<ValidatableEntity>): string[] {
    const errors: string[] = [];
    for (const entity of entities) {
        for (const field of entity.fields) {
            if (field.compute?.strategy !== 'write') continue;
            const found = storedFieldCrossingOf(field, entity, entities);
            if (!found) continue;
            const how = found.through === undefined ? '' : `, through its own read-strategy field '${found.through}'`;
            errors.push(
                `Entity '${entity.name}', computed field '${field.name}' is stored (strategy: write) and reads another record ('${found.crossing}')${how}: ` +
                'nothing rewrites a stored copy when that record changes. ' +
                `Compute '${field.name}' when a record is read (strategy: read).`,
            );
        }
    }
    return errors;
}

/**
 * Every refusal a contract's WINDOW LIMITS earn, judged whole: the parts the site table
 * locates (`max`, `where`) are reference- and type-checked there; this holds them to each other.
 *
 * - `over` is a single `reference` field of the entity: the window's key, and the record a write
 *   locks. A `reference[]` names no one record to lock.
 * - The aggregate is the reverse aggregation `<entity>@<over>.<fn>(<field>, <where>)` — the rows of
 *   this entity pointing at the same record — and it must be ONE SQL aggregate, by the same
 *   authority a computed reverse aggregation is held to ({@link decideAggregationPush}): the limit
 *   is read under the lock, in the write's transaction, where nothing evaluates it in memory. So a
 *   `where` that navigates, reads `persisted` or the clock, or a `sum` over a field SQL cannot read
 *   (a coded amount, a field computed when read, a `personal` one), is refused here.
 * - `max` yields what the aggregate yields — `number` for both `count()` and a numeric `sum` — so
 *   the runtime compares two numbers. A `max` whose type cannot be determined is refused: a limit
 *   the runtime cannot compare would refuse every write it runs on.
 *
 * A part another pass refuses (an unknown field in `where`, a `max` that does not type) is not
 * refused twice.
 */
function windowLimitErrors(
    contract: ContractDocument,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): string[] {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        const owner = allEntities.find(e => e.name === entity.name);
        if (owner === undefined) continue;
        for (const check of entity.checks ?? []) {
            if (check.limit === undefined) continue;
            const where = `Check '${entity.name}.${check.name}' limit on '${entity.name}'`;
            errors.push(...windowLimitClauses(check.limit, checkVerbsOf(check.on), owner, allEntities, options).map(c => `${where}: ${c}`));
        }
    }
    return errors;
}

function windowLimitClauses(
    limit: DocWindowLimit,
    on: ReadonlyArray<string>,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): string[] {
    const over = owner.fields.find(f => f.name === limit.over);
    if (over === undefined) return [`over names '${limit.over}', which is not a field of '${owner.name}'`];
    if (over.type !== 'reference' || over.references === undefined) {
        return [`over names '${limit.over}', a '${over.type}' field: it must be a single 'reference' field, the record the window is keyed on and a write locks`];
    }
    // The window is the rows whose stored `over` names the same record. A `personal` value is sealed
    // outside `data` and a field computed when read is never stored, so neither keys a row: the
    // window would count nothing, and a limit never counts zero.
    if (over.personal === true || over.compute?.strategy === 'read') {
        return [`over names '${limit.over}', which is ${over.personal === true ? 'personal — sealed outside the record\'s data' : 'computed when a record is read — never stored'}: no stored row can be keyed on it`];
    }
    const aggregate = parseLimitAggregate(limit.aggregate);
    if (aggregate === null) return [`aggregate '${limit.aggregate}' is not count() or sum(<field>)`];
    if (aggregate.fn === 'sum' && !owner.fields.some(f => f.name === aggregate.field)) {
        return [`aggregate '${limit.aggregate}' sums '${aggregate.field}', which is not a field of '${owner.name}'`];
    }
    const profile = profileForCheckedRows(on);
    if (limit.where !== undefined) {
        // A `where` the site table refuses — it does not parse, names what is not there, or does
        // not type — is that table's to report; refusing the aggregate it sits in too would be a
        // second complaint about one mistake.
        const located = { expression: limit.where, entityName: owner.name, profile, where: '' };
        if (scopeCheckLocatedExpression(located).length > 0
            || validateExpressionReferences(limit.where, { profile, owningEntity: owner.name, allEntities, where: '' }).length > 0) return [];
        const typedWhere = typeCheckLocatedExpression(located, allEntities, options);
        // A `where` that does not yield a boolean is the site's `expects` to refuse.
        if (typedWhere.errors.length > 0 || expectedResultMismatch('boolean', 'checks', typedWhere.type) !== null) return [];
    }
    // The lowering a write's check reads the window through, so the publish admits exactly that.
    const lowered = lowerWindowLimit(limit, owner, allEntities);
    switch (lowered.kind) {
    case 'unspelled':
        return [`aggregate '${limit.aggregate}' is not count() or sum(<field>)`];
    case 'untyped':
        return lowered.errors.map(e => `aggregate '${limit.aggregate}': ${e}`);
    case 'refused':
        return [`its window cannot be evaluated: it is read as one SQL aggregate over the '${owner.name}' rows, and `
            + explainAggregationPushRefusal(lowered.refusal, owner.name)];
    case 'not_a_number':
        return [`aggregate '${limit.aggregate}' yields '${lowered.type}': a limit bounds a number`];
    case 'push':
        break;
    }
    const located = { expression: limit.max, entityName: owner.name, profile, where: '' };
    if (scopeCheckLocatedExpression(located).length > 0
        || validateExpressionReferences(limit.max, { profile, owningEntity: owner.name, allEntities, where: '' }).length > 0) return [];
    const max = typeCheckLocatedExpression(located, allEntities, options);
    if (max.errors.length > 0) return []; // the site table's type pass reports it
    if (max.type !== 'number') {
        return [`max '${limit.max}' yields '${max.type}', and the aggregate yields 'number': a limit compares two numbers`];
    }
    return [];
}

/**
 * Every refusal a contract's EXCLUSIONS earn, judged whole; `where` is reference- and
 * type-checked by the site table, this holds the declaration to the entity:
 *
 * - `over` is a single stored `reference` field, as a window limit's is: the record a write locks.
 * - `from` is a stored `datetime` field; `to` is one, or `<datetime field> + <duration field>`.
 * - `where` must be readable in SQL as the overlap is read — the filter of a reverse aggregation
 *   over this entity, by the same authority a window limit's is ({@link lowerWindowLimit}).
 *
 * A part another pass refuses (an unknown field in `where`) is not refused twice.
 */
function exclusiveErrors(
    contract: ContractDocument,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): string[] {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        const owner = allEntities.find(e => e.name === entity.name);
        if (owner === undefined) continue;
        for (const check of entity.checks ?? []) {
            if (check.exclusive === undefined) continue;
            const where = `Check '${entity.name}.${check.name}' exclusive on '${entity.name}'`;
            errors.push(...exclusiveClauses(check.exclusive, checkVerbsOf(check.on), owner, allEntities, options).map(c => `${where}: ${c}`));
        }
    }
    return errors;
}

/** Why `name` cannot be a stored field of `type` on `owner`, or `null` when it can. */
function storedFieldFault(key: string, name: string, type: string, owner: ValidatableEntity): string | null {
    const field = owner.fields.find(f => f.name === name);
    if (field === undefined) return `${key} names '${name}', which is not a field of '${owner.name}'`;
    if (field.type !== type) return `${key} names '${name}', a '${field.type}' field: it must be a '${type}' field`;
    if (field.personal === true || field.compute?.strategy === 'read') {
        return `${key} names '${name}', which is ${field.personal === true ? 'personal — sealed outside the record\'s data' : 'computed when a record is read — never stored'}: no stored row can be compared on it`;
    }
    return null;
}

function exclusiveClauses(
    exclusion: DocExclusion,
    on: ReadonlyArray<string>,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): string[] {
    const over = owner.fields.find(f => f.name === exclusion.over);
    if (over === undefined) return [`over names '${exclusion.over}', which is not a field of '${owner.name}'`];
    if (over.type !== 'reference' || over.references === undefined) {
        return [`over names '${exclusion.over}', a '${over.type}' field: it must be a single 'reference' field, the resource a write locks`];
    }
    if (over.personal === true || over.compute?.strategy === 'read') {
        return [`over names '${exclusion.over}', which is ${over.personal === true ? 'personal — sealed outside the record\'s data' : 'computed when a record is read — never stored'}: no stored row can be keyed on it`];
    }
    const end = parseExclusiveEnd(exclusion.to);
    if (end === null) return [`to '${exclusion.to}' is not a datetime field, or <datetime field> + <duration field>`];
    const faults = [
        storedFieldFault('from', exclusion.from, 'datetime', owner),
        storedFieldFault('to', end.end, 'datetime', owner),
        ...(end.duration !== undefined ? [storedFieldFault('to', end.duration, 'duration', owner)] : []),
    ].filter((f): f is string => f !== null);
    if (faults.length > 0) return faults;
    const hours = exclusionHoursFaults(exclusion, owner, allEntities);
    if (hours.length > 0) return hours;
    if (exclusion.where === undefined) return [];
    // As a window limit's: a `where` the site table refuses is that table's to report.
    const profile = profileForCheckedRows(on);
    const located = { expression: exclusion.where, entityName: owner.name, profile, where: '' };
    if (scopeCheckLocatedExpression(located).length > 0
        || validateExpressionReferences(exclusion.where, { profile, owningEntity: owner.name, allEntities, where: '' }).length > 0) return [];
    const typed = typeCheckLocatedExpression(located, allEntities, options);
    if (typed.errors.length > 0 || expectedResultMismatch('boolean', 'checks', typed.type) !== null) return [];
    // The overlap is read as one SQL read over the rows `where` keeps: the lowering a count asks.
    const lowered = lowerWindowLimit({ over: exclusion.over, aggregate: 'count()', where: exclusion.where }, owner, allEntities);
    if (lowered.kind === 'refused') {
        return [`its interval cannot be read: the rows it excludes are read in SQL over the '${owner.name}' rows, and `
            + explainAggregationPushRefusal(lowered.refusal, owner.name)];
    }
    if (lowered.kind === 'untyped') return lowered.errors.map(e => `where '${exclusion.where}': ${e}`);
    return [];
}

/**
 * Every refusal a contract's `unique: { where }` earns: the `where` must lower to the closed
 * predicate tree a trigger evaluates ({@link lowerUniqueWhere}). A `where` that does not parse or
 * names an unknown field is the site table's to report, not refused twice.
 */
function uniqueWhereErrors(
    contract: ContractDocument,
    allEntities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): string[] {
    const errors: string[] = [];
    for (const entity of contract.entities) {
        const owner = allEntities.find(e => e.name === entity.name);
        if (owner === undefined) continue;
        for (const field of entity.fields) {
            const where = uniqueWhereOf(field.constraints);
            if (where === undefined) continue;
            // A `users` value is held by its keyed digest, written by the record's own write: no trigger here judges a claim.
            if (entity.name === 'users') {
                errors.push(`Field '${field.name}' unique where on 'users': a person's value is held by its keyed digest, which a condition cannot narrow — declare \`unique: true\``);
                continue;
            }
            // A `where` the site table refuses — unknown field or function, not a boolean — is that table's to report.
            const profile = profileForCheckedRows(['create', 'update']);
            const located = { expression: where, entityName: owner.name, profile, where: '' };
            if (scopeCheckLocatedExpression(located).length > 0
                || validateExpressionReferences(where, { profile, owningEntity: owner.name, allEntities, where: '' }).length > 0
                || typeCheckLocatedExpression(located, allEntities, options).errors.length > 0) continue;
            const lowered = lowerUniqueWhere(where, owner);
            if (lowered.kind !== 'refused') continue;
            errors.push(`Field '${field.name}' unique where on '${entity.name}': it cannot be evaluated where a record is written — ${lowered.why}`);
        }
    }
    return errors;
}

/** What {@link judgeContractExpressions} answers. */
export interface ContractExpressionJudgment {
    /** Every refusal; a computed-field cycle's is the last. */
    readonly errors: readonly string[];
    /** Whether the computed fields form a cycle: nothing that orders them can then run. */
    readonly cyclic: boolean;
}

/**
 * Every refusal a contract's expressions earn: each `computed` field (its own type pass), every other
 * site through the one site table (`checks`, `binding.assert`, `events.rule`, `transition`, …), and a
 * cycle among the computed fields. `entities` is the catalog the references resolve and type against.
 *
 * ONE JUDGMENT. The publish judges the document it was sent with it, and the contract the tenant will
 * hold after the writes; the offline validator judges a document with it. Each passes its own
 * options, so they differ only where those options say.
 */
export function judgeContractExpressions(
    contract: ContractDocument,
    entities: ReadonlyArray<ValidatableEntity>,
    options: ExpressionPublishOptions,
): ContractExpressionJudgment {
    const errors = [
        ...validateAllComputedFields(entities, options).errors,
        ...validateContractExpressions(contract, entities, options).errors,
        ...windowLimitErrors(contract, entities, options),
        ...exclusiveErrors(contract, entities, options),
        ...uniqueWhereErrors(contract, entities, options),
        ...storedComputedPersonalReadErrors(entities),
        ...storedComputedCrossRecordErrors(entities),
        ...suppliedValueErrors(entities),
        ...eventRuleFieldErrors(contract, entities),
        ...whenLoweringErrors(contract, entities),
        ...computedDisplayFieldErrors(contract, entities),
    ];
    const cycles = buildDependencyGraph(entities).detectCycles();
    if (!cycles) return { errors, cyclic: false };
    const described = cycles.map((c) => c.map((n) => `${n.entity}.${n.field}`).join(' → ')).join('; ');
    return { errors: [...errors, `Cyclic dependency detected in computed fields: ${described}`], cyclic: true };
}
