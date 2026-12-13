// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { KeyedSerialQueue } from '../src/keyed-serial-queue';

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

describe('KeyedSerialQueue', () => {
    it('runs one task at a time per key, in arrival order', async () => {
        const q = new KeyedSerialQueue();
        const log: string[] = [];
        let releaseFirst!: () => void;
        const first = q.run('s1', async () => { log.push('a:start'); await new Promise<void>((r) => { releaseFirst = r; }); log.push('a:end'); });
        const second = q.run('s1', async () => { log.push('b'); });
        await tick();
        expect(log).toEqual(['a:start']);       // `b` waits for `a` to settle
        releaseFirst();
        await Promise.all([first, second]);
        expect(log).toEqual(['a:start', 'a:end', 'b']);
    });

    it('runs different keys side by side', async () => {
        const q = new KeyedSerialQueue();
        const log: string[] = [];
        let release!: () => void;
        const blocked = q.run('s1', () => new Promise<void>((r) => { release = r; }));
        await q.run('s2', async () => { log.push('s2'); });
        expect(log).toEqual(['s2']);
        release();
        await blocked;
    });

    it('a task that throws does not hold its key, and its error is its own', async () => {
        const q = new KeyedSerialQueue();
        await expect(q.run('s1', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
        await expect(q.run('s1', async () => 'next')).resolves.toBe('next');
    });

    it('a key leaves the map once nothing is queued under it', async () => {
        const q = new KeyedSerialQueue();
        await q.run('s1', async () => undefined);
        expect(q.size).toBe(0);
    });
});
