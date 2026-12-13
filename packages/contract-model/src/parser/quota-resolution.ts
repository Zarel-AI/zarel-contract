// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Resolving a declared quota bound for the principal acting NOW.
 *
 * Two rules, and they are stated once here rather than at each consumer:
 *
 * **MAX of the roles that DECLARE the bound.** The same rule the conversation caps already use: a
 * principal holding two roles that both declare gets the more permissive of the two. A role that
 * says nothing contributes nothing — see `resolveQuotaBound` for why counting its silence as the
 * platform's default made every tightening unreachable. That has a consequence worth stating
 * plainly rather than leaving for a reader to discover: granting a role that DECLARES a bound to
 * an actor who was on the platform's default can LOWER that actor to the granted role's number.
 * What a grant cannot do is take an actor below the bound the role it granted declares.
 *
 * **Most-specific-wins, leaf by leaf.** A row narrowed to one channel refines
 * the role's own row rather than replacing it: each bound reads the narrowed row's value if that
 * row declares it, and the role's own value otherwise. Replacing the whole row is what the
 * conversation caps do, and there absence means UNLIMITED, so a narrowed row silent on a lever
 * loosens it. Here absence means the platform's default, so the same rule would TIGHTEN a lever
 * nobody narrowed — a tenant with a WhatsApp turn cap and a contract-wide chaining bound would
 * silently stop chaining on WhatsApp alone.
 *
 * **Absence resolves to the platform's default, never to "unlimited".** This is the half of the
 * decision that made `quotas` the right home at all. Before it, absence meant opposite things one
 * root apart: no `composite_limits` meant the platform's 200/5000 applied, while no conversation
 * cap meant unbounded for a named principal. A bound that is absent here resolves to the constant
 * this file declares, so nothing this file governs is ever unbounded.
 *
 * Deliberately NOT applied to the conversation turn/token caps: those keep their existing
 * semantics (absent ⇒ unlimited for a named principal, a refusal for an anonymous one), because
 * changing them is a product decision about existing tenants, owned by the decisions that set them
 * and not by this one.
 *
 * **A plan's ceiling is applied here and nowhere else** (`docs/policies/contracts.md` §6):
 * `clampToCeiling` is the one seam, and every bound `PLAN_CLAMPED_QUOTA_BOUNDS` names goes through
 * it. `Plan` is a word this package does not know past that name: a ceiling arrives as a number for
 * a bound, read by the runtime's turn from the plan's row, and what fed it is the gateway's.
 */

import type { QuotaEntry, CompositeWrite, CapMeasure, CapScope, CapWindow } from '../domain/types/tenant-contract.js';
import { CONVERSATION_CAP_KEYS } from './config-schemas.js';

/**
 * The declared bounds a plan's ceiling lowers, and the reason for each is the policy's: what a plan
 * sells is the volume of conversation a tenant runs, and these are the numbers that volume is
 * declared in. `lint-a-quota-bound-is-clamped-or-named` holds every member of `QuotaEntry` to this
 * list or to `PLAN_UNCLAMPED_QUOTA_BOUNDS`.
 */
export const PLAN_CLAMPED_QUOTA_BOUNDS = [...CONVERSATION_CAP_KEYS, 'max_chained_actions_per_turn'] as const;
export type PlanClampedBound = typeof PLAN_CLAMPED_QUOTA_BOUNDS[number];

/**
 * The bounds no plan lowers, each with its reason. Written here so the list is data a gate reads, and
 * so a bound added to `QuotaEntry` with neither a ceiling nor a sentence fails it.
 */
