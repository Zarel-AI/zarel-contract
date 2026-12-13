// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Response formatting types
 */

import type { ResolvedTreatment } from '../types/treatment.js';
import type { TopicScopeStrategy } from '../types/topic.js';
import type { PendingPrerequisiteContext } from './compilation.js';
import type { ConversationConnectionRequired, ConversationPendingApproval, ConversationResponse } from './conversation.js';

/** A value as a JSON reply carries it: a number stays a number, a currency is `{ amount, currency_code }`. */
export type ReplyJsonValue =
    | string | number | boolean | null
    | readonly ReplyJsonValue[]
    | { readonly [key: string]: ReplyJsonValue };

/** Wording. The only segment an interaction treatment may change. */
export interface ReplyTextSegment {
    readonly kind: 'text';
    readonly text: string;
}

/**
 * One value the application supplied (`regulatory.md` §1), in both of the forms a reply can show it
 * in. No treatment changes either: it is shown whole, or not at all.
 */
export interface ReplyValueSegment {
    readonly kind: 'value';
    readonly text: string;
    readonly json: ReplyJsonValue;
    /** The reference the model wrote for a value it never saw: it keeps this, never the value. */
    readonly hidden_reference?: string;
    /** A whole reply the runtime wrote: values may be spelled into it, so the model's view of it holds none of it. */
    readonly application_reply?: true;
}

/**
 * One part of a stored turn as the model reads it back (`regulatory` §1). `withheld` stands for a
 * reply the runtime wrote whole, whose values cannot be told from its wording.
 */
export type TurnModelPart =
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'value'; readonly text: string; readonly json: ReplyJsonValue }
    | { readonly kind: 'reference'; readonly path: string }
    | { readonly kind: 'withheld' };

/**
 * What a stored turn keeps for the model, beside the reply it is never sent. Structure and no
 * format: the wording, the values the model may see, the references for those it may not, the notices.
 */
export interface TurnModelForm {
    readonly parts: readonly TurnModelPart[];
    readonly notices: readonly ReplyNoticeSegment[];
}

/** What the runtime tells the person beside the reply, never written by the model. */
export type ReplyNotice =
    | { readonly type: 'pending_approvals'; readonly approvals: readonly ConversationPendingApproval[] }
    | { readonly type: 'connections_required'; readonly connections: readonly ConversationConnectionRequired[] }
    /** The code a text channel answers a challenge with. `channel_name` is whether its prose is written at all: a structured client shows a control. */
    | { readonly type: 'pending_confirmation'; readonly id: string; readonly code: string; readonly channel_name: string; readonly expires_at?: string }
    /** A turn refused before it acted (`conversation` §5): the whole reply of its `failed` assistant turn, the refusal's code. */
    | { readonly type: 'turn_failed'; readonly code: string };

/** A notice is the same field in every format: a structured field of the reply, and prose in a text format. */
export interface ReplyNoticeSegment {
    readonly kind: 'notice';
    readonly notice: ReplyNotice;
    /** The turn's locale: what the prose of a text format is written in. */
    readonly locale: string;
}

export type ReplyBodySegment = ReplyTextSegment | ReplyValueSegment;
export type ReplySegment = ReplyBodySegment | ReplyNoticeSegment;

/** A reply before it is rendered. It stays structured until `renderReply`, which is the last step. */
export interface FormattedResponse {
    segments: readonly ReplySegment[];
    suggestions?: string[];
}

/**
 * Who wrote a reply's body. `forbid_text_body` holds the MODEL to a JSON body; a body the runtime wrote
 * itself (a paused write's notice) is the application's own answer, never refused as the model's prose.
 */
export type BodyAuthor = 'model' | 'runtime';

/**
 * A reply as a stored assistant turn holds it (`conversation` §8): its segments, values and notices
 * included, and no format. A stored turn answers nobody, so each door that reads one renders it with
 * the treatment of the session's channel. It holds a hidden value, which `TurnModelForm` never does.
 */
export interface StoredReply {
    readonly segments: readonly ReplySegment[];
    readonly author: BodyAuthor;
    /**
     * The answer of the turn this reply answered, whole, as the turn's settle stored it, so a
     * client reading the stored turn after a `202` reads everything the answer said. Stamped only by
     * `withAnswer`. Absent on a reply no answer was stored with (a `pending` or `failed` turn's).
     */
    readonly outcome?: StoredAnswer;
}

