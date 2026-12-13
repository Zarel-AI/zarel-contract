// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ A COLLIDING TOOL NAME IS REFUSED AT PUBLISH ═══════════════════════════════════════
 *
 * The check existed and ran against the wrong party. `TenantToolCatalogSchema`'s collision
 * `superRefine` is reached only from `contractToToolCatalog`, whose only caller builds the
 * PROJECTION — so a colliding contract was accepted, stored, and refused later against whoever
 * read next, failing that tenant's whole tool surface rather than the colliding tool.
 *
 * These clauses are the publish end. The projection end keeps its own
 * (`tenant-context/tests/collision-detection.test.ts`) and both now call one rule —
 * `toolNameCollisions` — so a change to what counts as a collision cannot land on one side only.
 *
 * ══ EVERY FIXTURE HERE GOES THROUGH THE SCHEMA FIRST, AND THAT IS THE POINT ═════════════════
 *
 * The first version of this file cast its witness with `as unknown as SystemContract` and used
 * entity `a` — which `EntitySchema` REFUSES, because entity names are `min-length: 2`. So the
 * suite was green over a contract no author can publish, testing the rule against a document the
 * parser would have rejected two validators earlier. That is the `as never` failure this file's
 * own subject matter censuses, committed inside the tests for it.
 *
 * `publishable()` runs `SystemContractSchema.parse` before handing the fixture over. A witness
 * that stops being expressible now fails HERE, naming the schema rule it broke, instead of
 * quietly proving nothing.
 */
import { ValidationError } from '@zarel-ai/core';
import { validateToolNameCollisions } from '../src/parser/contract-validator-tool-names';
import { validateContract } from '../src/parser/contract-validator';
import { SystemContractSchema, type SystemContract } from '../src/parser/contract-schema';
import { composedToolNames, type ContractShape } from '../src/schemas/mcp-tool-names';

/**
 * The fixture as the PARSER would hand it on — refused here if it is not a legal contract.
 *
 * `ContractParser.parse` runs `SystemContractSchema.parse` and only then `validateContract`, so
 * this is the same order the publish path uses. A fixture that skips it is testing a shape the
 * rule can never receive.
 */
function publishable(draft: unknown): SystemContract {
    return SystemContractSchema.parse(draft);
}

/**
 * THE WITNESS FROM THE ISSUE, AND IT IS THE ONLY SHAPE THAT FITS.
 *
 * `list` is a record verb and `list_<entity>_<field>_pending_approval_requests` is a
 * state-machine name, so an entity named `<entity>_<field>_pending_approval_requests` composes
 * the same string the transition surface on `<entity>.<field>` does.
 *
 * THE ARITHMETIC IS LOAD-BEARING, WHICH IS WHY IT IS WRITTEN DOWN. `_pending_approval_requests`
 * is 28 characters and `ENTITY_NAME_MAX_LENGTH` is 32, so the sibling entity fits only while
 * `len(entity) + len(field) <= 3`. Entity names are `min-length: 2` and field names have no
 * minimum, so the entity-CRUD-vs-state-machine collision is reachable at EXACTLY ONE shape:
 * a 2-character entity and a 1-character field. `aa` + `b` gives `aa_b_pending_approval_requests`,
 * 32 characters on the nose. One character wider anywhere and the sibling entity name is itself
 * refused by `EntityNameSchema` before this rule is ever consulted.
 *
 * The first draft used `a` + `b` and cast past the schema. `EntitySchema` refuses `a`
 * ('min-length: must be at least 2 characters'), so that witness was unpublishable and the suite
 * proved nothing about it. Measured with the shipped `validate.mjs`, both ways.
 */
function witness({ listGranted = true }: { listGranted?: boolean } = {}): SystemContract {
    return publishable({
        // `roles` because `validateContractAuthorizationRoles` walks it against `authorization`,
        // and a fixture that authorizes a role it never declares dies before this rule runs.
        roles: [{ name: 'admin' }],
        entities: [
            // `type`/`default` are what `validateFieldTransitions` requires of a transition
            // field. They are here because the control below caught `validateContract` throwing
            // for that unrelated reason — which is the control doing its job: without it, the
            // clause asserting a REFUSAL would have passed on the wrong error.
            {
                name: 'aa',
                fields: [{ name: 'b', type: 'enum', options: ['x', 'y'], default: 'x', transitions: [{ name: 'x->y' }] }],
            },
            { name: 'aa_b_pending_approval_requests', fields: [] },
        ],
        authorization: [{
            role: 'admin',
            grants: [
                { on: 'records/aa', actions: [{ read: { fields: { kind: 'all' } } }] },
                {
                    on: 'records/aa_b_pending_approval_requests',
                    actions: [{ [listGranted ? 'list' : 'read']: { fields: { kind: 'all' } } }],
                },
            ],
        }],
    });
}

