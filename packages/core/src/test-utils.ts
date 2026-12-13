// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import type { LogEntry, LogSink } from './logger.js';

export class TestLogCollector {
    readonly entries: LogEntry[] = [];

    readonly sink: LogSink = (entry: LogEntry): void => {
        this.entries.push(entry);
    };

    clear(): void {
        this.entries.length = 0;
    }

    findByMessage(substring: string): LogEntry[] {
        return this.entries.filter(e => e.message.includes(substring));
    }

    findByLevel(level: string): LogEntry[] {
        return this.entries.filter(e => e.level === level);
    }

    hasMessage(substring: string): boolean {
        return this.entries.some(e => e.message.includes(substring));
    }

    count(): number {
        return this.entries.length;
    }
}
