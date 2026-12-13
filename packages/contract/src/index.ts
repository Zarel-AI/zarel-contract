// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `@zarel-ai/contract`: the contract language as a client uses it. ONE entry, the names below, and the language's
 * JSON Schema as `@zarel-ai/contract/schema.json`. The wide model is `@zarel-ai/contract-model` (internal, never
 * published); this package is bundled, so its tarball carries what these names need and depends on no private package.
 *
 * A name joins this list when a client imports it (`scripts/library/release-surface.mjs` declares the list and the
 * gate `lint-the-release-publishes-what-clients-consume` holds it to this file), never because the model has it.
 */

export { ContractParser, actionsOfTransitions, iterateGrants } from '@zarel-ai/contract-model/authoring';
export {
    CONTRACT_SECTION_NAMES,
    OPERATIONAL_ROOT_PREFIXES,
    WRITTEN_QUALIFIERS,
    checkVerbsOf,
    classifyOnPath,
    conditionsOfWhen,
    onPathName,
    qualifiersFor,
    replacesCarriedBy,
    sectionForRoot,
    selectAll,
    selectOnly,
    selectorOf,
    verbInputFields,
} from '@zarel-ai/contract-model/authoring/schemas';
export type { ContractSectionName, Selector, SystemContract } from '@zarel-ai/contract-model/authoring/schemas';
export { statementAction, statementQualifiers } from '@zarel-ai/contract-model/domain/types/authorization.js';
export type { Grant as ContractGrant } from '@zarel-ai/contract-model/domain/types/authorization.js';
export { asksAHuman } from '@zarel-ai/contract-model/parser/approval-schemas.js';
export { SUPPORTED_LOCALES } from '@zarel-ai/contract-model/parser/locale.js';
export { resolveFieldOptions } from '@zarel-ai/contract-model/parser/resolve-field-options.js';
export { parseContractSemantic } from './semantic.js';
export type { ContractSemantic } from './semantic.js';
export { fieldModelVisibility } from './model-visibility.js';
export type { FieldModelVisibility, ModelVisibility } from './model-visibility.js';
export { localeFromFilename, resolveReferenceDisplayField } from '@zarel-ai/contract-model/core';
export {
    checkFieldConstraints,
    fieldConstraintChecker,
    get as getFieldType,
    validateFieldConstraints,
} from '@zarel-ai/contract-model/field-types';
