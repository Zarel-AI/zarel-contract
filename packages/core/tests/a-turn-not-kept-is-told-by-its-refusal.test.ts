// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `saysTurnNotKept`: which errors already say that the store kept no turn, so a caller passes them up as they
 * are. The pin's refusal is told by its class and not by its code, which a resolution refused before any write
 * answers too.
 */
import { DomainError, PinnedLlmServiceNotFoundError, saysTurnNotKept, TurnNotPersistedError, TurnRefusedErasedError } from '../src/index';

class ResolvedNoServiceError extends DomainError {
    constructor() { super('UNKNOWN_LLM_SERVICE', 'refused before any write'); }
}

describe('saysTurnNotKept', () => {
    it.each<[string, unknown]>([
        ['a turn not persisted', new TurnNotPersistedError('the session write failed')],
        ['a turn refused as erased', new TurnRefusedErasedError()],
        ['the refusal of the session\'s pin', new PinnedLlmServiceNotFoundError({ name: 'primary' })],
    ])('%s says so', (_name, error) => {
        expect(saysTurnNotKept(error)).toBe(true);
    });

    it.each<[string, unknown]>([
        ['the pin\'s code on a refusal before any write', new ResolvedNoServiceError()],
        ['a plain error under the pin refusal\'s name', Object.assign(new Error('x'), { name: 'PinnedLlmServiceNotFoundError' })],
        ['a code that is no text', { code: 42 }],
        ['an error with no code', new Error('x')],
        ['null', null],
        ['undefined', undefined],
    ])('%s does not', (_name, error) => {
        expect(saysTurnNotKept(error)).toBe(false);
    });
});
