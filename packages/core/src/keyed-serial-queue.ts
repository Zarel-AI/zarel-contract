// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Runs work one at a time per key, in arrival order, and lets different keys run side by side.
 *
 * The primitive for "one of these at a time for the same thing" inside one process — one
 * conversation turn per session, for instance. A task waits for the one queued before it under the
 * same key to SETTLE, whether that one resolved or threw: a failed task does not hold its key, and
 * its failure is its own caller's, never the next task's. A key leaves the map once nothing is
 * queued under it.
 */
export class KeyedSerialQueue {
    private readonly tails = new Map<string, Promise<void>>();

    async run<T>(key: string, task: () => Promise<T>): Promise<T> {
        const previous = this.tails.get(key) ?? Promise.resolve();
        let release!: () => void;
        const settled = new Promise<void>((resolve) => { release = resolve; });
        const tail = previous.then(() => settled);
        this.tails.set(key, tail);
        await previous;
        try {
            return await task();
        } finally {
            release();
            if (this.tails.get(key) === tail) this.tails.delete(key);
        }
    }

    /** How many keys have work queued or running — for a caller that wants to see the queue drain. */
    get size(): number {
        return this.tails.size;
    }
}
