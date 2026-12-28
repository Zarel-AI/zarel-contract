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
import { ValidationError, ownValue } from '@zarel-ai/core';
// Narrow sub-surface (not the broad `@zarel-ai/contract-model/authoring` barrel, which
// is reserved for the callers that carry the whole contract as data).
import { ContractParser, channelTemplateViolations, deriveOperationEdges, messageEffectViolations, paymentTransitionViolations, validateContract } from '@zarel-ai/contract-model/authoring/validators';
import type { ContributedNameSet, SystemContract } from '@zarel-ai/contract-model/authoring/validators';
import type { AuthorizationConfig } from '@zarel-ai/contract-model/domain/types/authorization.js';
import { installedContributedNames } from '@zarel-ai/contract-model/domain/provenance/producer-rule.js';
// A deep subpath import (not the barrel): the barrel re-exports the SQL
// query-compiler, which pulls in knex + DB drivers. The validator module is pure
// (no DB/network), keeping the bundled validator self-contained.
import {
    documentEntityToValidatable,
    judgeContractExpressions,
    type ExpressionPublishOptions,
} from '@zarel-ai/expression-engine/validator';

import { judgeSemanticSidecars } from '@zarel-ai/contract-model/parser/semantic-sidecars.js';
import type { StructuralContract } from '@zarel-ai/contract-model/parser/structural-resource-index.js';
import { datetimeLiteralNamesAnInstant } from '@zarel-ai/temporal-zones';
import { INSTALLED_TEMPLATE_FIELDS, INSTALLED_TRANSPORT_FACTS } from './installed-template-fields.generated.js';

/**
 * The options publish passes, so a datetime literal that names no instant is refused here, by the
 * same judge, rather than first at publish. Zone rules come from the host's `Intl` data: a Node
 * without full ICU, or with an older or newer time-zone release than the server, can judge a
 * literal differently, and publish is the judgement that decides.
 */
const OFFLINE: ExpressionPublishOptions = { datetimeLiteral: datetimeLiteralNamesAnInstant };

export type { ContributedNameSet };

export interface ValidateResult {
    ok: boolean;
    errors: string[];
    /** Non-blocking advisory findings (contract hygiene). Do not affect `ok`. */
    warnings: string[];
    /**
     * Whether the contract's locale sidecars were judged. They are judged ONLY when the caller passes them (`semanticByLocale`): a
     * document validated alone says `'not-judged'`, and a sidecar publish refuses (a key the contract does not declare, a file that
     * does not parse, a canonical template body) passes it. `ok` then holds of the structural document only, so a caller that has
     * sidecars reads this and passes them. The CLI reads the files beside the contract and so always says `'judged'`.
     */
    sidecars: 'judged' | 'not-judged';
}

/**
 * Adapt a parsed contract's entities into the shape the expression engine's
 * computed-field validators expect. Pure data mapping — mirrors the importer's
 * own adaptation so the two paths stay in lockstep.
 */

/**
 * Validate a Zarel contract YAML document. `contributed` is the roles and entities the installed
 * capabilities contribute: by default the producer rule's answer (`installedContributedNames`, the
 * manifest generated from the installed bundles), since this validator is published and imports no
 * installed capability; a caller judging against another set (a test of an empty one) passes it.
 * Returns `ok: true` with an empty
 * error list when the contract would be accepted by the importer, otherwise
 * `ok: false` with human-readable messages.
 */
