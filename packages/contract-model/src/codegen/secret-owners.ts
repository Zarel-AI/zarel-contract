// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The owners `runtime.secrets` is generated from — both classes, composed in ONE place, so the
 * generator script and the consistency test cannot hand the generator different sets.
 *
 * Separate from `secret-kind-artifacts.ts` because that module is pure rendering over whatever it is
 * handed (its test injects phantom owners); this one reaches for the real catalog.
 */

import { secretOwningKinds } from '../parser/declaration-kinds.js';
import { RUNTIME_ROW_SECRET_OWNERS, type SecretOwners } from './secret-kind-artifacts.js';

export function secretOwners(): SecretOwners {
    return { declarations: secretOwningKinds(), runtimeRows: RUNTIME_ROW_SECRET_OWNERS };
}
