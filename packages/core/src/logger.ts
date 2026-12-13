// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { ownValue } from './has-key.js';
import { redactAddresses, redactLogValue } from './address-redaction.js';

export enum LogLevel {
    DEBUG = 7,
    INFO = 6,
    WARN = 4,
    ERROR = 3,
    FATAL = 0,
    NONE = 99,
}

export interface LogContext {
    traceId?: string;
    spanId?: string;
    tenantName?: string;
    userId?: string;
    duration?: number;
    error?: unknown;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface LogEntry {
    readonly level: string;
    readonly message: string;
    readonly service?: string;
    readonly environment?: string;
    readonly traceId?: string;
    readonly spanId?: string;
    readonly timestamp?: string;
    readonly format?: 'json' | 'text';
    readonly context?: LogContext;
    readonly raw: Record<string, unknown>;
}

export type LogSink = (entry: LogEntry) => void;

function parseLogLevel(raw: string | undefined): LogLevel | undefined {
    if (!raw) return undefined;
    const upper = raw.toUpperCase();
    const named: Record<string, LogLevel> = {
        DEBUG: LogLevel.DEBUG,
        INFO: LogLevel.INFO,
        WARN: LogLevel.WARN,
        ERROR: LogLevel.ERROR,
        FATAL: LogLevel.FATAL,
        NONE: LogLevel.NONE,
    };
    if (Object.prototype.hasOwnProperty.call(named, upper)) {
        return ownValue(named, upper);
    }
    const asNumber = Number(raw);
    if (!Number.isNaN(asNumber) && Object.values(LogLevel).includes(asNumber)) {
        return asNumber as LogLevel;
    }
    return undefined;
}

const redactOptional = (value: string | undefined): string | undefined => (value === undefined ? undefined : redactAddresses(value));

function stderrSink(entry: LogEntry): void {
    const r = entry.raw;
    if (entry.format === 'json') {
        process.stderr.write(JSON.stringify(r) + '\n');
    } else {
        const ts = r.timestamp ? `[${r.timestamp as string}] ` : '';
        const svc = r.service ? `[${r.service as string}] ` : '';
        const ctx = entry.context ? ` ${JSON.stringify(entry.context)}` : '';
        process.stderr.write(`${ts}${svc}${entry.level}: ${entry.message}${ctx}\n`);
    }
}

let _defaultSink: LogSink = stderrSink;

export function setDefaultLogSink(sink: LogSink): void {
    _defaultSink = sink;
}

export function resetDefaultLogSink(): void {
    _defaultSink = stderrSink;
}

export function getDefaultLogSink(): LogSink {
    return _defaultSink;
}

export interface LoggerConfig {
    level: LogLevel;
    service?: string;
    environment?: string;
    format?: 'json' | 'text';
    timestamp?: boolean;
    traceId?: string;
    spanId?: string;
    sink?: LogSink;
}

export class Logger {
    private config: LoggerConfig;

    constructor(config: Partial<LoggerConfig> = {}) {
        this.config = {
            level: parseLogLevel(process.env.LOG_LEVEL) ?? LogLevel.INFO,
            format: (process.env.LOG_FORMAT as 'json' | 'text') ?? 'text',
            environment: process.env.LOG_ENVIRONMENT || 'development',
            timestamp: true,
            ...config,
        };

        if (typeof this.config.level === 'string') {
            this.config.level = parseLogLevel(this.config.level) ?? LogLevel.INFO;
        }
    }

    /**
     * The one way to a sink, so it is where no log line carries an address or an uncontrolled
     * message: in the one walk `./address-redaction.js` makes of the entry, every `Error` it holds, at
     * any depth, is reduced by `./loggable-error.js` (`engineering-process` §6) and every string
     * has its addresses digested, before ANY sink — the default or a logger's own `config.sink` — is called.
     */
    private log(level: LogLevel, levelName: string, message: string, context?: LogContext): void {
        if (level > this.config.level) return;
        const entry = this.entry(levelName, message, context);
        const sink = this.config.sink ?? _defaultSink;
        sink({
            ...entry,
            message: redactAddresses(entry.message),
            service: redactOptional(entry.service),
            environment: redactOptional(entry.environment),
            traceId: redactOptional(entry.traceId),
            spanId: redactOptional(entry.spanId),
            context: redactLogValue(entry.context) as LogContext | undefined,
            raw: redactLogValue(entry.raw) as Record<string, unknown>,
        });
    }

    /** The entry as the caller wrote it — never handed to a sink as it is. */
    private entry(levelName: string, message: string, context?: LogContext): LogEntry {
        const raw: Record<string, unknown> = {
            timestamp: this.config.timestamp ? new Date().toISOString() : undefined,
            level: levelName,
            service: this.config.service,
            environment: this.config.environment,
            traceId: context?.traceId || this.config.traceId,
            spanId: context?.spanId || this.config.spanId,
            message,
            ...context,
        };

        return {
            level: levelName,
            message,
            service: this.config.service,
            environment: this.config.environment,
            traceId: context?.traceId || this.config.traceId,
            spanId: context?.spanId || this.config.spanId,
            timestamp: raw.timestamp as string | undefined,
            format: this.config.format,
            context,
            raw,
        };
    }

    debug(message: string, context?: LogContext): void { this.log(LogLevel.DEBUG, 'DEBUG', message, context); }
    info(message: string, context?: LogContext): void { this.log(LogLevel.INFO, 'INFO', message, context); }
    warn(message: string, context?: LogContext): void { this.log(LogLevel.WARN, 'WARN', message, context); }
    error(message: string, context?: LogContext): void { this.log(LogLevel.ERROR, 'ERROR', message, context); }
    fatal(message: string, context?: LogContext): void { this.log(LogLevel.FATAL, 'FATAL', message, context); }

    child(service: string): Logger {
        return new Logger({
            ...this.config,
            service: this.config.service ? `${this.config.service}:${service}` : service,
        });
    }

    setTraceId(traceId: string): void {
        this.config.traceId = traceId;
    }

    setSpanId(spanId: string): void {
        this.config.spanId = spanId;
    }
}

export const createLogger = (service?: string): Logger => {
    return new Logger({ service });
};
