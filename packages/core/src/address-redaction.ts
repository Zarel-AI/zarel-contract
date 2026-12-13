// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { ownValue } from './has-key.js';
import { loggableErrorOf } from './loggable-error.js';
/**
 * What `Logger.log` runs on every entry before any sink sees it: no log line
 * carries an address. Every address-shaped substring of every string — an email, an E.164 number,
 * either one percent-encoded — becomes `addr:<12 hex>`, the first six bytes of an HMAC-SHA256 under a
 * key drawn once per process. The same address gives the same digest for the life of the process, so
 * lines still correlate; the key is never written down, so a dictionary of addresses recovers nothing.
 *
 * WHY THE HASH IS WRITTEN HERE. This package also runs in a browser (the Dashboard and the website's
 * client bundle reach it through `@zarel-ai/contract-model/field-types`), so it cannot import `node:crypto`,
 * and Web Crypto's HMAC is asynchronous where a log call is not. The key comes from Web Crypto's
 * `getRandomValues`, a global in every browser and in Node from 19 (`engines` says 20).
 * `tests/address-redaction.test.ts` holds the digest to `node:crypto`'s.
 *
 * THE SHAPES find an address inside free text, so they are bounded and delimited where a check of a
 * whole value (is this provider id an address?) need not be: every value that is exactly one address
 * by these shapes, written with a literal `@` or `+`, is an address by the broader whole-value shapes
 * `[^\s@]+@[^\s@]+\.[^\s@]+` and `\+?[0-9][0-9 ().-]{5,}` too. A national number with no `+` is not
 * E.164-shaped and is not recognised: it cannot be told from an id or a count.
 */

