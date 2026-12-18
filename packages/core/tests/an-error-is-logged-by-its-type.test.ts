// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a log record carries of an error is decided by its TYPE, at the logger, the one
 * enforcement point (`engineering-process` §6).
 *
 * Knex prefixes a driver error's message with the statement it ran AND its bound values, so a fault
 * handed to the logger whole wrote row values into an ERROR line. Now an error of Zarel's own classes
 * (a `DomainError`) keeps its message; any other is written as its class, code and stack frames; and
 * the message of a `cause` is never written, at any depth, wherever in the record the error rides.
 */
import { DomainError, InfrastructureError, NotFoundError, ValidationError, type DomainErrorContext } from '../src/domain-error';
import { composeErrorText, declared, rowValue } from '../src/error-context';
import { errorTextOf, failureNameOf, failureTextOf, loggableErrorOf, MAX_LOGGED_CAUSES, stackFramesOf } from '../src/loggable-error';
import { Logger, LogLevel, type LogEntry } from '../src/logger';

/** `DomainError`'s mark as core's other build declares it: its own `Symbol.for`, the same key. */
const OTHER_BUILDS_MARK: unique symbol = Symbol.for('@zarel-ai/core/domain-error');

// Not address-shaped: the logger digests an address on its own, which would hide a leaked value.
const ROW_VALUE = 'Acme Private Ledger 42';

/** A driver error as knex hands it on: the statement, with its bound values, glued in front. */
const driverError = (): Error => Object.assign(
    new Error(`update "runtime"."records" set "data" = '{"holder":"${ROW_VALUE}"}' - duplicate key value violates unique constraint`),
    { code: '23505', detail: `Key (holder)=(${ROW_VALUE}) already exists.`, routine: '_bt_check_unique' },
);

function capture(format: 'json' | 'text'): { logger: Logger; entries: LogEntry[] } {
    const entries: LogEntry[] = [];
    return { logger: new Logger({ level: LogLevel.DEBUG, format, timestamp: false, sink: (e) => entries.push(e) }), entries };
}

const written = (entry: LogEntry): string => `${entry.message} ${JSON.stringify(entry.raw)} ${JSON.stringify(entry.context)}`;