export const PLAN_UNCLAMPED_QUOTA_BOUNDS: Readonly<Record<string, string>> = Object.freeze({
    'enforcement': 'says whether the entry\'s caps are ceilings for every actor holding the role (`hard`) or the MAX-of-roles reading (`soft`); it is a mode of the caps, no volume a plan sells, and the caps it qualifies are clamped on their own',
    'composite_write.max_depth': 'fences the shape of one write against a runaway document; it is no volume a plan sells, and the records it creates are counted by the `records` kind; the platform caps it at publish (`COMPOSITE_WRITE_CEILING`)',
    'composite_write.max_records': 'fences one transaction, and every record it writes is already counted against the plan by the `records` kind; the platform caps it at publish (`COMPOSITE_WRITE_CEILING`)',
    'composite_write.max_duration_ms': 'fences one transaction on the shard, which no plan tier should loosen or tighten; the limit on it is the platform\'s, `COMPOSITE_WRITE_CEILING`, refused above at publish and held inside a statement',
});

/** The ceilings a tenant's plan sets, by bound. A bound absent here has none: its plan row is `null`, or there is no row. */
export type QuotaCeilings = Readonly<Partial<Record<PlanClampedBound, number>>>;

export const NO_QUOTA_CEILINGS: QuotaCeilings = Object.freeze({});

/**
 * The `runtime.resource_limits` kind a bound's ceiling is kept under. A ceiling is config, one number
 * per tenant and bound with no counter behind it, so it is a row of the table every other plan limit
 * is a row of, and the mapping is this one spelling on both sides of it.
 */
export function quotaCeilingKind<B extends PlanClampedBound>(bound: B): `quota_${B}` {
    return `quota_${bound}`;
}

export const QUOTA_CEILING_KINDS = PLAN_CLAMPED_QUOTA_BOUNDS.map(quotaCeilingKind);

/**
 * That a ceiling changed what a bound resolves to: the fact a refusal on the signed `budgets` chain
 * carries (`docs/policies/contracts.md` §6). `declared` is `null` when the contract declares nothing
 * for the bound, so the ceiling is what stands between the actor and "unlimited".
 */
export interface QuotaClamp {
    readonly bound: PlanClampedBound;
    readonly declared: number | null;
    readonly ceiling: number;
    readonly applied: number;
}

export interface ClampedBound {
    readonly applied: number | undefined;
    readonly clamp?: QuotaClamp;
}

/**
 * THE seam. Whatever `declared` is, the answer is never above the ceiling, and a declared number at
 * or under it stands untouched. `declared` undefined is unlimited, and a ceiling then applies whole.
 * A stored contract may exceed its plan after a downgrade, which is why this runs at resolution
 * rather than at publish: the same number resolves differently the moment the plan row moves.
 */
export function clampToCeiling(bound: PlanClampedBound, declared: number, ceilings: QuotaCeilings): ClampedBound & { readonly applied: number };
export function clampToCeiling(bound: PlanClampedBound, declared: number | undefined, ceilings: QuotaCeilings): ClampedBound;
export function clampToCeiling(bound: PlanClampedBound, declared: number | undefined, ceilings: QuotaCeilings): ClampedBound {
    const ceiling = ceilings[bound];
    return clampDeclared(declared, ceiling, (applied) => ({ bound, declared: declared ?? null, ceiling: applied, applied }));
}

/**
 * The clamp's arithmetic, once, for every bound a ceiling lowers: a plan's ceiling over a declared quota bound
 * (`clampToCeiling`) and a product limit over a service's declared cap (`serviceCapOf`). No ceiling, or a declared
 * number at or under it: the declared number stands (undefined = unlimited). Otherwise the ceiling applies, and the
 * record of that is the caller's to shape.
 */
function clampDeclared<C>(declared: number | undefined, ceiling: number | undefined, record: (applied: number) => C): { readonly applied: number | undefined; readonly clamp?: C } {
    if (ceiling === undefined || (declared !== undefined && declared <= ceiling)) return { applied: declared };
    return { applied: ceiling, clamp: record(ceiling) };
}

// ── An LLM service's spending bounds (spec 20261209-183323) ────────────────────────────────────────────────

/** The windows a service's tokens are bounded in: UTC calendar day and month, as a product limit is set. */
export const LLM_SERVICE_WINDOWS = ['day', 'month'] as const;
export type LlmServiceWindow = typeof LLM_SERVICE_WINDOWS[number];

