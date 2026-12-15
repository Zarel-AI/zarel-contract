// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// Parser barrel — re-exports all schemas, types, and ContractParser

export { SlugSchema, SLUG_PATTERN, SLUG_MAX_LENGTH, ENTITY_NAME_MAX_LENGTH, FIELD_NAME_MAX_LENGTH, EntityNameSchema, FieldNameSchema } from './common.js';

// Reserved-role vocabulary (single source of truth).
export {
    PSEUDO_ROLE_NAMES, BUILT_IN_ROLE_NAMES, isPseudoRole,
    ROLE_NAME_PATTERN, ROLE_NAME_MESSAGE,
    // The declared-role name vocabulary — exported so the contract-plane REST DTO
    // derives `ceiling[]` from it instead of re-typing a pattern.
    RoleNameSchema,
} from './reserved-roles.js';
export type { PseudoRoleName, UserRoles } from './reserved-roles.js';

export { TransitionEndpointsSchema, TRANSITION_ARROW, TransitionRefSchema, TRANSITION_FIELD_SEPARATOR, transitionRefOf, parseTransitionRef, grantOpensTransition, grantDecidesTransition } from './transition-ref-schema.js';
export type { TransitionEndpoints, TransitionRef } from './transition-ref-schema.js';

export { type EntityProperty, type FieldProperty, FieldSchema, StateTransitionSchema, StateTransitionObjectSchema, ToolHintsSchema, EntitySchema, RoleSchema, assertSupportedConstraints, ENTITY_FIELD_TYPES } from './entity-schemas.js';

export { AuthorizationSchema, grantStatementsSchema } from './authorization-schemas.js';


export {
    PreconditionRuleSchema,
    ActionEffectWriteSchema, ActionEffectsSchema, ActionDefinitionSchema,
    ENFORCEMENT_MODES, EnforcementSchema,
} from './actions-and-process-model-schemas.js';

// `RuntimeConfigSchema` is gone — the block dissolved into roots.
// `MergeableTreatmentSchema` is the override set; `TreatmentSchema` is the root
// (Mergeable + profiles + rails); `RailsSchema` is the non-overridable half.
export { LLMProviderConfigSchema, LLMProviderConfigBaseSchema, LLMServiceItemSchema, ModelServiceNameSchema, EmbeddingsConfigSchema, PaymentsConfigSchema, PAYMENT_SERVICE_MODES, PAYMENT_CHECKOUT_LIFETIME_MINUTES, type PaymentServiceMode, TreatmentBehaviorSchema, MergeableTreatmentSchema, BaselineTreatmentSchema, TreatmentSchema, ProfileSchema, QuotaEntrySchema, QuotasConfigSchema, CompositeWriteSchema, COMPOSITE_WRITE_CEILING, DriftDetectionConfigSchema, TopicScopeDeclarationSchema, HardRefusalsDeclarationSchema, HARD_REFUSAL_THRESHOLD_CEILING, MetadataSchema, BrandingSchema, ToneSchema, VerbositySchema, FormatTypeSchema, EnvelopeSchema, TreatmentStyleSchema, TreatmentFormatSchema, CoercionRailsSchema, SafetyRailsSchema, RailsSchema, TreatmentOutputSchema, TimezoneSchema } from './config-schemas.js';

export {
    IdentitySchema, IdentityRecoverySchema, RecoveryMethodKindSchema, RECOVERY_METHOD_KIND_VALUES,
    IdentityUpstreamSchema, IDENTITY_UPSTREAM_KIND_VALUES, RESERVED_UPSTREAM_NAME, GOOGLE_ISSUER, resolveUpstreamIssuer,
} from './identity-schema.js';
export type { IdentityConfig, IdentityUpstream, IdentityUpstreamKind } from './identity-schema.js';

// Retired keys rejected with a directed message naming the successor.
export { findRetiredKeys } from './retired-keys.js';
// The same directed-message rule for a retired precondition OPERATOR. The per-array
// form is what the granular `/contract/actions` door uses — it has no document to walk.
export { findRetiredOpsInPreconditions } from './retired-keys.js';

