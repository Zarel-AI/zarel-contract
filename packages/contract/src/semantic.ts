// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { parse } from 'yaml';
import { ContractSemanticSchema } from '@zarel-ai/contract-model/parser/semantic-schemas.js';
import type { ContractSemantic } from '@zarel-ai/contract-model/parser/semantic-schemas.js';

export type { ContractSemantic };

/**
 * Reads a contract's semantic sidecar (`<name>.i18n.<locale>.yaml`: the labels, descriptions and words a contract
 * declares for a locale) and returns it as the language states it. Throws when the document is not one.
 */
export function parseContractSemantic(yamlText: string): ContractSemantic {
    return ContractSemanticSchema.parse(parse(yamlText));
}
