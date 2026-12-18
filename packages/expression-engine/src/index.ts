// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Expression engine barrel export.
 */
// The grammar lives in the L0 @zarel-ai/expression-core. Re-exported here so the
// engine's long-standing public surface is unchanged for its consumers.
export {
    parseExpression,
    extractDependencies,
    ExpressionParseError,
} from '@zarel-ai/expression-core';
export { readsActor } from './reads-actor.js';
export { readFieldsReadBy, type ReadFieldsEntity } from './read-fields-read.js';
export type {
    ExpressionAST,
    LiteralNode,
    DateLiteralNode,
    DatetimeLiteralNode,
    TimeLiteralNode,
    PeriodLiteralNode,
    CalendarOpNode,
    IdentifierNode,
    MemberNode,
    BinaryNode,
    UnaryNode,
    AggregationNode,
    CallNode,
    ConditionalNode,
    BinaryOperator,
    AggregationFunction,
    FieldDependency,
} from '@zarel-ai/expression-core';

export {
    compileExpression,
    ExpressionCache,
} from './expression-compiler.js';
export type { ExpressionScope } from './expression-cache.js';
export type {
    ExecutionContext,
    CompiledExpression,
} from './expression-compiler.js';

export {
    validateExpression,
    validateAllComputedFields,
    validateContractExpressions,
    validateExpressionReferences,
    judgeContractExpressions,
    documentEntityToValidatable,
} from './expression-validator.js';
export { buildTypeScope } from './type-scope.js';
export type {
    ContractExpressionJudgment,
    DatetimeLiteralJudge,
    ExpressionPublishOptions,
    ValidationResult,
    ValidatableField,
    ValidatableEntity,
    DocumentEntityDeclaration,
    SiteReferenceValidationOptions,
} from './expression-validator.js';
export { EXPRESSION_SITE_TABLE } from './expression-site-table.js';
export type {
    ContractDocument,
    ExpectedResult,
    ExpressionSiteRow,
    LocatedExpression,
} from './expression-site-table.js';

export { resolveAggregationTarget, resolveBackChain } from './aggregation-target.js';
export type { BackChain, BackLink } from './aggregation-target.js';
export { fieldReadJudge, keptReadOf, personalReadOf, visitFieldReads } from './personal-read.js';
export { modelVisibilityIn, type ModelVisibilityIn } from './model-visibility-reads.js';
export { toValidatableEntity, type EntityDeclaration } from './validatable-entity.js';
export type { FieldFinder, PersonalRead, PersonalReadJudge, UnresolvedRead } from './personal-read.js';
export { decideAggregationPush, lowerRowPredicate } from './aggregation-push.js';
export { codedAggregateSqlOf } from '@zarel-ai/contract-model/field-types';
export { lowerComputedValue } from './computed-value-lowering.js';
export type { ComputedValueHop, ComputedValueLowering } from './computed-value-lowering.js';
export { lowerWindowLimit } from './window-limit.js';
export { lowerLookup, lookupsOf, stripWritten } from './lookup-lowering.js';
export type { LookupLowering, WrittenParameter } from './lookup-lowering.js';
export { lowerUniqueWhere, uniqueClaimOf } from './unique-where.js';
export type { UniqueClaim, UniqueLiteral, UniqueWhereLowering } from './unique-where.js';
export type { WindowLimitLowering } from './window-limit.js';
export type {
    AggregationPushDecision,
    AggregationPushRefusal,
    AggregationRows,
    EngineOnlyOperand,
    PushedAggregate,
    ScalarAggregate,
    PushedOperand,
    PushedValue,
    RowPredicateLowering,
    SqlDivergence,
    SqlReading,
    ReverseLink,
} from './aggregation-push.js';

export { DependencyGraph } from './dependency-graph.js';
export type { FieldNode } from './dependency-graph.js';
export { CyclicDependencyError } from './errors.js';

export { buildDependencyGraph } from './schema-analyzer.js';
export { computedReachOf, type ComputedReach, type ReachedTarget } from './computed-reach.js';

export {
    dateToEpoch,
    epochToISODate,
    canonicalizeTemporalFields,
    canonicalizeTimeFields,
} from './temporal.js';

export {
    analyzeTemporalExpression,
    inferExpressionType,
    fieldTypeToExpressionType,
    isCodedMagnitudeType,
} from './type-inference.js';
export type { ExpressionType, TypeScope, ExpressionSurface } from './type-inference.js';
export type { ZoneResolver, CalendarArithmetic } from './zone-resolver.js';

export {
    FUNCTION_REGISTRY,
    resolveSignature,
    resolveRuntimeSignature,
    isWallClockRecoverableOperand,
} from './function-registry.js';
export type {
    FunctionSignature,
    FunctionRegistry,
    SignatureResolution,
} from './function-registry.js';

// The pure ISO-8601 format primitives now live in L0 `@zarel-ai/core` so the
// field-type capability modules can share them; re-exported here to preserve the engine's
// public temporal API for its existing consumers (temporal-zones, record-validation, …).
export {
    STRICT_ISO_RE,
    STRICT_DATE_RE,
    STRICT_DATETIME_RE,
    STRICT_TIME_RE,
    STRICT_PERIOD_RE,
    isValidCalendarDate,
    isValidTimeOfDay,
    timeToMsOfDay,
    msOfDayToTimeString,
    timeToMs,
} from '@zarel-ai/core';

// Compiling this AST to SQL is not part of this package: it needs a database
// client, which this package does not depend on.