export function validateContractYaml(
    yamlContent: string,
    contributed: ContributedNameSet = installedContributedNames(),
    /** The tenant's stored grants, for a document that carries none — a draft. */
    storedAuthorization?: AuthorizationConfig,
    /**
     * The contract's locale sidecars (`<name>.i18n.<locale>.yaml`), locale → YAML text. Judged as publish judges them: a sidecar
     * of any locale that is invalid, names what the contract does not declare, or carries a canonical template body is refused.
     * OMITTED, none is judged and the result says so (`sidecars: 'not-judged'`); pass an empty map to judge a contract that has none.
     */
    semanticByLocale?: ReadonlyMap<string, string>,
    /**
     * The tenant's owner role(s), which no contract declares: the platform provisions it, so its labels are the platform's too: a
     * sidecar that states one is refused, with this name the refusal says the platform produces it. Publish reads it off the tenant; offline only the caller knows it. Judged with the sidecars.
     */
    ownerRoleNames?: ReadonlyArray<string>,
    /**
     * What the tenant already stores, as far as the caller knows it (an export's structural half): a sidecar exported whole may
     * label what a fragment omits, and publish judges it over the contract the publication leaves. Judged with the sidecars.
     */
    stored?: StructuralContract,
): ValidateResult {
    // Held at run time too: this package is published and a plain-JS caller is not held by the compiler,
    // and a malformed set would report `unresolved role payments` on every payments contract.
    if (!Array.isArray(contributed.roles) || !Array.isArray(contributed.entities)) {
        throw new TypeError('validateContractYaml: the contributed names are a { roles, entities } of name lists');
    }
    let contract: SystemContract;
    try {
        // `validateContract` runs twice here, once inside `parse` and once below for the warnings, and
        // both are handed the roles and entities the installed capabilities contribute: a document
        // never declares them (publish refuses a redeclaration, `contributedDeclarationRefusals`, and so does this validator), so without
        // them every use of one reads as unresolved.
        contract = ContractParser.parse(yamlContent, { contributedNames: contributed, ...(storedAuthorization === undefined ? {} : { storedAuthorization }) });
    } catch (e) {
        return { ok: false, errors: formatParseError(e), warnings: [], sidecars: 'not-judged' };
    }

    // A document never declares a contributed name: publish REFUSES one, so the offline judge, and
    // the assistant's stage-time judge over it, refuse it in the same words rather than first at apply.
    const errors: string[] = [
        ...contract.entities.filter((e) => contributed.entities.includes(e.name))
            .map((e) => `entities: '${e.name}' is contributed by the platform; a contract does not declare it (entity/${e.name}).`),
        ...contract.roles.filter((r) => contributed.roles.includes(r.name))
            .map((r) => `roles: '${r.name}' is contributed by the platform; a contract does not declare it (role/${r.name}).`),
    ];
    // `users` is born with the tenant and with no subject; a subject declared on it later is what publish refuses (each person's key is linked to the subject in force).
    for (const entity of contract.entities) {
        if (entity.name === 'users' && entity.data_subject === true) {
            errors.push('entities: \'users\' is the tenant\'s people and is born with no data subject, so it cannot declare `data_subject: true`; declare another entity as the subject (a `clients` entity, say) and reference it.');
        }
    }
    const warnings = validateContract(contract, { contributedNames: contributed, ...(storedAuthorization === undefined ? {} : { storedAuthorization }) }).map((w) => w.message);

    const validatable = contract.entities.map(documentEntityToValidatable);

    // The judgment the publish runs over the document and over the contract it would store —
    // computed fields, every expression site, computed cycles. Delegated, not reimplemented, so the
    // offline validator stays in lockstep with publish.
    errors.push(...judgeContractExpressions(contract, validatable, OFFLINE).errors);

    // The payment blocks on transitions, judged over the whole document as publish judges
    // them over the stored contract (design §4.4). Whether a provider is installed is the deployment's
    // to answer, so it stays with publish.
    // Who takes a transition, and what a role may use, is a grant, so a draft carrying none is judged beside the stored grants, as
    // publish does; and what an `opens` derives is composed over the document, as the loader composes it over the stored contract (FR-006).
    const withStoredGrants = storedAuthorization === undefined ? contract : { ...contract, authorization: [...storedAuthorization, ...(contract.authorization ?? [])] };
    errors.push(...paymentTransitionViolations(deriveOperationEdges(withStoredGrants), contributed));

    // A `message` effect over the whole document, whose `as_role` must hold a `use` on its channel: a grant the draft may not carry.
    // Whether its channel's transport sends one, and reaches its recipient by an address, is judged by the same function publish runs,
    // with the facts of the transports the engine installs (`INSTALLED_TRANSPORT_FACTS`, generated from their descriptors).
    errors.push(...messageEffectViolations(
        withStoredGrants,
        (transport) => ownValue(INSTALLED_TRANSPORT_FACTS, transport)?.inline === true,
        (transport) => ownValue(INSTALLED_TRANSPORT_FACTS, transport)?.reachable_by,
    ));
    // A transport the engine does not install may still be one this installation does, and only publish there knows: said, never passed in silence.
    for (const channel of contract.channels ?? []) {
        const carries = channel.transport === undefined ? undefined : ownValue(INSTALLED_TRANSPORT_FACTS, channel.transport)?.carries;
        // Publish's rule (`resolveChannelPhysics`): a channel names a transport that carries a conversation or a notification, not one that only delivers codes.
        if (channel.transport !== undefined && carries !== undefined && !carries.includes('conversation') && !carries.includes('notification')) {
            errors.push(`channels: '${channel.name}' names transport '${channel.transport}', which carries no conversation and no notification (it only delivers codes and notices to an address), so publish refuses it`);
        }
        if (channel.transport !== undefined && ownValue(INSTALLED_TRANSPORT_FACTS, channel.transport) === undefined) {
            warnings.push(`channels: '${channel.name}' names transport '${channel.transport}', which the engine does not install (${Object.keys(INSTALLED_TRANSPORT_FACTS).join(', ')}); only the installation you publish to knows whether it has it, and publish refuses a transport it does not have, so this contract is NOT known to publish.`);
        }
    }

    // A template's fields, against what its channel's transport takes of one, as publish judges them. The descriptors of the
    // transports the engine installs ship with this validator (`INSTALLED_TEMPLATE_FIELDS`, generated from them and held to them by a
    // test). A transport the set does not hold is not judged here: whether it exists is the deployment's, so it stays with publish.
    errors.push(...channelTemplateViolations(contract, (transport) => ownValue(INSTALLED_TEMPLATE_FIELDS, transport)));

    // The sidecars, over the same contract: a key they name that it does not declare is refused here as at publish.
    if (semanticByLocale !== undefined) errors.push(...judgeSemanticSidecars(contract, semanticByLocale, ownerRoleNames, stored).errors);

    return { ok: errors.length === 0, errors, warnings, sidecars: semanticByLocale === undefined ? 'not-judged' : 'judged' };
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
