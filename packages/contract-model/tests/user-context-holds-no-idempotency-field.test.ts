// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-3: the actor carries no idempotency field.
 *
 * A write's idempotency key is the write boundary's (`defineWrite`, `http-surface` §3): the executor holds
 * it first on the transaction it opens, and nothing a repository or a seam reads off the actor takes its
 * place. `UserContext` once carried it (`write_idempotency_key`), and six repositories recorded it in a
 * transaction of their own; the field is gone, and this holds it gone two ways — the type, which
 * `typecheck:all` checks over the test programs, and the source, which fires under jest.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { UserContext } from '../src/domain/types/permission';

/** `never` when no key of `UserContext` names idempotency; a key that does makes this fail to compile. */
type IdempotencyKeysOfTheActor = Extract<keyof UserContext, `${string}idempotency${string}`>;
const NO_SUCH_KEY: [IdempotencyKeysOfTheActor] extends [never] ? true : false = true;

const SOURCE = path.resolve(__dirname, '../src/domain/types/permission.ts');

/** The members of `interface UserContext`, brace-matched from its declaration. */
function userContextBody(src: string): string {
    const open = src.indexOf('export interface UserContext');
    const start = src.indexOf('{', open);
    let depth = 0;
    for (let i = start; i < src.length; i += 1) {
        if (src[i] === '{') depth += 1;
        if (src[i] === '}') {
            depth -= 1;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    throw new Error('interface UserContext is not closed');
}

describe('the actor holds no idempotency field (QI-3)', () => {
    it('no key of UserContext names idempotency', () => {
        expect(NO_SUCH_KEY).toBe(true);
    });

    it('its declaration names none, and the scan sees one when it is planted', () => {
        const body = userContextBody(fs.readFileSync(SOURCE, 'utf8'));
        expect(body).not.toMatch(/idempotency/i);
        expect(body.length).toBeGreaterThan(500);
        expect(userContextBody('export interface UserContext {\n    readonly write_idempotency_key?: string;\n}')).toMatch(/idempotency/i);
    });
});
