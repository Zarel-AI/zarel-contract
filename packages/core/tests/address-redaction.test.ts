// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The pieces under the logger's address chokepoint: the keyed digest is HMAC-SHA256,
 * computed without `node:crypto` because this package also runs in a browser, so it is held to
 * Node's own implementation here; and the shapes find an address inside free text.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { hmacSha256, redactAddresses } from '../src/address-redaction';

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('hmacSha256', () => {
    it.each([
        ['', ''],
        ['key', 'The quick brown fox jumps over the lazy dog'],
        ['k', 'a'.repeat(55)],
        ['k', 'a'.repeat(56)],
        ['k', 'a'.repeat(64)],
        ['k', 'ñandú@correo.example — ✓'],
        ['x'.repeat(64), 'block-sized key'],
        ['y'.repeat(100), 'a key longer than one block is hashed first'],
    ])('equals node:crypto for key %j and message %j', (key, message) => {
        expect(hex(hmacSha256(utf8(key), utf8(message)))).toBe(createHmac('sha256', key).update(message).digest('hex'));
    });

    it('equals node:crypto on random keys and messages', () => {
        for (let i = 0; i < 50; i += 1) {
            const key = randomBytes(1 + (i * 7) % 130);
            const message = randomBytes((i * 37) % 300);
            expect(hex(hmacSha256(key, message))).toBe(createHmac('sha256', key).update(message).digest('hex'));
        }
    });
});

describe('redactAddresses', () => {
    const digest = /^addr:[0-9a-f]{12}$/;

    it.each([
        'ana@example.com',
        'Ana.Perez+tag@mail.example.co.uk',
        'a_b-c%d!e@sub-domain.example.io',
        'jose@correo.españa.es',
        'ana%40example.com',
        'ANA%40EXAMPLE.COM',
        '+5491122334455',
        '+54 9 11 2233-4455',
        '+1 (555) 123-4567',
        '+44.20.7946.0958',
        '%2B5491122334455',
    ])('replaces %j whole', (address) => {
        expect(redactAddresses(address)).toMatch(digest);
    });

    it.each([
        'user@host',
        '@zarel-ai/core@1.0.0',
        'name@1.2.3',
        '2026-10-15T10:00:00+05:30',
        '+12345',
        '5491122334455',
        '+0123456789',
        '+1234567890123456789',
        'a + b = c',
        '',
        'nothing here',
    ])('leaves %j as it is', (text) => {
        expect(redactAddresses(text)).toBe(text);
    });

    it('replaces only the address inside a sentence, keeping its delimiters', () => {
        expect(redactAddresses('to <ana@example.com>, "bo@example.org"; ?email=cy@example.net&x=1. Then +5491122334455.'))
            .toMatch(/^to <addr:[0-9a-f]{12}>, "addr:[0-9a-f]{12}"; \?email=addr:[0-9a-f]{12}&x=1\. Then addr:[0-9a-f]{12}\.$/);
    });

    it('is linear on a long run with no address in it', () => {
        const long = 'a'.repeat(200_000) + '+' + '1'.repeat(200_000) + '%40'.repeat(50_000);
        const started = Date.now();
        expect(redactAddresses(long)).toBe(long);
        expect(Date.now() - started).toBeLessThan(2000);
    });
});
