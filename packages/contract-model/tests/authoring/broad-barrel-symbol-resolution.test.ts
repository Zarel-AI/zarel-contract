// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Broad-barrel backwards-compatibility smoke test (Spec C / US1 / T011a).
 *
 * After Spec C splits the broad authoring barrel into four sub-surfaces, the
 * broad `@zarel-ai/contract-model/authoring` barrel must continue to
 * resolve every symbol it resolved pre-Spec-C — otherwise existing consumers
 * break at the point of import.
 *
 * This file imports a representative cross-section of authoring-surface
 * symbols from the broad barrel. A typo or dropped re-export anywhere in the
 * sub-surface barrels fails this test at compile time (ts-jest).
 *
 * The list is not exhaustive (the authoring surface is hundreds of symbols);
 * it's a representative sample drawn from sub-surface-symbol-inventory.md.
 */

// Type-only re-exports (most numerous category).
import type {
    // From domain/types/* via export * cascade
    ContractEntity,
    FieldRecord,
    PolicyRecord,
    EntityRecord,
    RoleDefinition,
    RoleRecord,
    TenantContract,
    // Enum-like type aliases
    PolicyAction,
    FieldType,
    // Compilation context family
    CompilationContext,
    CompilationResult,
    EntityDefinition,
    // Serializer-canonical types
    AgentSurfaceConfig,
    FlowSections,
    // TenantAuthoringContractProvider (Spec A interface)
    TenantAuthoringContractProvider,
} from '../../src/authoring/index.js';

// Runtime-value re-exports.
import {
    // Parser
    ContractParser,
    // Serializer
    EntitySerializer,
    // Intent-foundation Zod schemas
    ActorContextSchema,
    BaseIntentSchema,
} from '../../src/authoring/index.js';

describe('broad authoring barrel — backwards compatibility', () => {
    it('resolves runtime values that existed pre-Spec-C', () => {
        expect(typeof ContractParser).toBe('function');
        expect(typeof EntitySerializer).toBe('function');
        expect(ActorContextSchema).toBeDefined();
        expect(BaseIntentSchema).toBeDefined();
    });

    it('resolves type aliases that existed pre-Spec-C', () => {
        // Compile-time-only assertion: the file fails to compile if any of
        // the imported types is missing from the broad barrel.
        const _types: ReadonlyArray<unknown> = [
            // Force the imports above to be referenced for ts-jest.
            null as unknown as ContractEntity,
            null as unknown as FieldRecord,
            null as unknown as PolicyRecord,
            null as unknown as EntityRecord,
            null as unknown as RoleDefinition,
            null as unknown as RoleRecord,
            null as unknown as TenantContract,
            null as unknown as PolicyAction,
            null as unknown as FieldType,
            null as unknown as CompilationContext,
            null as unknown as CompilationResult,
            null as unknown as EntityDefinition,
            null as unknown as AgentSurfaceConfig,
            null as unknown as FlowSections,
            null as unknown as TenantAuthoringContractProvider,
        ];
        expect(_types.length).toBe(15);
    });
});