// External MCP server declarations
export { McpServerNamespaceSchema, McpServerTransportSchema, McpTrustLevelSchema, MCP_AUTH_TYPES_BY_AS, mcpAuthPairRefusal, McpServerAuthSchema, MCP_CLIENT_REGISTRATIONS, McpAuthScopesSchema, mcpServerAuthColumns, mcpServerAuthOf, McpToolPreconditionSchema, McpToolNameSchema, McpToolDeclarationSchema, McpServerRetrySchema, McpServerDeclarationSchema } from './mcp-server-schemas.js';
export type { McpServerAuth, McpServerAuthColumns, McpClientRegistration } from './mcp-server-schemas.js';

export { TransientSchemaDefinitionSchema, SchemaDeclarationSchema, FlowCapabilityDefinitionSchema, FlowPolicyActionSchema, FlowTriggerSchema, FlowStepErrorSchema, FlowStepSchema, FlowCompletionSchema, FlowDefinitionSchema, FlowConstraintSchema } from './flow-schemas.js';

export {
    EventNameSchema,
    EventPayloadSchema,
    WebhookEffectSchema, FlowEffectSchema, MessageEffectSchema, FlowEffectAsRoleSchema, FlowEffectPayloadSchema,
    EventEffectSchema,
    RecordCreatedRuleSchema, RecordUpdatedRuleSchema, RecordDeletedRuleSchema, RecordDueRuleSchema, DueOffsetSchema,
    StateTransitionedRuleSchema,
    SystemEventRuleSchema,
    EventRuleSchema, EventsSectionSchema,
} from './event-schemas.js';

export {
    SystemContractSchema, SystemEntitySchema, SystemSpecSchema,
    normalizeContract,
} from './contract-schema.js';
export { sectionForRoot } from './section-for-root.js';
export { REPLACEABLE_ROOTS, ImportReplacesSchema, ImportAddsSchema, carriedRoots, resolveImportReplaces, replacesCarriedBy, importScopeOf } from './import-replaces.js';
export type { ReplaceableRoot, ImportReplaces, ImportAdds, ResolvedReplaces } from './import-replaces.js';
export type { SystemContract, ContractRootName, SystemSpec, MergedContract } from './contract-schema.js';

export {
    validateContract,
    validateReferenceTargets, validateOptionSources, validateDisplayFields, validateDefaultSorts, validateFieldTransitions,
    entityReferenceViolations, authorizationViolations,
    validateActionReferences, rootReferenceViolations,
    validateSchemaDerivations,
    validateFlowStepActionRefs, validateCapabilitySchemaRefs,
    validateCapabilityNames, validateFlowStepCapabilities, validateFlowDAGs,
    validateCapabilityUsage, validateHeadlessFlowReachability,
    validateEventDefinitions, eventRuleViolations, flowViolations,
} from './contract-validator.js';

// A field's default is a value of its type, judged over a document or a field about to be stored.
export { fieldDefaultViolation, type DefaultJudgedField } from './contract-validator-field-defaults.js';

// The payment blocks on transitions, judged over a document or a stored contract.
export { NO_CONTRIBUTED_NAMES, type ContributedNameSet } from './contributed-names.js';
export { paymentTransitionViolations, PAYMENTS_ROLE, type PaymentTransitionShape } from './payment-transition-validators.js';
export { PAYMENT_KINDS, OPENS_KEYS, OPERATIONS, OPERATION_NAMES, operationDeclaration, operationIssues, opensOf, type OperationDeclaration, type Opens, type PaymentBlockKey, type PaymentKind } from './payment-transition-schemas.js';
// What a transition's `opens` derives, and the serializer's way back to what an author wrote.
export { authoredOperationViolations, deriveOperationEdges, derivedEdgeNames, withoutDerived, OPERATION_OUTCOME_ROLE } from './derive-operation-edges.js';

