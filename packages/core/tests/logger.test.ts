// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { createLogger, LogLevel, Logger, setDefaultLogSink, resetDefaultLogSink } from '../src/logger';
import { TestLogCollector } from '../src/test-utils';
import { ValidationError } from '../src/domain-error';
import { declared, rowValue } from '../src/error-context';

describe('Logger', () => {
    let collector: TestLogCollector;

    beforeEach(() => {
        collector = new TestLogCollector();
    });

    afterEach(() => {
        resetDefaultLogSink();
    });

    it('writes JSON logs with service and context', () => {
        const logger = new Logger({
            level: LogLevel.INFO,
            format: 'json',
            service: 'core',
            timestamp: false,
            environment: 'test',
            sink: collector.sink,
        });

        logger.info('hello', { traceId: 'trace-1', userId: 'u-1' });

        expect(collector.count()).toBe(1);

        const entry = collector.entries[0]!;
        expect(entry.level).toBe('INFO');
        expect(entry.service).toBe('core');
        expect(entry.message).toBe('hello');
        expect(entry.raw.traceId).toBe('trace-1');
        expect(entry.raw.userId).toBe('u-1');
    });

    it('does not log messages below configured level', () => {
        const logger = new Logger({ level: LogLevel.WARN, format: 'json', timestamp: false, sink: collector.sink });

        logger.info('should-not-log');
        logger.warn('should-log');

        expect(collector.count()).toBe(1);
        expect(collector.entries[0]!.level).toBe('WARN');
    });

    it('formats an Error that is not Zarel\'s by its class and frames, without its message', () => {
        const logger = new Logger({ level: LogLevel.ERROR, format: 'json', timestamp: false, sink: collector.sink });
        const error = new Error('failure');

        logger.error('operation failed', { error });

        expect(collector.count()).toBe(1);
        const errorPayload = collector.entries[0]!.raw.error as Record<string, unknown>;

        expect(errorPayload.name).toBe('Error');
        expect(errorPayload).not.toHaveProperty('message');
        expect(errorPayload.stack).toEqual(expect.arrayContaining([expect.stringMatching(/^at /)]));
    });

    it('extracts DomainError code and context in error serialization', () => {
        const logger = new Logger({ level: LogLevel.ERROR, format: 'json', timestamp: false, sink: collector.sink });
        const error = new ValidationError(['field is required'], { entity: declared('orders'), id: rowValue('ORD-7') });

        logger.error('validation failed', { error });

        expect(collector.count()).toBe(1);
        const errorPayload = collector.entries[0]!.raw.error as Record<string, unknown>;

        expect(errorPayload.name).toBe('ValidationError');
        expect(errorPayload.code).toBe('VALIDATION_ERROR');
        // A declared name is written; a row value never is.
        expect(errorPayload.domainContext).toEqual({ errors: ['[row value]'], entity: 'orders', id: '[row value]' });
        expect(JSON.stringify(collector.entries[0]!.raw)).not.toContain('ORD-7');
        expect(errorPayload.message).toBe('Validation failed');
        expect(errorPayload.stack).toEqual(expect.any(Array));
    });

    it('creates child logger with scoped service name', () => {
        const parent = new Logger({ level: LogLevel.INFO, format: 'json', service: 'api', timestamp: false, sink: collector.sink });
        const child = parent.child('auth');

        child.info('child-log');

        expect(collector.count()).toBe(1);
        expect(collector.entries[0]!.service).toBe('api:auth');
    });

    it('supports text format and uses trace/span IDs from logger state', () => {
        const logger = new Logger({ level: LogLevel.DEBUG, format: 'text', service: 'core', timestamp: false, sink: collector.sink });

        logger.setTraceId('trace-from-setter');
        logger.setSpanId('span-from-setter');
        logger.debug('text-log');

        expect(collector.count()).toBe(1);
        expect(collector.entries[0]!.level).toBe('DEBUG');
        expect(collector.entries[0]!.message).toBe('text-log');
        expect(collector.entries[0]!.service).toBe('core');
        expect(collector.entries[0]!.traceId).toBe('trace-from-setter');
        expect(collector.entries[0]!.spanId).toBe('span-from-setter');
    });

    it('maps string log level values and falls back for unknown strings', () => {
        const warnLogger = new Logger({ level: 'WARN' as unknown as LogLevel, format: 'json', timestamp: false, sink: collector.sink });

        warnLogger.info('skip');
        warnLogger.warn('keep');

        expect(collector.count()).toBe(1);
        expect(collector.entries[0]!.level).toBe('WARN');

        collector.clear();

        const fallbackLogger = new Logger({
            level: 'NOT_A_LEVEL' as unknown as LogLevel,
            format: 'json',
            timestamp: false,
            sink: collector.sink,
        });

        fallbackLogger.info('info-kept');

        expect(collector.count()).toBe(1);
        expect(collector.entries[0]!.level).toBe('INFO');
    });

    it('covers fatal logging and createLogger factory with default sink override', () => {
        setDefaultLogSink(collector.sink);

        const logger = createLogger('gateway');
        logger.fatal('fatal-event');

        expect(collector.count()).toBe(1);
        expect(collector.entries[0]!.level).toBe('FATAL');
        expect(collector.entries[0]!.message).toBe('fatal-event');
        expect(collector.entries[0]!.service).toBe('gateway');
    });

    it('TestLogCollector query helpers work correctly', () => {
        const logger = new Logger({ level: LogLevel.DEBUG, sink: collector.sink });

        logger.info('user login');
        logger.warn('slow query');
        logger.error('db failure');
        logger.info('user logout');

        expect(collector.count()).toBe(4);
        expect(collector.findByLevel('INFO')).toHaveLength(2);
        expect(collector.findByLevel('WARN')).toHaveLength(1);
        expect(collector.findByMessage('user')).toHaveLength(2);
        expect(collector.hasMessage('slow query')).toBe(true);
        expect(collector.hasMessage('nonexistent')).toBe(false);

        collector.clear();
        expect(collector.count()).toBe(0);
    });
});
