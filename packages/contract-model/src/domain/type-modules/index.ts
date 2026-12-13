// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * LLM-orchestrator domain types
 *
 * Pure domain types with no infrastructure dependencies.
 * Re-exports the Zod-derived intent types and defines port-facing interfaces.
 */

// Re-export core intent types from schemas (these ARE the domain)
export type { ChannelName, IntentStatus, ActorContext, EntityIntent, ConversationIntent, ManagementIntentType, ManagementIntent, QueryIntent, WorkflowTriggerIntent, SystemIntent, Intent, ValidationError, ValidationResult } from '../../schemas/intent.js';

// Orchestration types
export type {
    ExecutionContext,
    ReferenceLookup,
    MCPCallRecord,
    ExecutionResult,
} from './orchestration.js';

// Compilation & entity types
export type { PolicyDefinition, RoleDefinition, StateMachineTransition, EntityDefinition, ContractEntityRules, FieldDefinition, TreatmentBehavior, ConversationTurn, PendingPrerequisiteContext, CompilationContext, CompilationResult } from './compilation.js';

// Conversation types
export type { ConversationRequest, ConversationResponse, ConversationDebugInfo, ConversationDebugError, ConversationConfirmationDecision, ConversationPendingConfirmation, ConversationConnectionRequired, ConversationCeiling, ConversationFlowSteps } from './conversation.js';

// Governance types
export type {
    ActionDefinitionRuntime,
} from './actions-and-process-model-runtime.js';

// WorldState types
export type {
    EntitySnapshot,
    WorldState,
    SuppressedAction,
    ActionEnvelope,
    EnvelopeAction,
    ActionStep,
    ActionPlan,
    ReasoningStrategy,
} from './world-state.js';


// Scoring & Policy Engine types
export type {
    PreconditionResult,
    GatekeeperDecision,
} from './gatekeeper.js';

// Session types
export type {
    Session,
    SessionTurn,
    NewSessionTurn,
    TurnState,
    SessionManagerConfig,
} from './session.js';

// Response formatting types
export type {
    FormattedResponse,
    RenderedResponse,
    ReplyBodySegment,
    ReplyJsonValue,
    ReplyNotice,
    ReplySegment,
    ReplyTextSegment,
    ReplyValueSegment,
    ReplyNoticeSegment,
    ResponseFormatterContext,
    ReplyValueFormat,
    ReplyLabels,
    HiddenValueReader,
    TurnModelForm,
    TurnModelPart,
    BodyAuthor,
    StoredReply,
    StoredAnswer,
    StoredReplyRendererFor,
    StoredReplySession,
    GeneratedResponse,
} from './response.js';

// Conversation session persistence types
export type {
    ConversationSessionStatus,
    ConversationSessionRecord,
    ConversationTurnRecord,
    ConversationTurnBody,
    ConversationTurnIngress,
    ConversationActionRecord,
    ConversationSessionSummary,
    ConversationSessionWithTurns,
    ConversationSessionListFilters,
    SessionPersistOutcome,
} from './conversation-session.js';

// External MCP server runtime types
export type {
    McpServerNamespace,
    McpServerTransport,
    McpTrustLevel,
    McpServerAuthRuntime,
    McpToolPreconditionRuntime,
    McpServerRetryRuntime,
    McpToolDeclarationRuntime,
    McpServerDeclarationRuntime,
} from './mcp-server.js';
