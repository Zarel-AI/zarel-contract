// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The vocabulary of a contract publication's approval: what a publication can be, and how a section
 * of it was approved.
 *
 * A publication that changes a section whose current approvers exist is `proposed`, and goes live
 * (`approved`) once every such section is approved by a principal holding `approve` on it under the
 * version in force. Until then it can be `rejected` by an approver, `withdrawn` by its proposer, or
 * go `stale` when another publication moves the version it was made over. A publication that needs
 * no approval is `approved` as it is made.
 */
import type { ContractSectionName } from './authorization.js';

export const PUBLICATION_STATUSES = ['proposed', 'approved', 'rejected', 'withdrawn', 'stale'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

/**
 * How a section was approved. `four_eyes`: by a principal other than the proposer. `sole_principal`:
 * by the proposer, because nobody else held `approve` on the section. A publication that needed no
 * approval at all went live `published_without_approval`.
 */
export const SECTION_APPROVAL_MODES = ['four_eyes', 'sole_principal'] as const;
export type SectionApprovalMode = (typeof SECTION_APPROVAL_MODES)[number];

/** What one section of a publication needs: how it must be approved. */
export type PublicationRequirements = Readonly<Partial<Record<ContractSectionName, SectionApprovalMode>>>;

/** One section's approval: who approved it, in which role, and how. */
export interface SectionApproval {
    readonly by: string;
    readonly role: string;
    readonly mode: SectionApprovalMode;
}

export type PublicationApprovals = Readonly<Partial<Record<ContractSectionName, SectionApproval>>>;

/** A JSON value, as a version's canonical model holds it. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export type PublicationChangeKind = 'added' | 'removed' | 'modified';

/** One element a publication adds, removes or modifies, read from what the contract serves on each side. */
export interface PublicationChange {
    /** The contract section the element belongs to: the one whose approvers a change of it waits for. */
    readonly section: ContractSectionName;
    /** Where it is: model keys and natural keys, `/`-separated (`entities/order/fields/status`); a label at `labels/<locale>/<element type>/<element>[/<sub name>]`. */
    readonly path: string;
    readonly kind: PublicationChangeKind;
    /**
     * The element in the version in force; `null` when it is added. For a keyed collection
     * reordered, the natural keys both sides hold, in this side's order.
     */
    readonly before: Json;
    /** The element in the proposed version; `null` when it is removed. Reordered: as `before`. */
    readonly after: Json;
    /**
     * Whether the version covers it, derived from the version's own diff: a versioned change is one
     * approval judges and the plan records, an unversioned one (a presentation, an LLM service's
     * model, an identity upstream, a template, a label) goes live with the publication and moves no
     * version (ADR-0150 D1).
     */
    readonly versioned: boolean;
    /**
     * What the change does, in each supported locale. A change of a rule — a check
     * (`entities/<entity>/checks/<check>`) or a transition
     * (`entities/<entity>/fields/<field>/transitions/<from>:<to>`), each compared whole — is told by
     * the rule's own sentence on each side, or says that the rule cannot be put into words, never
     * quoting its expression; any other change, by a fixed sentence per change kind. Each names the
     * path, so a reader shown only the summary knows what it is about.
     */
    readonly human_summary: ChangeSummary;
}

/**
 * A change's summary, in every locale the platform supports (`SUPPORTED_LOCALES`): both are
 * carried, because a diff is stored (a dry-run report's) and read by readers of either locale.
 */
export interface ChangeSummary {
    readonly en: string;
    readonly es: string;
}

/**
 * What a publication changes (ADR-0150 D1): the version in force it was made over (`null` before a
 * tenant's first) against the version it made, or would make, live. What every contract-plane diff
 * answers — an open proposal's, a draft's, a document's, an apply's and a dry-run report's.
 */
export interface PublicationDiff {
    readonly base_hash: string | null;
    readonly proposed_hash: string;
    /** The labels' version on each side (ADR-0149 D1): a label moves no hash above, and a publication of it still changes what the tenant serves. */
    readonly base_labels_hash: string | null;
    readonly proposed_labels_hash: string;
    readonly changes: readonly PublicationChange[];
    /**
     * The sections it changes whose changes were cut from `changes` because the reader may not read
     * them, so a reader is told a change is hidden rather than shown nothing. Empty on the whole diff.
     */
    readonly hidden_sections: readonly ContractSectionName[];
}

/**
 * What a publication does to what already exists (ADR-0150 D3): one fact a probe read from the
 * runtime, as a code and a count. `refuses` — the change would leave stored data the new contract
 * cannot hold, and the publication is refused; `informs` — everything else, reported with its count.
 */
export const FINDING_OUTCOMES = ['refuses', 'informs'] as const;
export type FindingOutcome = (typeof FINDING_OUTCOMES)[number];

/**
 * How a finding's count was read. `exact`: every row was counted. `at_least`: the walk stopped at
 * the first page that settled the verdict, so the count is a lower bound. `estimated`: counted over
 * a sample, whose size the finding names.
 */
export const COUNT_PRECISIONS = ['exact', 'at_least', 'estimated'] as const;
export type CountPrecision = (typeof COUNT_PRECISIONS)[number];

/**
 * Every finding a probe can report, with its outcome and the fixed sentence it is told in. Closed:
 * a probe reports one of these codes and nothing else, and the sentence is the code's, never built
 * from what the probe read beyond its count, so a finding carries no stored value.
 */
export const FINDINGS = {
    /** A field's type changed over stored values the new type cannot hold unchanged. */
    stored_values_block_retype: {
        outcome: 'refuses',
        sentence: (n: string) => `${n} live records hold values the new type cannot hold unchanged; the change is refused`,
    },
    /** A field's vocabulary narrowed over stored values it no longer accepts. */
    stored_values_block_narrowing: {
        outcome: 'refuses',
        sentence: (n: string) => `${n} live records hold values the narrowed vocabulary does not accept; the change is refused`,
    },
    /** `required` declared over live records that hold no value for the field, and no default fills it. */
    records_without_value_block_required: {
        outcome: 'refuses',
        sentence: (n: string) => `${n} live records hold no value for a field the change makes required; the change is refused`,
    },
    /** A field's value constraints tightened over stored values they now reject. */
    stored_values_block_constraints: {
        outcome: 'refuses',
        sentence: (n: string) => `${n} live records hold values the tightened constraints reject; the change is refused`,
    },
    /** `unique` declared over live records that already share a value. */
    duplicates_block_unique: {
        outcome: 'refuses',
        sentence: (n: string) => `${n} live records share a value the new \`unique\` forbids; the change is refused`,
    },
    /** A transition removed while approval requests on it are pending. */
    pending_requests_on_removed_transition: {
        outcome: 'informs',
        sentence: (n: string) => `${n} pending approval requests on this transition will fail closed when decided`,
    },
    /** A flow removed while runs of it are in progress. */
    runs_of_removed_flow: {
        outcome: 'informs',
        sentence: (n: string) => `${n} runs of this flow in progress will end as \`definition_changed\``,
    },
    /** A flow's definition changed while runs of it are in progress. */
    runs_of_changed_flow: {
        outcome: 'informs',
        sentence: (n: string) => `${n} runs of this flow in progress will resume under the changed definition`,
    },
    /** An entity check added or changed to deny updates that live records, as they stand, already trip. */
    records_denied_by_check: {
        outcome: 'informs',
        sentence: (n: string) => `${n} live records will refuse every update until they satisfy this check`,
    },
    /** An entity check added or changed that reads a value a write computes, so no record could be judged before it goes live. */
    records_not_judged_by_check: {
        outcome: 'informs',
        sentence: (n: string) => `${n} live records could not be judged against this check before it goes live, because it reads `
            + 'a value an update computes (a computed field or an aggregation); each is judged when it is next updated',
    },
    /** An entity check added or changed that reads a stored field some live records hold no value for. */
    records_without_value_read_by_check: {
        outcome: 'informs',
        sentence: (n: string) => `${n} live records hold no value for a field this check reads, so the check may not fire over them until they do`,
    },
} as const satisfies Record<string, { readonly outcome: FindingOutcome; readonly sentence: (count: string) => string }>;

export type FindingCode = keyof typeof FINDINGS;

/**
 * One finding: which change it is about (the change's path), what was found (its code, whose
 * outcome is fixed), and how many records or runs, read how. Codes and counts only (ADR-0150 D2).
 */
export interface PublicationFinding {
    readonly code: FindingCode;
    readonly outcome: FindingOutcome;
    /**
     * The element the count is about — a field's type, vocabulary or `unique`, a transition, a flow —
     * in the vocabulary of the diff's paths. It may name an element below the change that reached it:
     * a field removed whole reaches each of its transitions.
     */
    readonly path: string;
    readonly count: number;
    readonly precision: CountPrecision;
    /** The size of the sample an `estimated` count was read over; absent on any other. */
    readonly sample_size?: number;
}

/** A finding for `code` at `path`, its outcome the code's. */
export function publicationFinding(
    code: FindingCode,
    path: string,
    count: number,
    precision: Exclude<CountPrecision, 'estimated'>,
): PublicationFinding {
    return { code, outcome: FINDINGS[code].outcome, path, count, precision };
}

/** A finding for `code` at `path` whose count was estimated over a sample of `sampleSize` records. */
export function estimatedFinding(code: FindingCode, path: string, count: number, sampleSize: number): PublicationFinding {
    return { code, outcome: FINDINGS[code].outcome, path, count, precision: 'estimated', sample_size: sampleSize };
}

/** The fixed sentence of a finding: its code's, with its count and how it was read. */
export function findingSentence(finding: PublicationFinding): string {
    const count = finding.precision === 'at_least'
        ? `At least ${finding.count}`
        : finding.precision === 'estimated'
            ? `An estimated ${finding.count} (over a sample of ${finding.sample_size ?? 0})`
            : String(finding.count);
    return `${finding.path}: ${FINDINGS[finding.code].sentence(count)}.`;
}

/** One change a plan names: where it is and what kind of change it is, never the values on either side. */
export interface PlanChange {
    readonly section: ContractSectionName;
    readonly path: string;
    readonly kind: PublicationChangeKind;
}

/**
 * What a publication was, as its approver saw it and the evidence records it (ADR-0150 D2): the
 * version it was made over and the one it makes live, every change between them, every finding the
 * probes of those changes reported, and the instant their counts were read. Codes and counts only —
 * never a stored value, a record's content, a user's name or free text — so it is exported with the
 * evidence without carrying personal data. Stored by the digest of its canonical JSON.
 */
export interface PublicationPlan {
    readonly base_hash: string | null;
    readonly proposed_hash: string;
    /** When the probes read their counts, on the database's clock (ISO 8601). */
    readonly counted_at: string;
    readonly changes: readonly PlanChange[];
    readonly findings: readonly PublicationFinding[];
}

export const FINDING_CODES = Object.keys(FINDINGS) as readonly FindingCode[];