/** The `runtime.resource_limits` kind a product limit on a service's tokens in a window is kept under. */
export function llmServiceLimitKind<W extends LlmServiceWindow>(window: W): `llm_service_tokens_per_${W}` {
    return `llm_service_tokens_per_${window}`;
}

export const LLM_SERVICE_LIMIT_KINDS = LLM_SERVICE_WINDOWS.map(llmServiceLimitKind);

/**
 * What the product limits a service to, read from `runtime.resource_limits` (its `subject` is the service's name):
 * the model the limit was set for and a number per window. A window absent here has no product limit. The owner
 * cannot raise it: no contract declaration reaches it.
 */
export interface LlmServiceLimit {
    readonly model: string;
    readonly day?: number;
    readonly month?: number;
}

/** That a product limit lowered what a service's owner declared: the fact a service's refusal carries. */
export interface ServiceCapClamp {
    readonly service: string;
    readonly window: LlmServiceWindow;
    readonly declared: number | null;
    readonly ceiling: number;
    readonly applied: number;
}

export interface ServiceCap {
    /** The tokens the service may spend in the window; undefined = uncapped. */
    readonly applied: number | undefined;
    readonly clamp?: ServiceCapClamp;
}

/**
 * THE one place a service's cap is decided (QI-002): the owner's declared cap for the window (`llm.services[].caps`),
 * clamped by the product's limit for the service. A limit set for another model than the one the service runs
 * reads as zero (D7), so changing the model never escapes it: the turn moves to the next service at its first call.
 */
export function serviceCapOf(
    service: { readonly name: string; readonly model: string; readonly caps?: ReadonlyArray<{ readonly window: LlmServiceWindow; readonly max: number }> | null },
    window: LlmServiceWindow,
    limit: LlmServiceLimit | undefined,
): ServiceCap {
    const declared = service.caps?.find((cap) => cap.window === window)?.max;
    const ceiling = limit === undefined ? undefined : (limit.model === service.model ? limit[window] : 0);
    return clampDeclared(declared, ceiling, (applied) => ({ service: service.name, window, declared: declared ?? null, ceiling: applied, applied }));
}

/**
 * Every leaf at the platform's default — the five numbers spelled ONCE, here. None of them is a
 * plan's to lower: `PLAN_UNCLAMPED_QUOTA_BOUNDS` says why for each.
 *
 * They used to be `.default()`s on `CompositeWriteSchema`, and this constant was
 * `CompositeWriteSchema.parse({})` so that it restated nothing. A review measured what that cost:
 * zod materialises a default on parse, so a role declaring `{ max_records: 2 }` stored all five
 * members with four of them at the platform's number, and the per-leaf MAX below then read a
 * second role's silence as `max_records: 200` and returned 200. The tightening was unreachable
 * through the only path a tenant has.
 *
 * So the schema declares the RANGE a leaf may take and this declares the number it takes when
 * nobody declares it, and neither restates the other. `Required<CompositeWrite>` is what keeps
 * the set complete without a list to maintain: a leaf added to the type and not to this constant
 * does not compile.
 */
export const COMPOSITE_WRITE_WHEN_UNDECLARED: Required<CompositeWrite> = Object.freeze({
    max_depth: 5,
    max_records: 200,
    max_duration_ms: 5000,
});

/**
 * The platform's default for how many actions may execute between two human turns.
 *
 * ONE, and that is the load-bearing part of retiring `planning_mode`. The enum defaulted to
 * `disabled`, so a contract that said nothing about planning did not plan; if this default were
 * the old `planning_limits.max_steps` of 5, deleting the enum would silently switch chaining ON
 * for every tenant that never asked for it. A tenant that wants chaining declares a number.
 */
export const CHAINED_ACTIONS_WHEN_UNDECLARED = 1;