/**
 * THE answer a turn's settle stores (`conversation` §6): a turn's `ConversationResponse` less
 * what is no answer's to keep, so a member the answer gains is stored, and read back, by
 * construction. Each member left out is held once elsewhere:
 * - `message`: the reply's words are this reply's segments, rendered by each door for its channel;
 * - `connections_required`, `pending_approvals`: the reply's notices, which a text format writes out;
 * - `pending_confirmation`: the session's, which a later decision ends, so it is read from the session;
 * - `conversation_turn_seq`: the turn's own place in the session, which every read already names;
 * - `data`: what the intent answered — a record's values, a run's state — each sealed under its own
 *   subject's or run's key (`data-access` §4), never under the session's this reply is sealed under:
 *   a conversation's record values are its actions' (`recordAction`), a run's are the run's;
 * - `_debug`: what a deployment shows a debugging caller, never kept.
 */
export type StoredAnswer = Omit<
    ConversationResponse,
    'message' | 'connections_required' | 'pending_approvals' | 'pending_confirmation' | 'conversation_turn_seq' | 'data' | '_debug'
>;

/** The session a stored turn belongs to, as far as rendering it goes. */
export interface StoredReplySession {
    readonly channel_name: string;
}

/** What a door renders a session's stored turns with: `cognitive-engine`'s one render, injected. */
export type StoredReplyRendererFor = (tenantName: string, session: StoredReplySession) => Promise<(reply: StoredReply) => string>;

/** A reply as it goes out, and what is stored of it. */
export interface RenderedResponse {
    message: string;
    suggestions?: string[];
    /** What the stored turn keeps for the model, which is never sent `message` or `reply`. */
    model_form: TurnModelForm;
    /** What the stored turn keeps of the reply, for every door that reads it back. */
    reply: StoredReply;
}

/**
 * Off-topic response marker carried on ResponseFormatterContext.
 * Present only when TopicGateService returns verdict 'off_topic' and
 * ConversationService short-circuits the orchestrator. The LLMResponseFormatter
 * detects this marker and assembles a bounded, persona-aware generation
 * request that explains the scope boundary through the existing LLM path.
 */
export interface OffTopicContext {
    readonly scope_summary: string;
    readonly matched_topics?: readonly string[];
    readonly off_topic_instruction?: string;
    readonly confidence: number;
    readonly strategy: TopicScopeStrategy;
}

export interface ResponseFormatterContext {
    userMessage: string;
    channel_name: import('../../schemas/intent.js').ChannelName;
    tenantName: string;
    isUnregistered?: boolean;
    pending_prerequisite?: PendingPrerequisiteContext;
    prerequisite_completed?: boolean;
    continued_after_prerequisite?: boolean;
    resolvedTreatment?: ResolvedTreatment;
    off_topic?: OffTopicContext;
    /**
     * What a reply's value references are resolved and formatted with. A reply about a
     * result that arrives without it is not rendered from the model at all: the formatter answers
     * with its deterministic fallback. Absent on the off-topic path, which carries no result.
     */
    reply_values?: ReplyValueFormat;
}

/**
 * A hidden value, read for the renderer after the model has finished: the record as its REST
 * read answers it to the turn's actor, or `null` when that read does not reach it.
 */
export type HiddenValueReader = (entity: string, id: number) => Promise<Readonly<Record<string, unknown>> | null>;

/**
 * What the contract names each entity (`entity → label`), each field (`entity → field → label`) and
 * each option of an enum field (`entity → field → option → label`) in the turn's locale, its canonical
 * label where that locale has none: what the deterministic reply shows a record with, field by field,
 * and what an option is shown and named as in any reply.
 */
export interface ReplyLabels {
    readonly entities: ReadonlyMap<string, string>;
    readonly fields: ReadonlyMap<string, ReadonlyMap<string, string>>;
    readonly values: ReadonlyMap<string, ReadonlyMap<string, ReadonlyMap<string, string>>>;
}

/**
 * The turn's locale, the declared type of each field per entity (`entity → field → type`), what the
 * contract labels them in that locale, and where a hidden value is read.
 */
export interface ReplyValueFormat {
    readonly locale: string;
    readonly fieldTypes: ReadonlyMap<string, ReadonlyMap<string, string>>;
    readonly labels: ReplyLabels;
    readonly hiddenValues: HiddenValueReader;
}

export interface GeneratedResponse {
    message: string;
    suggestions?: string[];
}