describe('an error is logged by its type', () => {
    it.each(['json', 'text'] as const)('a knex fault carrying a bound value reaches no %s log record', (format) => {
        const { logger, entries } = capture(format);
        const fault = driverError();
        logger.error('Database operation failed in records.update', { error: fault, code: 'INFRASTRUCTURE_ERROR' });
        expect(entries).toHaveLength(1);
        expect(written(entries[0]!)).not.toContain(ROW_VALUE);
        expect(entries[0]!.raw.error).toMatchObject({ name: 'Error', code: '23505' });
    });

    it('CONTROL — the same value in our own class\'s message is written: the type decides, not the text', () => {
        const { logger, entries } = capture('json');
        logger.error('refused', { error: new DomainError('CONFLICT', ROW_VALUE) });
        expect(written(entries[0]!)).toContain(ROW_VALUE);
    });

    it.each(['json', 'text'] as const)('a validation refusal\'s reasons reach no %s log record, and its reader reads them', (format) => {
        const { logger, entries } = capture(format);
        logger.error('refused', { error: new ValidationError([ROW_VALUE, 'a second reason'], { entity: declared('ledgers') }) });
        expect(written(entries[0]!)).not.toContain(ROW_VALUE);
        expect(entries[0]!.raw.error).toMatchObject({ message: 'Validation failed', domainContext: { errors: ['[row value]', '[row value]'], entity: 'ledgers' } });
        expect(errorTextOf(new ValidationError([ROW_VALUE, 'a second reason'], { entity: declared('ledgers') })))
            .toBe(`Validation failed (errors ${ROW_VALUE}, a second reason; entity ledgers)`);
    });

    it.each(['json', 'text'] as const)('a row value in our own error\'s context reaches no %s log record, and its declared names do', (format) => {
        const { logger, entries } = capture(format);
        logger.error('lookup failed', { error: new NotFoundError('ledgers', ROW_VALUE) });
        expect(written(entries[0]!)).not.toContain(ROW_VALUE);
        expect(entries[0]!.raw.error).toMatchObject({ message: 'not found', domainContext: { entity: 'ledgers', id: '[row value]' } });
        // The REST edge that answers the caller composes the text from the message and the context.
        expect(errorTextOf(new NotFoundError('ledgers', ROW_VALUE))).toBe(`not found (entity ledgers; id ${ROW_VALUE})`);
    });

    it('a context value no constructor typed is withheld: the logger decides by type, and an untyped value is no declared name', () => {
        const { logger, entries } = capture('json');
        const untyped = { holder: ROW_VALUE, entity: declared('ledgers') } as unknown as DomainErrorContext;
        logger.error('failed', { error: new DomainError('CONFLICT', 'refused', untyped) });
        expect(written(entries[0]!)).not.toContain(ROW_VALUE);
        expect(entries[0]!.raw.error).toMatchObject({ domainContext: { holder: '[row value]', entity: 'ledgers' } });
    });

    it('a Zarel error wrapping a driver error writes the wrapper\'s message and only the cause\'s class and code', () => {
        const { logger, entries } = capture('json');
        logger.error('failed', { error: new InfrastructureError('the database operation failed', { operation: declared('records.update'), failure: declared('Error 23505') }, driverError()) });
        const record = written(entries[0]!);
        expect(record).not.toContain(ROW_VALUE);
        expect(entries[0]!.raw.error).toMatchObject({
            name: 'InfrastructureError', message: 'the database operation failed', domainContext: { operation: 'records.update', failure: 'Error 23505' }, causes: [{ name: 'Error', code: '23505' }],
        });
    });

    it('an error anywhere in the record — in metadata, in a list — is reduced as the top-level one is', () => {
        const { logger, entries } = capture('json');
        logger.warn('retrying', { metadata: { attempts: [{ failure: driverError() }], last: driverError() } });
        expect(written(entries[0]!)).not.toContain(ROW_VALUE);
        expect((entries[0]!.raw.metadata as { last: unknown }).last).toMatchObject({ name: 'Error', code: '23505' });
    });

    it('an error in a class instance or a cycle is reduced too: the one walk every entry takes reduces it', () => {
        class Job { constructor(readonly failure: Error) {} }
        const { logger, entries } = capture('json');
        const cyclic: Record<string, unknown> = { err: driverError() };
        cyclic.self = cyclic;
        logger.error('failed', { metadata: { cyclic, job: new Job(driverError()) } });
        expect(written(entries[0]!)).not.toContain(ROW_VALUE);
    });

    it('keeps a browser\'s frames, as Firefox and Safari write them', () => {
        const err = new Error(ROW_VALUE);
        err.stack = `Error: ${ROW_VALUE}\nhandler@https://acme.zarel.local/assets/app.js:1:200\n@https://acme.zarel.local/assets/app.js:2:3`;
        expect(loggableErrorOf(err).stack).toEqual(['handler@https://acme.zarel.local/assets/app.js:1:200', '@https://acme.zarel.local/assets/app.js:2:3']);
    });

    it('never writes a cause\'s message, at any depth', () => {
        const inner = driverError();
        const outer = Object.assign(new Error('outer'), { cause: Object.assign(new Error(ROW_VALUE), { cause: inner }) });
        expect(JSON.stringify(loggableErrorOf(outer))).not.toContain(ROW_VALUE);
    });

    it('writes the frames of each cause, where it was thrown, and never its message', () => {
        // A `TypeError` the operation that met it wrapped: the wrapper's frames say where it was wrapped, the cause's where it threw.
        const thrown = new TypeError(ROW_VALUE, { cause: Object.assign(new Error(ROW_VALUE), { code: 'ECONNREFUSED' }) });
        const wrapper = new InfrastructureError('the operation failed', { operation: declared('contract publish failed') }, thrown);
        const record = loggableErrorOf(wrapper);
        expect(record.causes).toEqual([
            { name: 'TypeError', stack: stackFramesOf(thrown) },
            { name: 'Error', code: 'ECONNREFUSED', stack: expect.any(Array) },
        ]);
        expect(record.causes?.[0]?.stack.length).toBeGreaterThan(0);
        expect(JSON.stringify(record)).not.toContain(ROW_VALUE);
    });

    it('ends a cause chain that loops, and at its depth', () => {
        const a = new Error('a');
        const b = Object.assign(new Error('b'), { cause: a });
        Object.assign(a, { cause: b });
        expect(loggableErrorOf(a).causes?.map((c) => c.name)).toEqual(['Error']);
        let deep: Error = new Error('0');
        for (let i = 1; i < 10; i += 1) deep = new Error(String(i), { cause: deep });
        expect(loggableErrorOf(deep).causes).toHaveLength(MAX_LOGGED_CAUSES);
    });

    it('names a failure by its class and code alone', () => {
        expect(failureNameOf(driverError())).toBe('Error 23505');
        expect(failureNameOf(new TypeError(ROW_VALUE))).toBe('TypeError');
        expect(failureNameOf('text')).toBe('string');
    });

    it('a class of ours that is not a DomainError is written by its class alone, as any other', () => {
        class Plain extends Error {}
        expect(loggableErrorOf(new Plain(ROW_VALUE))).not.toHaveProperty('message');
    });

    it('reads the mark, not the class: a DomainError of another copy of core keeps its message, and an error with no constructor is reduced', () => {
        // What core's other build makes: a class carrying the same `Symbol.for` mark, not this `DomainError`.
        class OtherBuildDomainError extends Error { static readonly [OTHER_BUILDS_MARK] = true; readonly context = {}; }
        expect(loggableErrorOf(new OtherBuildDomainError(ROW_VALUE)).message).toBe(ROW_VALUE);
        const orphan = Object.assign(new Error(ROW_VALUE), { constructor: null });
        expect(loggableErrorOf(orphan)).not.toHaveProperty('message');
    });

    it('writes a failure as text by its type: ours by its message, any other by its class and code', () => {
        expect(failureTextOf(new ValidationError([ROW_VALUE]))).toBe('Validation failed');
        // A DomainError by its message and its declared parts: a row value in the context, alone or in a list, is left out.
        expect(failureTextOf(new InfrastructureError('it broke', { operation: declared('x.y'), tenant: rowValue(ROW_VALUE), kinds: [declared('a'), rowValue(ROW_VALUE)] }))).toBe('it broke (operation x.y; kinds a)');
        expect(failureTextOf(driverError())).toBe('Error 23505');
        expect(failureTextOf(ROW_VALUE)).toBe('string');
    });

    it('leaves the caller\'s context unchanged', () => {
        const { logger } = capture('json');
        const fault = driverError();
        const context = { error: fault, metadata: { fault } };
        logger.error('failed', context);
        expect(context.error).toBe(fault);
        expect(context.metadata.fault).toBe(fault);
    });
});

describe('the text composed for a reader', () => {
    it('leaves out a list that holds nothing, as it does an absent part', () => {
        expect(composeErrorText('refused', { candidates: [], entity: declared('tickets') })).toBe('refused (entity tickets)');
    });
});
