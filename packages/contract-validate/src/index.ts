// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-validate
 *
 * Local, offline validation of Zarel contracts, written in YAML.
 *
 * It reuses the SAME code the deploy-time importer runs — `ContractParser.parse`
 * (Zod schema + cross-entity semantic checks) plus the expression engine's
 * computed-field expression and cross-entity cycle detection — so a contract
 * that validates here validates at deploy. There is no reimplementation: this
 * module only orchestrates the canonical validators and adapts data shapes.
 *
 * No database, no network, no API key.
 */

import { ZodError } from 'zod';
import { ValidationError } from '@zarel-ai/core';
// Narrow sub-surface (not the broad `@zarel-ai/contract-model/authoring` barrel, which
// is reserved for the callers that carry the whole contract as data).
import { ContractParser, messageEffectViolations, paymentTransitionViolations, validateContract } from '@zarel-ai/contract-model/authoring/validators';
import type { ContributedNameSet, SystemContract } from '@zarel-ai/contract-model/authoring/validators';
import type { AuthorizationConfig } from '@zarel-ai/contract-model/domain/types/authorization.js';
// A deep subpath import (not the barrel): the barrel re-exports the SQL
// query-compiler, which pulls in knex + DB drivers. The validator module is pure
// (no DB/network), keeping the bundled validator self-contained.
import {
    judgeContractExpressions,
    type ExpressionPublishOptions,
    type ValidatableEntity,
} from '@zarel-ai/expression-engine/validator';

import { datetimeLiteralNamesAnInstant } from '@zarel-ai/temporal-zones';

/**
 * The options publish passes, so a datetime literal that names no instant is refused here, by the
 * same judge, rather than first at publish. Zone rules come from the host's `Intl` data: a Node
 * without full ICU, or with an older or newer time-zone release than the server, can judge a
 * literal differently, and publish is the judgement that decides.
 */
const OFFLINE: ExpressionPublishOptions = { datetimeLiteral: datetimeLiteralNamesAnInstant };

export { CONTRIBUTED_NAMES } from './contributed-names.generated.js';
export type { ContributedNameSet };

export interface ValidateResult {
    ok: boolean;
    errors: string[];
    /** Non-blocking advisory findings (contract hygiene). Do not affect `ok`. */
    warnings: string[];
}

/**
 * Adapt a parsed contract's entities into the shape the expression engine's
 * computed-field validators expect. Pure data mapping — mirrors the importer's
 * own adaptation so the two paths stay in lockstep.
 */
function toValidatableEntities(contract: SystemContract): ValidatableEntity[] {
    return contract.entities.map((e) => ({
        name: e.name,
        fields: e.fields.map((f) => ({
            name: f.name,
            type: f.type,
            references: f.references,
            compute: f.compute ? { expression: f.compute.expression, strategy: f.compute.strategy, cache: f.compute.cache } : undefined,
            personal: f.personal === true,
        })),
    }));
}

/**
 * Validate a Zarel contract YAML document. `contributed` is the roles and entities the installed
 * capabilities contribute, REQUIRED and never guessed: this validator is published and imports no
 * installed capability, so every caller hands it the generated manifest, `CONTRIBUTED_NAMES`.
 * Returns `ok: true` with an empty
 * error list when the contract would be accepted by the importer, otherwise
 * `ok: false` with human-readable messages.
 */
export function validateContractYaml(
    yamlContent: string,
    contributed: ContributedNameSet,
    /** The tenant's stored grants, for a document that carries none — a draft. */
    storedAuthorization?: AuthorizationConfig,
): ValidateResult {
    // Required at run time too: this package is published and a plain-JS caller is not held by the
    // compiler, and a silent empty set would report `unresolved role payments` on every payments contract.
    if (!Array.isArray(contributed?.roles) || !Array.isArray(contributed?.entities)) {
        throw new TypeError('validateContractYaml needs the contributed names as its second argument: pass CONTRIBUTED_NAMES');
    }
    let contract: SystemContract;
    try {
        // `validateContract` runs twice here, once inside `parse` and once below for the warnings, and
        // both are handed the roles and entities the installed capabilities contribute: a document
        // never declares them (publish refuses a redeclaration, `contributedDeclarationRefusals`, and so does this validator), so without
        // them every use of one reads as unresolved.
        contract = ContractParser.parse(yamlContent, { contributedNames: contributed, ...(storedAuthorization === undefined ? {} : { storedAuthorization }) });
    } catch (e) {
        return { ok: false, errors: formatParseError(e), warnings: [] };
    }

    // A document never declares a contributed name: publish REFUSES one, so the offline judge, and
    // the assistant's stage-time judge over it, refuse it in the same words rather than first at apply.
    const errors: string[] = [
        ...contract.entities.filter((e) => contributed.entities.includes(e.name))
            .map((e) => `entities: '${e.name}' is contributed by the platform; a contract does not declare it (entity/${e.name}).`),
        ...contract.roles.filter((r) => contributed.roles.includes(r.name))
            .map((r) => `roles: '${r.name}' is contributed by the platform; a contract does not declare it (role/${r.name}).`),
    ];
    const warnings = validateContract(contract, { contributedNames: contributed, ...(storedAuthorization === undefined ? {} : { storedAuthorization }) }).map((w) => w.message);

    const validatable = toValidatableEntities(contract);

    // The judgment the publish runs over the document and over the contract it would store —
    // computed fields, every expression site, computed cycles. Delegated, not reimplemented, so the
    // offline validator stays in lockstep with publish.
    errors.push(...judgeContractExpressions(contract, validatable, OFFLINE).errors);

    // The payment blocks on transitions, judged over the whole document as publish judges
    // them over the stored contract (design §4.4). Whether a provider is installed is the deployment's
    // to answer, so it stays with publish.
    // Who takes a transition is a grant, so a draft carrying none is judged beside the stored grants, as publish does.
    errors.push(...paymentTransitionViolations(storedAuthorization === undefined ? contract : { ...contract, authorization: [...storedAuthorization, ...(contract.authorization ?? [])] }, contributed));

    // A `message` effect over the whole document. Whether its channel's transport sends one is the installed set's, so it stays with publish.
    errors.push(...messageEffectViolations(contract));

    return { ok: errors.length === 0, errors, warnings };
}

function formatParseError(e: unknown): string[] {
    if (e instanceof ZodError) {
        return e.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    }
    if (e instanceof ValidationError) {
        return e.errors.length > 0 ? e.errors : [e.message];
    }
    if (e instanceof Error) {
        return [e.message];
    }
    return [String(e)];
}