// ADR-0152 D5 — an external tool's `reference` argument, judged over a document or a stored contract.
export { mcpToolInputReferenceViolations, referenceInputRefusals, type McpToolInputReferenceShape } from './mcp-server-validators.js';
export type {
    ValidateContractOptions, EntityReferenceShape, EntityReferenceField, RootReferenceShape,
    EventRuleShape, FlowShape,
} from './contract-validator.js';
// A `personal` field and its data subject (ADR-0153), judged over a document or a stored contract.
export {
    personalDataViolations, validatePersonalData, unclassifiedPersonalFieldViolations, requiresPersonalClassification, validatePersonalFieldClassification, publishedFieldChangeRefusals, publishedSubjectChangeRefusals,
    type PersonalDataShape, type PersonalDataField, type PublishedFieldChange, type PublishedSubjectChange,
} from './contract-validator-personal.js';
// An entity mirroring an external system (ADR-0152 D6), judged over a document or a stored contract.
export { availabilityViolations, validateAvailability, type AvailabilityShape } from './contract-validator-availability.js';
export { syncedEntityViolations, validateSyncedEntities, type SyncedEntityShape } from './contract-validator-synced.js';
export { seedOwnedEntityViolations, validateSeedOwnedEntities, type SeedOwnedEntityShape } from './contract-validator-seed-owned.js';
// A transition names the actions that may take it, judged over a document or a stored contract.
export { recordConditionViolations, validateRecordConditions, type RecordConditionShape } from './contract-validator-record-condition.js';
export { actionsOfTransitions, actionNamesOf, type TransitionAction, type TransitionActionsSource } from './transition-actions.js';
export { reservedWritersOf, reservedWriteViolations, type ReservableEntity, type ReservedWriteShape } from './contract-validator-reserved-writes.js';
// A channel that delivers only a reply's text, given a reply that is a document.
export { messageEffectViolations, type MessageEffectShape } from './message-effect-validators.js';
export { channelTemplateViolations, type ChannelTemplateShape } from './channel-template-validators.js';
export { documentReplyDeliveryViolations, type ReplyDeliveryShape } from './contract-validator-reply-delivery.js';
// The action surface's rules as refusals, judged over the contract a granular edit leaves.
export { actionSurfaceViolations } from './contract-validator-action-surface.js';
// The ONE adapter from a loaded contract to every cross-declaration pass's shape.
export { storedContractShapeOf, type StoredContractShape, type StoredContractSource } from './contract-validator-stored.js';

// The publish path runs `toolNameCollisions` over the EFFECTIVE contract and must refuse
// in the same words this validator does, so the prose is exported rather than restated there.
export { describeToolNameCollision, describeEffectiveContractCollisions } from './contract-validator-tool-names.js';
// The same holds for the read-computed disclosure rule: the publish judges the stored
// contract with the rule itself, never a copy of it.
export { computedFieldDisclosureViolations, type DisclosureShape, type DisclosureField } from './contract-validator-computed-disclosure.js';

export { ContractParser } from './contract-parser.js';

export {
    ContractSemanticSchema,
    SemanticFieldSchema,
    SemanticEntitySchema,
} from './semantic-schemas.js';
export type { ContractSemantic, SemanticFieldBlock, SemanticLabelBlock, SemanticOptionalBlock, SemanticEntityBlock } from './semantic-schemas.js';

// The cross-root reference carrier. Exported because the
// PERSISTENCE seam validates two of the reference classes (`channels[].profile`,
// `channels[].ceiling[]`), which need full tenant state a parse cannot see, and
// must report in the same shape as the parse-time ones.
export {
    CrossRootReferenceCollector,
    renderCrossRootReference,
    PATH_IS_THE_COORDINATE,
    type CrossRootReference,
    type HumanCoordinate,
} from './reference-error.js';

// The declaration-kind catalog: the single source the reset scope,
// the round-trip gate, the composition merge and the secret store all derive from.
export * from './quota-resolution.js';
export * from './declaration-kinds.js';
export * from './resolve-field-options.js';
export { webhookPayloadViolations } from './contract-validator-webhook-payload.js';
export { selectorOf, selectAll, selectNone, only as selectOnly, type Selector } from './selector-schema.js';
