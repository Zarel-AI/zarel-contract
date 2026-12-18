// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ElementType — bounded enum of contract elements whose locale-bearing
 * content is persisted in `contract."semantics/labels"`.
 *
 * Each value names a kind of element that previously carried inline
 * locale content via the `i18n JSONB` column. The 27 values were derived
 * mechanically from every `i18n JSONB` column of the database schema, plus the
 * three sub-element kinds added afterwards, plus the three LLM-service
 * kinds discovered mid-flight (added after the original 22 were enumerated).
 */

export type ElementType =
    | 'tenant_metadata'
    | 'entity'
    | 'field'
    | 'check'
    | 'transition'
    | 'role'
    | 'action'
    | 'capability'
    | 'flow'
    | 'flow_step'
    | 'flow_on_completion'
    | 'flow_on_error'
    | 'channel_template'
    | 'schema'
    | 'schema_property'
    | 'constraint'
    | 'event'
    | 'mcp_server'
    | 'mcp_allowed_tool'
    | 'mcp_tool_input'
    | 'mcp_tool_output'
    | 'contract_policy'
    | 'runtime_entity_policy'
    | 'runtime_flow_policy'
    | 'enum_value'
    | 'llm_service'
    | 'contract_llm_service_policy'
    | 'runtime_llm_service_policy'
    | 'topic_refusal'
    | 'identity_upstream';

/**
 * The one `element_name` of a `tenant_metadata` row. The row's tenant is its `tenant_name`, so
 * the element is named by what it is and never by a second copy of the tenant's name, which carries
 * `-` where every element name is a slug. `chk_semantics_tenant_metadata_element` says the same.
 */
export const TENANT_METADATA_ELEMENT_NAME = 'tenant';

/**
 * Bounded closed set of every element_type the platform persists semantic
 * content for. Used at write time to reject ad-hoc values.
 */
export const ELEMENT_TYPES: readonly ElementType[] = Object.freeze([
    'tenant_metadata',
    'entity',
    'field',
    // Entity `checks[]`: a `confirm` guard's prompt is
    // server-resolved from its own semantics, so the guard needs an identity here.
    // Keyed entity + check name, exactly as `field` keys entity + field name.
    'check',
    'transition',
    'role',
    'action',
    'capability',
    'flow',
    'flow_step',
    'flow_on_completion',
    // A `respond_to_user` step's error reply: keyed flow + step name.
    'flow_on_error',
    // A channel template's body in one locale: keyed channel + `<template id>.<version>`.
    'channel_template',
    'schema',
    'schema_property',
    'constraint',
    'event',
    'mcp_server',
    'mcp_allowed_tool',
    // An external tool's declared argument: keyed namespace + `<tool>.<input>`.
    'mcp_tool_input',
    // An external tool's declared output: keyed namespace + `<tool>.<output>`.
    'mcp_tool_output',
    'contract_policy',
    'runtime_entity_policy',
    'runtime_flow_policy',
    'enum_value',
    'llm_service',
    'contract_llm_service_policy',
    'runtime_llm_service_policy',
    'topic_refusal',
    // An identity upstream's sign-in button label: keyed by the upstream's name.
    'identity_upstream',
] as const);

/**
 * Subset of ElementType values that carry a non-NULL `sub_name` in
 * `contract."semantics/labels"`. Used by validation in
 * `SemanticsLabelsRepository.writeBatch` and by encode/decode in
 * `runtime/semantics-key.ts`.
 */
export const ELEMENT_TYPES_WITH_SUB_NAME: readonly ElementType[] = Object.freeze([
    'field',
    'check',
    // Entity `checks[]`: a `confirm` guard's prompt is
    // server-resolved from its own semantics, so the guard needs an identity here.
    // Keyed entity + check name, exactly as `field` keys entity + field name.
    'check',
    'transition',
    'enum_value',
    'flow_step',
    'flow_on_completion',
    'flow_on_error',
    'channel_template',
    'schema_property',
    'mcp_allowed_tool',
    'mcp_tool_input',
    'mcp_tool_output',
] as const);

export function isElementType(value: string): value is ElementType {
    return (ELEMENT_TYPES as readonly string[]).includes(value);
}

export function elementTypeRequiresSubName(value: ElementType): boolean {
    return (ELEMENT_TYPES_WITH_SUB_NAME as readonly ElementType[]).includes(value);
}
