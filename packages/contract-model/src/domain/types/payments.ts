// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import type { PaymentServiceMode } from '../../parser/config-schemas.js';

/**
 * One declared payments service: the tenant's own account with a provider. Its
 * credential is never in the contract.
 */
export interface PaymentServiceDeclaration {
    readonly name: string;
    readonly provider: string;
    readonly modes: readonly PaymentServiceMode[];
    /** The one ISO 4217 currency this service charges in. */
    readonly currency: string;
    /** How long a checkout this service opens stays payable, in minutes. */
    readonly checkout_lifetime_minutes: number;
}

/** The `payments:` root: the tenant's payment provider accounts. */
export interface PaymentsConfig {
    readonly services: readonly PaymentServiceDeclaration[];
}