/**
 * How many intents ONE contract-assistant turn may stage together. The platform's bound, declared
 * here once beside the other per-turn defaults and read by the contract plane's batch dispatch — never a
 * constant of the compiler. A batch past it is refused whole, and the person is told so. It is not
 * `max_chained_actions_per_turn`, which bounds actions executed on the runtime plane. 50 clears the 31
 * operations of the whole contract measured on the stop-loss spec.
 */
export const CONTRACT_TURN_MAX_INTENTS = 50;

/**
 * The entries that govern `role` on `channel`, MOST-SPECIFIC FIRST.
 *
 * THE single seam for that rule. It was written twice — once here and once as `applicableEntry`
 * in the runtime's conversation-limit machinery — and the two copies stated the same reading of
 * the same rows, which is one drift away from the per-actor path and this path disagreeing about
 * which row governs. The machinery imports this one now.
 *
 * A LIST rather than a winner, because the two callers apply it at different granularity: the
 * conversation caps take the most specific ROW (absence there means unlimited, so a narrowed row
 * that is silent about a lever is a deliberate loosening), while the bounds this file resolves
 * take the most specific DECLARATION of each leaf. Returning the winner alone cannot express the
 * second, and that is what collapsed a declared chaining bound to 1 on any channel the tenant had
 * narrowed for an unrelated cap.
 *
 * `channel` undefined ⇒ only the unqualified row can apply. Every conversation turn names a
 * channel (it is required at session create), so that case is the non-conversation caller.
 */
export function applicableEntries(
    quotas: ReadonlyArray<QuotaEntry>,
    role: string,
    channel: string | undefined,
): ReadonlyArray<QuotaEntry> {
    const narrowed = channel === undefined
        ? undefined
        : quotas.find((q) => q.role === role && q.channel === channel);
    const own = quotas.find((q) => q.role === role && q.channel === undefined);
    return [narrowed, own].filter((e): e is QuotaEntry => e !== undefined);
}

/**
 * The single row that governs `role` on `channel` — most-specific-wins at ROW granularity, the
 * reading the conversation turn and token caps use.
 */
export function applicableEntry(
    quotas: ReadonlyArray<QuotaEntry>,
    role: string,
    channel: string | undefined,
): QuotaEntry | undefined {
    return applicableEntries(quotas, role, channel)[0];
}

/**
 * MAX over the roles that DECLARE this leaf, falling back to the platform's default when none of
 * the actor's roles declares it.
 *
 * The order of those two operations is the whole rule, and it has been wrong twice.
 *
 * The FIRST version started from the default and took the MAX against it, so a tenant declaring
 * a bound TIGHTER than the platform's was ignored — the default always won the comparison. A
 * test caught that one.
 *
 * The SECOND version fixed it per role and still delivered the same outcome, which a security
 * review caught: every role with no entry contributed the DEFAULT to the MAX, and
 * `getUserRoles` appends the implicit `public` to EVERY actor. Every actor therefore
 * carried the default into the comparison and no tightening was ever reachable. Per-role
 * granularity — the reason `quotas` was the right home — was illusory in the only direction a
 * bound matters.
 *
 * WHAT A DECLARATION ON `public` COSTS, because three shipped contracts make one.
 * The migration puts the replacement for the tenant-wide `planning_mode` on `public`, since that is
 * the only role every principal holds and nothing narrower reproduces a tenant-wide switch. The
 * consequence follows from MAX-of-roles and is not a defect in it: while a bound is declared on
 * `public`, a TIGHTER bound on any other role can never win, because every actor also holds
 * `public`. Tightening for one role means lowering the `public` entry and raising the roles that
 * should stay loose. An earlier draft of this header asserted that no contract declares these
 * bounds on `public`; the migration in the same change made that false.
 *
 * So a silent role contributes NOTHING, and the default applies only when the whole role set is
 * silent. Holding an extra role still cannot make an actor worse off than what that role
 * declares; it simply cannot drag a declared bound back to the platform's number.
 *
 * That is also the difference from `effectiveCap` in the conversation machinery, where a role
 * with no entry means UNLIMITED and therefore wins the MAX outright. Absence means the platform
 * default here and unlimited there, and the two rules live in two functions for
 * exactly that reason.
 */
