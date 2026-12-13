// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The contract a tenant HOLDS, in the shape the publish's cross-declaration passes read.
 *
 * A publish judges the document it parses; a granular edit writes one row and no document, so the
 * passes that need the rest of the contract are judged again over the contract the edit leaves the
 * tenant holding (`effectiveContractRefusals`, contract-service). Each family of passes reads a
 * narrow structural shape — `EntityReferenceShape`, `EventRuleShape`, `DisclosureShape`,
 * `FlowShape`, `RootReferenceShape`, `AuthorizationRolesShape`, `ConfirmGuardShape` — that a parsed `SystemContract` is as it stands, and this is
 * the ONE adapter that makes a loaded contract all of them at once.
 *
 * ONE ADAPTER AND NOT ONE PER FAMILY, because the difference between the two sides is the same for
 * every family, and it is a difference a slip in hides: the loaded field names its type
 * `field_type`, its initial state `default_value` and its flags `is_required` and `is_personal` where the document says `type` and `default`,
 * and a mapping that dropped `type` turned only the navigation clauses of the disclosure rule red
 * (docs/measured/code/1740-…). Three copies of that mapping were three places to make the slip.
 *
 * Everything else is passed through: the loader leaves a column the document would omit absent,
 * never `null` (`mapFieldRow`, `mapEntityCatalog`), as the passes require — save `default_value`,
 * whose `null` the transition pass reads as absent. The one root the two sides hold differently is
 * the treatment: the loaded contract keeps its profiles beside it, flat, where the document nests
 * them under `treatment.profiles`.
 */

import type { TenantContract } from '../domain/types/tenant-contract.js';
import type { DisclosureShape } from './contract-validator-computed-disclosure.js';
import type { EventRuleShape, FlowShape } from './contract-validator-flow.js';
import type { ConfirmGuardShape } from './contract-validator-confirm-guards.js';
import type { ExternalToolShape } from './contract-validator-external-tool.js';
import type { AuthorizationRolesShape, EntityReferenceShape, RootReferenceShape } from './contract-validator.js';
import type { PersonalDataShape } from './contract-validator-personal.js';
import type { SyncedEntityShape } from './contract-validator-synced.js';
import type { AvailabilityShape } from './contract-validator-availability.js';
import type { SeedOwnedEntityShape } from './contract-validator-seed-owned.js';
import type { PaymentTransitionShape } from './payment-transition-validators.js';
import type { MessageEffectShape } from './message-effect-validators.js';
import type { ChannelTemplateShape } from './channel-template-validators.js';
import type { ReservedWriteShape } from './contract-validator-reserved-writes.js';
import type { RecordConditionShape } from './contract-validator-record-condition.js';

/** What {@link storedContractShapeOf} reads of a loaded contract, and nothing more of it. */
export type StoredContractSource = Pick<
    TenantContract,
    | 'entities' | 'roles' | 'authorization' | 'actions' | 'quotas'
    | 'channels' | 'flows' | 'capabilities' | 'schemas' | 'schedules' | 'events' | 'treatment' | 'profiles' | 'mcp_servers' | 'payments' | 'timezone'
>;

/** Every family's shape at once: what a stored contract becomes, and what each family reads of it. */
export type StoredContractShape =
    & EntityReferenceShape & EventRuleShape & DisclosureShape & FlowShape & RootReferenceShape & SyncedEntityShape & AvailabilityShape & SeedOwnedEntityShape & PersonalDataShape
    & AuthorizationRolesShape & ConfirmGuardShape & ExternalToolShape & PaymentTransitionShape & MessageEffectShape & ChannelTemplateShape & ReservedWriteShape & RecordConditionShape;

/** The contract a tenant holds, in the shape every cross-declaration pass reads. */
export function storedContractShapeOf(contract: StoredContractSource): StoredContractShape {
    return {
        entities: contract.entities.map((entity) => ({
            name: entity.name,
            // Whose declaration it is, and the grants a contributed one carries: what reserves its writes.
            is_system: entity.is_system,
            policies: entity.policies,
            display_field: entity.display_field,
            default_sort: entity.default_sort,
            data_subject: entity.data_subject,
            subject_field: entity.subject_field,
            sync: entity.sync,
            seed_owned: entity.seed_owned,
            checks: entity.checks,
            fields: entity.fields.map((field) => ({
                name: field.name,
                type: field.field_type,
                references: field.references,
                display_field: field.display_field,
                compute: field.compute,
                default: field.default_value,
                options: field.options,
                transitions: field.transitions,
                binding: field.binding,
                required: field.is_required,
                personal: field.is_personal,
                constraints: field.constraints,
                config: field.config,
            })),
        })),
        roles: contract.roles,
        channels: contract.channels,
        authorization: contract.authorization,
        actions: contract.actions,
        quotas: contract.quotas,
        flows: contract.flows,
        capabilities: contract.capabilities,
        schemas: contract.schemas,
        schedules: contract.schedules,
        events: contract.events,
        mcp_servers: contract.mcp_servers,
        treatment: {
            topic_scope: contract.treatment?.topic_scope,
        },
        // The payment services a transition's payment block names.
        payments: contract.payments,
        // The zone the hours of an exclusion are wall-clock in.
        timezone: contract.timezone,
    };
}
