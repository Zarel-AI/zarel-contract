// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import type { PolicyRecord } from './domain/types/index.js';
import type { SystemContract } from './parser/index.js';
import { isPseudoRole } from './parser/reserved-roles.js';

export function extractRolesFromPolicies(policies: PolicyRecord[]): SystemContract['roles'] {
    const roleMap = new Map<string, SystemContract['roles'][number]>();

    for (const policy of policies) {
        // Skip ALL pseudo-roles (`owner`/`public`) — neither is a
        // declared, serializable tenant role.
        if (isPseudoRole(policy.role)) continue;
        if (!roleMap.has(policy.role)) {
            // Structural role row carries no semantic content;
            // label/description live in `*.i18n.<locale>.yaml` siblings.
            roleMap.set(policy.role, {
                name: policy.role,
                auto_assign: false,
                assumable: false,
            });
        }
    }

    return Array.from(roleMap.values());
}