/** An email's `@`, as written or percent-encoded. Each one is where a search for an email starts. */
const AT_SIGN = /@|%40/gi;
/** One character of an email's local part: every one but those that delimit it in a URL, a quote or a list. */
const LOCAL_CHAR = /^[\p{L}\p{N}._%+!#$^~*-]$/u;
const LOCAL_MAX = 64;
/** An email's domain, read from just after its `@`: dot-separated labels, the last one starting with a letter. */
const DOMAIN = /(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.){1,8}\p{L}(?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?/uy;
/** `+`, a non-zero country digit, then 6–14 more digits, each after at most two separators. */
const E164_IN_TEXT = /(?:\+|%2B)[1-9](?:[ ().-]{0,2}\d){6,14}(?!\d)/gi;
/** Every string with an address holds one of these; one with none is returned as it is. */
const MAY_HOLD_ADDRESS = /[@+]|%(?:40|2b)/i;

const MAX_DEPTH = 32;
const MAX_NODES = 10_000;
const CIRCULAR = '[Circular]';
const TRUNCATED = '[Truncated]';

// ── SHA-256 (FIPS 180-4) and HMAC (RFC 2104) ─────────────────────────────────

const K = Int32Array.from([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

// The state is held as int32 (`| 0`): a uint32 above 2^31 is a heap double to V8, and that alone
// made a digest four times slower.
const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
const IV = Int32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const W = new Int32Array(64);

/** Folds the 64-byte block at `offset` of `view` into `state`. */
function compress(state: Int32Array, view: DataView, offset: number): void {
    for (let t = 0; t < 16; t += 1) W[t] = view.getInt32(offset + t * 4);
    for (let t = 16; t < 64; t += 1) {
        const w15 = W[t - 15];
        const w2 = W[t - 2];
        const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
        const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
    for (let t = 0; t < 64; t += 1) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + W[t]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0; state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
    state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0; state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}

/**
 * SHA-256 of a message whose first `prefixLength` bytes (whole blocks) are already folded into
 * `from`, followed by `message`. From `IV` with no prefix it is plain SHA-256.
 */
function sha256From(from: Int32Array, prefixLength: number, message: Uint8Array): Uint8Array {
    // Padding: 0x80, zeros to 56 mod 64, then the bit length as a 64-bit big-endian integer.
    const length = message.length;
    const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
    padded.set(message);
    padded[length] = 0x80;
    const view = new DataView(padded.buffer);
    const bits = (prefixLength + length) * 8;
    view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
    view.setUint32(padded.length - 4, bits >>> 0);
    const state = from.slice();
    for (let offset = 0; offset < padded.length; offset += 64) compress(state, view, offset);
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1) outView.setInt32(i * 4, state[i]);
    return out;
}

/** A key's two HMAC pads, each already folded into SHA-256's state: what every MAC under it starts from. */
interface KeyedState {
    readonly inner: Int32Array;
    readonly outer: Int32Array;
}

function keyedState(key: Uint8Array): KeyedState {
    const block = new Uint8Array(64);
    block.set(key.length > 64 ? sha256From(IV, 0, key) : key);
    const pad = (byte: number): Int32Array => {
        const padded = block.map((b) => b ^ byte);
        const state = IV.slice();
        compress(state, new DataView(padded.buffer), 0);
        return state;
    };
    return { inner: pad(0x36), outer: pad(0x5c) };
}

function mac(keyed: KeyedState, message: Uint8Array): Uint8Array {
    return sha256From(keyed.outer, 64, sha256From(keyed.inner, 64, message));
}

/** HMAC-SHA256 of `message` under `key`. */
export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
    return mac(keyedState(key), message);
}

// ── The digest ───────────────────────────────────────────────────────────────

/** This process's key, drawn on first use and never written anywhere: held only as its two pads. */
let processKey: KeyedState | undefined;

function keyed(): KeyedState {
    if (processKey === undefined) {
        const key = new Uint8Array(32);
        globalThis.crypto.getRandomValues(key);
        processKey = keyedState(key);
    }
    return processKey;
}

const encoder = new TextEncoder();

/** One address's digest. The canonical form makes one address one digest: an email's case and an encoding do not count. */
function digest(canonical: string): string {
    const bytes = mac(keyed(), encoder.encode(canonical));
    let hex = '';
    for (let i = 0; i < 6; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
    return `addr:${hex}`;
}

/** The character that ends just before `index`: a surrogate pair is one character. */
function charBefore(text: string, index: number): string {
    const low = text.charCodeAt(index - 1);
    if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
        const high = text.charCodeAt(index - 2);
        if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
    }
    return text.charAt(index - 1);
}

/**
 * Every email in `text`, digested. The search starts at each `@` and reads the local part backwards
 * and the domain forwards, each bounded, so it is linear in `text` — a pattern that tried every
 * starting position of a long run of local characters was quadratic in it.
 */
function redactEmails(text: string): string {
    let out = '';
    let copied = 0;
    AT_SIGN.lastIndex = 0;
    for (let at = AT_SIGN.exec(text); at !== null; at = AT_SIGN.exec(text)) {
        let start = at.index;
        while (start > copied && at.index - start < LOCAL_MAX) {
            const ch = charBefore(text, start);
            if (!LOCAL_CHAR.test(ch)) break;
            start -= ch.length;
        }
        if (start === at.index) continue;
        DOMAIN.lastIndex = at.index + at[0].length;
        const domain = DOMAIN.exec(text);
        if (domain === null) continue;
        out += text.slice(copied, start) + digest(`${text.slice(start, at.index)}@${domain[0]}`.toLowerCase());
        copied = DOMAIN.lastIndex;
        AT_SIGN.lastIndex = copied;
    }
    return copied === 0 ? text : out + text.slice(copied);
}

/** `text` with every address-shaped substring replaced by its digest. */
export function redactAddresses(text: string): string {
    if (!MAY_HOLD_ADDRESS.test(text)) return text;
    return redactEmails(text).replace(E164_IN_TEXT, (phone) => digest(`+${phone.replace(/^%2B/i, '').replace(/\D/g, '')}`));
}

// ── The walk ─────────────────────────────────────────────────────────────────

interface Walk {
    readonly ancestors: Set<object>;
    nodes: number;
}

function hasToJSON(value: object): value is { toJSON(key: string): unknown } {
    return typeof (value as { toJSON?: unknown }).toJSON === 'function';
}

function redactNode(value: unknown, key: string, depth: number, walk: Walk): unknown {
    if (typeof value === 'string') return redactAddresses(value);
    if (value === null || typeof value !== 'object') return value;
    // A Date serialises to its ISO string, which holds no address: kept as the object it is.
    if (value instanceof Date) return value;
    // An Error is written as what may be written of it — wherever it rides, a class
    // instance's field or a cycle's member included, since this is the one walk every entry takes.
    if (value instanceof Error) return redactNode(loggableErrorOf(value), key, depth, walk);
    if (walk.ancestors.has(value)) return CIRCULAR;
    walk.nodes += 1;
    if (depth >= MAX_DEPTH || walk.nodes > MAX_NODES) return TRUNCATED;
    // What JSON.stringify would write is what toJSON answers, so that is what is redacted.
    if (hasToJSON(value)) return redactNode(value.toJSON(key), key, depth, walk);
    walk.ancestors.add(value);
    try {
        if (Array.isArray(value)) {
            const out: unknown[] = new Array<unknown>(value.length);
            for (let i = 0; i < value.length; i += 1) out[i] = redactNode(value[i], String(i), depth + 1, walk);
            return out;
        }
        // Own enumerable string keys are what JSON.stringify writes; a key can be an address too.
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value)) {
            out[redactAddresses(k)] = redactNode(ownValue(value as Record<string, unknown>, k), k, depth + 1, walk);
        }
        return out;
    } finally {
        walk.ancestors.delete(value);
    }
}

/**
 * A copy of `value` in which every string — keys included — has its addresses digested. The caller's
 * value is never changed. The copy serialises exactly as `value` would, except that a cycle becomes
 * `'[Circular]'` (where JSON.stringify throws) and the walk stops at depth 32 or 10 000 objects with
 * `'[Truncated]'`, so nothing it did not read is written.
 */
export function redactLogValue(value: unknown): unknown {
    return redactNode(value, '', 0, { ancestors: new Set(), nodes: 0 });
}
