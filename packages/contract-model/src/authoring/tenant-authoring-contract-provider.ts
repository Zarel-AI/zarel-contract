// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * TenantAuthoringContractProvider — authoring-facing full-contract access
 * interface.
 *
 * Authoring/snapshot/diff/apply/publish routes MUST type their dependency
 * on this interface so runtime / governance code paths cannot accidentally
 * consume the full `TenantContract` through type inference.
 *
 * Exactly one method. No projection methods.
 */

import type { TenantContract } from '../domain/types/tenant-contract.js';

export interface TenantAuthoringContractProvider {
    getAuthoringContract(tenantName: string): Promise<TenantContract | null>;
}
