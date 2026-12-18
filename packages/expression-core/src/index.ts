// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The Zarel expression language — Layer 0.
 *
 * Grammar, AST and compiler. No I/O, no registry data: everything the compiler must consult
 * that is *data* arrives through the DI ports in `ports.ts`, supplied by L1
 * (`@zarel-ai/expression-engine`) at composition.
 */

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
} from './expression-ast.js';
export { datetimeLiteralText, datetimeLiteralsOf, extractDependencies, MAX_BACK_REF_LINKS, backRefOf, backRefLinks, WRITTEN_ROOT, flattenReference } from './expression-ast.js';

export { parseExpression } from './parser.js';
export { tokenize, ExpressionParseError } from './tokenizer.js';
export type { Token, TokenKind } from './tokenizer.js';

export { createCompiler, createRecordContext, wallClockOfClock } from './compiler.js';

export { assertResolved, failClosedBinary, failClosedUnary, isNullish, toNumber, equalValues } from './evaluation-mode.js';
export type { EvaluationMode } from './evaluation-mode.js';

export { magnitudeApplies, applyMagnitude } from './coded-magnitude.js';


export type {
    CalendarArithmetic,
    CalendarAnchorKind,
    CompiledExpression,
    CompilerPorts,
    ExecutionContext,
    RuntimeFunctionSignature,
} from './ports.js';

export {
    EXPRESSION_SITES,
    OWN_FIELDS,
    PERSISTED_BASE,
    MCP_ARGS_BASE,
    ACTOR_BASE,
    ACTOR_MEMBERS, ACTOR_NAME_MEMBER, ACTOR_PRESENT_MEMBER, ACTOR_ROLES_MEMBER, ACTOR_HAS_ROLE, CHECK_ACTOR_MEMBERS,
    EVENT_TRIGGERS,
    assertExpressionScope,
    profileFor,
    profileForEventTrigger,
    profileForCheck,
    profileForCheckedRows,
    profileForSkillRule,
    triggerResolvesPersisted,
} from './scope-profile.js';
export { rootOf, closedRootOf, isSingleRoot, entityReachedBy, admitsMemberRoot, admitsAnyMemberRoot, ambiguousRootClause, describeMemberBases } from './expression-root.js';
export type { RecordReachOf, Root, RootEntity, RootField, RootScope } from './expression-root.js';

export type {
    ActorMember,
    MemberBase,
    EventTrigger,
    ExpressionOperator,
    ExpressionSite,
    ParserNodeType,
    RootProfile,
    ScopeProfile,
} from './scope-profile.js';

export {
    RESERVED_WORDS,
    reservedWordError,
} from './reserved-words.js';
export type { NameKind } from './reserved-words.js';
