// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * No log line carries an address. `Logger.log` is the one chokepoint: every
 * string a sink receives has its address-shaped substrings replaced by `addr:<12 hex>`, an HMAC under
 * a per-process random key. Every test reads what a SINK received, never what a caller passed.
 */
import { createHmac, createHash } from 'node:crypto';
import { Logger, LogLevel, setDefaultLogSink, resetDefaultLogSink, type LogEntry } from '../src/logger';
import { DomainError } from '../src/domain-error';
import { declared } from '../src/error-context';
import { TestLogCollector } from './support/test-log-collector.js';

const DIGEST = /addr:[0-9a-f]{12}/g;

/** Everything a sink could write: the message, the entry's context and `raw`, as JSON. */
function written(entry: LogEntry): string {
    return [entry.message, entry.service, entry.traceId, entry.spanId, JSON.stringify(entry.context), JSON.stringify(entry.raw)].join('\n');
}

function capture(): { logger: Logger; collector: TestLogCollector } {
    const collector = new TestLogCollector();
    setDefaultLogSink(collector.sink);
    return { logger: new Logger({ level: LogLevel.DEBUG, format: 'json', timestamp: false, environment: 'test' }), collector };
}

describe('Logger — the address chokepoint', () => {
    afterEach(() => {
        resetDefaultLogSink();
    });

    it('digests an email in the message', () => {
        const { logger, collector } = capture();
        logger.info('sent a code to ana.perez+recovery@example.com today');
        const entry = collector.entries[0]!;
        expect(entry.message).toMatch(/^sent a code to addr:[0-9a-f]{12} today$/);
        expect(entry.raw.message).toBe(entry.message);
        expect(written(entry)).not.toContain('example.com');
    });

    it('digests an address anywhere in nested metadata, and in an array', () => {
        const { logger, collector } = capture();
        logger.warn('lookup', {
            metadata: { tenant: 'acme', person: { contact: { email: 'Ana@Example.com' } }, recipients: ['bo@example.org', 'tenant acme', ['cy@example.net']] },
        });
        const text = written(collector.entries[0]!);
        expect(text).not.toMatch(/example\.(com|org|net)/i);
        const meta = (collector.entries[0]!.raw.metadata as { person: { contact: { email: string } }; recipients: unknown[] });
        expect(meta.person.contact.email).toMatch(/^addr:[0-9a-f]{12}$/);
        expect(meta.recipients[1]).toBe('tenant acme');
        expect((meta.recipients[2] as string[])[0]).toMatch(/^addr:[0-9a-f]{12}$/);
    });

    it('digests an Error\'s message and domain context after their conversion', () => {
        const { logger, collector } = capture();
        const error = new DomainError('CONFLICT', 'no user ana@example.com', { identifier: declared('ana@example.com') });
        logger.error('failed', { error });
        const entry = collector.entries[0]!;
        const payload = entry.raw.error as Record<string, unknown>;
        expect(payload.message).toContain('addr:');
        // Only the stack's frames are written, so the header that repeats the message is not.
        expect(payload.stack).toEqual(expect.any(Array));
        expect(payload.domainContext).toEqual({ identifier: expect.stringMatching(/^addr:[0-9a-f]{12}$/) as unknown });
        expect(written(entry)).not.toContain('ana@example.com');
    });

    it('digests an E.164 number, formatted or percent-encoded, and an encoded email', () => {
        const { logger, collector } = capture();
        logger.info('whatsapp from +5491122334455', { metadata: { formatted: '+54 9 11 2233-4455', query: 'phone=%2B5491122334455&email=ana%40example.com' } });
        const text = written(collector.entries[0]!);
        expect(text).not.toMatch(/2233|example\.com/);
        expect(collector.entries[0]!.message).toMatch(/^whatsapp from addr:[0-9a-f]{12}$/);
    });

    it('leaves a string with no address byte-identical, and the JSON shape of an address-free entry unchanged', () => {
        const { logger, collector } = capture();
        const context = {
            traceId: 't-1',
            metadata: { pkg: '@zarel-ai/core@1.0.0', at: '2026-10-15T10:00:00+05:30', delta: '+1', id: 5491122334455, n: null, ok: true, list: [1, 'two', undefined], when: new Date(0) },
        };
        logger.info('plain user@host message, +12 and 1+1', context);
        const entry = collector.entries[0]!;
        expect(entry.message).toBe('plain user@host message, +12 and 1+1');
        expect(JSON.stringify(entry.context)).toBe(JSON.stringify(context));
        expect(JSON.stringify(entry.raw)).toBe(JSON.stringify({
            level: 'INFO', environment: 'test', traceId: 't-1', message: 'plain user@host message, +12 and 1+1', metadata: context.metadata,
        }));
    });

    it('gives the same address the same digest within a process, whatever its case or encoding, and another address another', () => {
        const { logger, collector } = capture();
        logger.info('a', { metadata: { x: 'ana@example.com', y: 'ANA@EXAMPLE.COM', z: 'ana%40example.com', w: 'bo@example.com' } });
        logger.info('ana@example.com');
        const meta = collector.entries[0]!.raw.metadata as Record<string, string>;
        expect(meta.x).toBe(meta.y);
        expect(meta.x).toBe(meta.z);
        expect(meta.w).not.toBe(meta.x);
        expect(collector.entries[1]!.message).toBe(meta.x);
        expect(meta.x).toMatch(/^addr:[0-9a-f]{12}$/);
    });

    it('keys the digest with a per-process secret, so a dictionary of addresses cannot recover it', () => {
        const { logger, collector } = capture();
        logger.info('ana@example.com');
        const digest = collector.entries[0]!.message.slice('addr:'.length);
        expect(digest).not.toBe(createHash('sha256').update('ana@example.com').digest('hex').slice(0, 12));
        expect(digest).not.toBe(createHmac('sha256', Buffer.alloc(32)).update('ana@example.com').digest('hex').slice(0, 12));
        let other = '';
        jest.isolateModules(() => {
            // A second process is a second module instance: a second key.
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const fresh = require('../src/address-redaction') as typeof import('../src/address-redaction');
            other = fresh.redactAddresses('ana@example.com');
        });
        expect(other).toMatch(/^addr:[0-9a-f]{12}$/);
        expect(other).not.toBe(collector.entries[0]!.message);
    });

    it('survives a cycle, and digests what the cycle holds', () => {
        const { logger, collector } = capture();
        const node: Record<string, unknown> = { email: 'ana@example.com' };
        node.self = node;
        node.list = [node];
        expect(() => logger.info('cyclic', { metadata: node })).not.toThrow();
        const text = written(collector.entries[0]!);
        expect(text).not.toContain('ana@example.com');
        expect(text).toContain('[Circular]');
    });

    it('bounds the walk: a structure deeper than the bound is cut, and nothing past the cut is written', () => {
        const { logger, collector } = capture();
        let deep: Record<string, unknown> = { email: 'ana@example.com' };
        for (let i = 0; i < 200; i += 1) deep = { next: deep };
        logger.info('deep', { metadata: deep });
        const text = written(collector.entries[0]!);
        expect(text).not.toContain('ana@example.com');
        expect(text).toContain('[Truncated]');
    });

    it('digests an address used as a key', () => {
        const { logger, collector } = capture();
        logger.info('by key', { metadata: { 'ana@example.com': 3 } });
        expect(written(collector.entries[0]!)).not.toContain('ana@example.com');
    });

    it('a per-logger sink cannot bypass it, and the caller\'s context is not mutated', () => {
        const collector = new TestLogCollector();
        const logger = new Logger({ level: LogLevel.INFO, format: 'text', timestamp: false, sink: collector.sink });
        const context = { metadata: { email: 'ana@example.com' } };
        logger.info('to ana@example.com', context);
        expect(written(collector.entries[0]!)).not.toContain('ana@example.com');
        expect(context.metadata.email).toBe('ana@example.com');
    });

    it('the default stderr sink writes the digest, in both formats', () => {
        const chunks: string[] = [];
        const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => { chunks.push(String(chunk)); return true; });
        try {
            resetDefaultLogSink();
            new Logger({ level: LogLevel.INFO, format: 'json', timestamp: false }).info('to ana@example.com', { metadata: { to: '+5491122334455' } });
            new Logger({ level: LogLevel.INFO, format: 'text', timestamp: false }).info('to ana@example.com', { metadata: { to: '+5491122334455' } });
        } finally {
            spy.mockRestore();
        }
        expect(chunks).toHaveLength(2);
        expect(chunks.join('')).not.toMatch(/ana@example\.com|5491122334455/);
        expect(chunks.join('').match(DIGEST)).toHaveLength(4);
    });
});