export function resolveQuotaBound(
    quotas: ReadonlyArray<QuotaEntry>,
    roles: ReadonlyArray<string>,
    of: (entry: QuotaEntry) => number | undefined,
    whenUndeclared: number,
    channel?: string,
): number {
    let best: number | undefined;
    for (const role of roles) {
        // Most specific DECLARATION of this leaf, not most specific row: a row narrowed to the
        // turn's channel refines the role's own rather than replacing it.
        const declared = applicableEntries(quotas, role, channel)
            .map(of)
            .find((v) => v !== undefined);
        if (declared !== undefined && (best === undefined || declared > best)) best = declared;
    }
    return best ?? whenUndeclared;
}

/** What an entry declares for one (measure, scope, window), or `undefined` when it bounds nothing there. */
export function resolveCapMax(entry: QuotaEntry, measure: CapMeasure, scope: CapScope, window: CapWindow): number | undefined {
    return entry.caps?.find((cap) => cap.measure === measure && cap.scope === scope && cap.window === window)?.max;
}

/**
 * Whether ANY entry declares a chaining bound at all.
 *
 * For the caller that would otherwise read the actor's roles from the database on EVERY
 * conversation turn to resolve a number that cannot depend on them: when no entry declares the
 * bound, the answer is `CHAINED_ACTIONS_WHEN_UNDECLARED` whatever roles the actor holds. Five of
 * the seven shipped contracts declare nothing here. The leaf is named once, HERE, so the guard
 * and the resolver cannot come to disagree about which bound is being skipped.
 */
export function anyEntryDeclaresChainedActionsCap(quotas: ReadonlyArray<QuotaEntry>): boolean {
    return quotas.some((q) => q.max_chained_actions_per_turn !== undefined);
}

/** Whether ANY entry declares a composite-write bound — the same question, for the write path. */
export function anyEntryDeclaresCompositeWrite(quotas: ReadonlyArray<QuotaEntry>): boolean {
    return quotas.some((q) => q.composite_write !== undefined);
}

/** How many actions may execute between two human turns, for this actor, before a plan's ceiling. */
export function resolveChainedActionsCap(
    quotas: ReadonlyArray<QuotaEntry>,
    roles: ReadonlyArray<string>,
    channel?: string,
): number {
    return resolveQuotaBound(quotas, roles, (q) => q.max_chained_actions_per_turn, CHAINED_ACTIONS_WHEN_UNDECLARED, channel);
}

/**
 * The bounds one composite write is fenced by, for this actor.
 *
 * Leaf by leaf rather than entry by entry, so a role declaring only `max_records` does not drag
 * the other four back to the default: each leaf takes the MAX across the roles that declare it,
 * and the platform's default where none does.
 */
export function resolveCompositeWrite(
    quotas: ReadonlyArray<QuotaEntry>,
    roles: ReadonlyArray<string>,
): Required<CompositeWrite> {
    // No channel: a composite write is not a conversation turn, so only the UNQUALIFIED row can
    // apply — the same reading `applicableEntries` states for a non-conversation caller. A tenant
    // narrowing a write bound to one channel is declaring something this path cannot honour, and
    // `QuotasConfigSchema` REFUSES that declaration at publish rather than storing it unread.
    const leaf = (of: (c: CompositeWrite) => number | undefined, fallback: number): number =>
        resolveQuotaBound(quotas, roles, (q) => (q.composite_write ? of(q.composite_write) : undefined), fallback);
    return {
        max_depth: leaf((c) => c.max_depth, COMPOSITE_WRITE_WHEN_UNDECLARED.max_depth),
        max_records: leaf((c) => c.max_records, COMPOSITE_WRITE_WHEN_UNDECLARED.max_records),
        max_duration_ms: leaf((c) => c.max_duration_ms, COMPOSITE_WRITE_WHEN_UNDECLARED.max_duration_ms),
    };
}
