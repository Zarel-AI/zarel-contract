// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import type { LogEntry, LogSink } from '@zarel-ai/core';

export class TestLogCollector {
    readonly entries: LogEntry[] = [];

    readonly sink: LogSink = (entry: LogEntry): void => {
        this.entries.push(entry);
    };

    clear(): void {
        this.entries.length = 0;
    }

    count(): number {
        return this.entries.length;
    }
}