describe('validateToolNameCollisions', () => {

    it('names BOTH sources, because a refusal the author cannot act on is a 500 with better prose', () => {
        try {
            validateToolNameCollisions(witness());
            throw new Error('expected a refusal');
        } catch (e) {
            expect(e).toBeInstanceOf(ValidationError);
            const message = (e as ValidationError).errors.join(', ');
            expect(message).toContain('list_aa_b_pending_approval_requests');
            expect(message).toContain('entity-crud:aa_b_pending_approval_requests');
            expect(message).toContain('state-machine:aa.b');
            expect(message).toContain('unique-tool-name');
        }
    });

    it('ACCEPTS the same two entities when `list` is not granted — the discriminator', () => {
        // No `list` grant means no `list_` tool is ever registered for that entity, so the two
        // families do not meet. Without this clause the rule could be "these entity names look
        // alike" rather than "these two sources emit one name".
        expect(() => validateToolNameCollisions(witness({ listGranted: false }))).not.toThrow();
    });

    it('ACCEPTS a contract whose families do not overlap — the control', () => {
        const clean = publishable({
            roles: [{ name: 'admin' }],
            entities: [{
                name: 'aa',
                fields: [{ name: 'b', type: 'enum', options: ['x', 'y'], default: 'x', transitions: [{ name: 'x->y' }] }],
            }],
            authorization: [{ role: 'admin', grants: [{ on: 'records/aa', actions: [{ list: { fields: { kind: 'all' } } }, { read: { fields: { kind: 'all' } } }] }] }],
        });

        // Both families present and both emitting: a rule that refused any transition surface, or
        // any `list` grant, would pass the clauses above while forbidding every real contract.
        expect(() => validateToolNameCollisions(clean)).not.toThrow();
    });

    /**
     * THE OTHER FAMILY PAIR, AND THE ONE UNDER NO LENGTH PRESSURE AT ALL.
     *
     * The entity-CRUD witness above fits at exactly one shape (2+1 characters). State-machine
     * against state-machine has no such ceiling — `aa.bb_cc` and `aa_bb.cc` compose the same two
     * names at any width — which makes it the collision an author is far likelier to write, and
     * the publish end had no clause for it while the projection end (`collision-detection.test.ts`
     * case (b)) did. A regression that dropped `pair.request` from the shared walk,
     * or widened `source` to per-entity, left every other clause in this file green.
     */
    it('REFUSES two transition surfaces that compose one name — both of the pair', () => {
        const twoMachines = publishable({
            roles: [{ name: 'admin' }],
            entities: [
                {
                    name: 'aa',
                    fields: [{ name: 'bb_cc', type: 'enum', options: ['x', 'y'], default: 'x', transitions: [{ name: 'x->y' }] }],
                },
                {
                    name: 'aa_bb',
                    fields: [{ name: 'cc', type: 'enum', options: ['x', 'y'], default: 'x', transitions: [{ name: 'x->y' }] }],
                },
            ],
            authorization: [{ role: 'admin', grants: [{ on: 'records/aa', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        });

        try {
            validateToolNameCollisions(twoMachines);
            throw new Error('expected a refusal');
        } catch (e) {
            const message = (e as ValidationError).errors.join(', ');
            // BOTH, not just one: the pair is emitted as two names from one source, and a walk
            // that yielded only `listPending` would satisfy a single-name assertion.
            expect(message).toContain('request_aa_bb_cc_transition');
            expect(message).toContain('list_aa_bb_cc_pending_approval_requests');
            expect(message).toContain('state-machine:aa.bb_cc');
            expect(message).toContain('state-machine:aa_bb.cc');
        }
    });

    /**
     * ONE SOURCE TWICE IS A SHAPE THAT NO LONGER REACHES THIS RULE.
     *
     * This used to assert the second remediation `describeToolNameCollision` carried, because two
     * entities sharing a name was ACCEPTED by the authoring schema and this rule was what first
     * noticed. It is now refused where it belongs, on the collection, and the refusal names the
     * duplicated declaration by index. So the property worth pinning is not the message: it is
     * that the document is rejected BEFORE a `SystemContract` exists, which is what makes the
     * same-source branch unreachable rather than merely unused.
     */
    it('refuses two entities sharing a name at the SCHEMA, before the tool-name rule sees it', () => {
        const draft = {
            roles: [{ name: 'admin' }],
            entities: [
                { name: 'orders', fields: [{ name: 'note', type: 'string' }] },
                { name: 'orders', fields: [{ name: 'other', type: 'string' }] },
            ],
            authorization: [{ role: 'admin', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        };

        const parsed = SystemContractSchema.safeParse(draft);
        expect(parsed.success).toBe(false);
        const issue = parsed.error?.issues.find((i) => i.message.includes('Duplicate entity name'));
        expect(issue?.message).toContain('Duplicate entity name \'orders\' (also at index 0)');
        // THE PATH NAMES THE SECOND DECLARATION — the one to delete, not the one to keep.
        expect(issue?.path).toEqual(['entities', 1, 'name']);
    });

    // THE SURVIVING BRANCH IS NOT RE-ASSERTED HERE. `describeToolNameCollision` lost a case and kept its
    // subject, and the cross-source refusal is already pinned by the `aa` + `b` witness at the top
    // of this suite. A second test of it would be a second spelling of one assertion, which is the
    // defect the change this suite covers exists to remove.

    it('ACCEPTS one entity granted the same verb by two roles — that is one tool, not two', () => {
        // NAMED FOR WHAT IT ASSERTS. It read `REFUSES two entities whose CRUD names collide` while
        // asserting acceptance — and a CI summary shows the name, never the body, so it read as
        // coverage for a refusal that no clause anywhere made.
        const twoRoles = publishable({
            roles: [{ name: 'admin' }, { name: 'agent' }],
            entities: [{ name: 'aa', fields: [] }],
            authorization: [
                { role: 'admin', grants: [{ on: 'records/aa', actions: [{ read: { fields: { kind: 'all' } } }] }] },
                { role: 'agent', grants: [{ on: 'records/aa', actions: [{ read: { fields: { kind: 'all' } } }] }] },
            ],
        });

        // The emission list is built per ENTITY, not per grant. A rule that walked grants would
        // refuse every contract with more than one role — which is every real contract.
        expect(() => validateToolNameCollisions(twoRoles)).not.toThrow();
    });

    /**
     * THE CALL, NOT JUST THE RULE. Every clause above invokes `validateToolNameCollisions`
     * directly, so all of them stay green if `validateContract` stops calling it — which is
     * precisely the state the rule describes: a check that exists, works, and is not on the path that
     * matters. Measured: removing the call from `validateContract` reds nothing above.
     *
     * `validateContract` is what `ContractParser.parse` runs, and `parse` is what every publish
     * path goes through — `/contract/spec/apply`, the assistant's changeset apply, and the
     * bootstrap seed.
     */
    it('is reached THROUGH validateContract, which is what publish runs', () => {
        try {
            validateContract(witness());
            throw new Error('expected a refusal');
        } catch (e) {
            // THE MESSAGE, not just the throw. `validateContract` runs fifteen validators; a
            // fixture that tripped any other one would satisfy `toThrow` and say nothing about
            // this rule being on the path. The control below caught exactly that.
            expect((e as ValidationError).errors.join(', ')).toContain('unique-tool-name');
        }
    });

    it('and validateContract accepts the non-colliding contract — the control', () => {
        // Without this, a `validateContract` that threw for an unrelated reason would satisfy the
        // clause above and say nothing about this rule being on the path.
        expect(() => validateContract(witness({ listGranted: false }))).not.toThrow();
    });

    /**
     * A GENERIC THE REGISTRAR WITHHOLDS CANNOT COLLIDE, AND THIS END HAD TO LEARN IT TOO.
     *
     * `mcp-server` computes `genericPairs = grantedRecordPairs \\ aliasedPairs`: an action with
     * `expose_as_mcp_tool: true` covering `(entity, verb)` REPLACES the generic `<verb>_<entity>`,
     * which is then never registered. This seam counted it anyway, so a tenant with no runtime
     * collision was refused at publish.
     *
     * BOTH ENDS OR NEITHER, which is why the sibling assertion lives in `tenant-context`'s
     * `collision-detection.test.ts`. Honouring the exemption here alone would let a contract
     * publish clean and die at projection — the defect the rule exists to remove, from the other side.
     *
     * ONE FIXTURE, TWO VERDICTS. The alias is the only variable: without the exposure flag the
     * same document is still refused, so this cannot pass over a seam that stopped detecting
     * collisions at all.
     */
    describe('the exposed-action-alias exemption', () => {
        const draft = (exposed: boolean): unknown => ({
            roles: [{ name: 'admin' }],
            entities: [
                { name: 'aa', fields: [{ name: 'b', type: 'string', default: 'open', transitions: [{ name: 'open->closed' }] }] },
                { name: 'aa_b_pending_approval_requests', fields: [{ name: 'note', type: 'string' }] },
            ],
            actions: [{
                name: 'browse_pending',
                entity: 'aa_b_pending_approval_requests',
                type: 'list',
                ...(exposed ? { expose_as_mcp_tool: true } : {}),
            }],
            authorization: [{ role: 'admin', grants: [{ on: 'records/aa_b_pending_approval_requests', actions: [{ list: { fields: { kind: 'all' } } }] }] }],
        });

        it('ACCEPTS the pair whose generic an alias replaces', () => {
            expect(() => validateToolNameCollisions(publishable(draft(true)))).not.toThrow();
        });

        it('and REFUSES the identical contract when the action is not exposed', () => {
            expect(() => validateToolNameCollisions(publishable(draft(false)))).toThrow(ValidationError);
        });

        /**
         * AND THE ALIAS IS EMITTED IN THE GENERIC'S PLACE, NOT DROPPED — the hole the first
         * version of this exemption opened, found by a security review of it.
         *
         * `validateActionSurface` EXEMPTS an action named after the generic it replaces, because
         * `update_orders` covering `(orders, update)` registers exactly once. So an action may
         * legally be called `list_aa_b_pending_approval_requests`. Withhold the pair and emit
         * NOTHING, and that name leaves the census while `registerActionAliasTools` still
         * registers it, beside the state-machine tool of the same name — duplicate
         * `server.registerTool`, and the tenant's whole MCP surface fails to build.
         */
        it('REFUSES an alias named after the generic it replaces, when a state machine emits that name', () => {
            const selfNamed = {
                ...(draft(true) as Record<string, unknown>),
                actions: [{
                    name: 'list_aa_b_pending_approval_requests',
                    entity: 'aa_b_pending_approval_requests',
                    type: 'list',
                    expose_as_mcp_tool: true,
                }],
            };

            try {
                validateToolNameCollisions(publishable(selfNamed));
                throw new Error('expected a refusal');
            } catch (e) {
                const message = (e as ValidationError).errors.join(', ');
                expect(message).toContain('list_aa_b_pending_approval_requests');
                // NAMED FOR WHAT ACTUALLY REGISTERS IT — the alias, not the withheld entity CRUD.
                expect(message).toContain('action-alias:list_aa_b_pending_approval_requests');
                expect(message).toContain('state-machine:aa.b');
            }
        });

        // AND THE RESERVATION READING KEEPS THE FULL SET. An alias must not license its own
        // name: `composedToolNames` is what an action name may not shadow, and deriving it from
        // the alias set would let the alias clear the way for itself.
        it('still RESERVES the withheld name against an action alias that would shadow it', () => {
            expect(composedToolNames(draft(true) as ContractShape).has('list_aa_b_pending_approval_requests')).toBe(true);
        });
    });
});

/**
 * ══ WHO OWNS THIS CHECK FOR A PUBLISH ═════════════════════════════════════════════════
 *
 * The clause above is the reason `validateContract` needed an opt-out rather than losing the call:
 * "reached THROUGH validateContract" is the property the rule bought, and it must keep holding for
 * every caller that has nothing better. Only the publish path has something better — an exact
 * check over the contract as it will actually be STORED AND COMPOSED — and it says so by name.
 *
 * These two clauses are the whole surface of the option, in both directions. The direction that
 * matters is the DEFAULT: a new caller must inherit the check without knowing this option
 * exists, so absent, `{}` and `'document'` all have to refuse.
 */
describe('validateContract defers the collision check only when asked', () => {
    it('DEFERS it for the caller that checks the effective contract instead', () => {
        expect(() => validateContract(witness(), { effectiveContractRules: 'deferred' })).not.toThrow();
    });

    it('keeps it for every other caller — absent, empty, and stated all refuse', () => {
        // The default is what a new call site gets by writing nothing. If it ever became
        // 'deferred', every non-publish consumer would silently stop checking and this whole file
        // would keep passing, because every clause above passes its own contract explicitly.
        for (const options of [undefined, {}, { effectiveContractRules: 'document' as const }]) {
            expect(() => validateContract(witness(), options)).toThrow(ValidationError);
        }
    });

    it('defers ONLY the effective-contract rules — a deferred contract still fails its other validators', () => {
        // Otherwise 'deferred' would be a way to publish past the other fourteen validators, which
        // is a far worse thing than the false refusal it exists to remove. `aa` declares a
        // transition on `b` without `type`/`default`, which `validateFieldTransitions` refuses.
        const badTransition = publishable({
            roles: [{ name: 'admin' }],
            entities: [{ name: 'aa', fields: [{ name: 'b', type: 'string', transitions: [{ name: 'x->y' }] }] }],
            authorization: [{ role: 'admin', grants: [{ on: 'records/aa', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        });

        expect(() => validateContract(badTransition, { effectiveContractRules: 'deferred' }))
            .toThrow(ValidationError);
    });
});
