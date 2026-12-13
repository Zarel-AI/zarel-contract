// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    ToneSchema,
    VerbositySchema,
    FormatTypeSchema,
    EnvelopeSchema,
    TreatmentStyleSchema,
    TreatmentFormatSchema,
    TreatmentOutputSchema,
    RailsSchema,
    MergeableTreatmentSchema,
    ProfileSchema,
    LLMProviderConfigSchema,
    BaselineTreatmentSchema,
    TreatmentSchema,
    TimezoneSchema,
} from '../src/parser/config-schemas';

describe('Runtime treatment schema (ADR-0133 — interaction dissolved)', () => {
    // =========================================================================
    // ENUM SCHEMAS
    // =========================================================================

    describe('ToneSchema', () => {
        it.each(['formal', 'neutral', 'casual', 'technical'])('should accept %s', (val) => {
            expect(ToneSchema.safeParse(val).success).toBe(true);
        });
    });

    describe('VerbositySchema', () => {
        it.each(['low', 'medium', 'high'])('should accept %s', (val) => {
            expect(VerbositySchema.safeParse(val).success).toBe(true);
        });
    });

    describe('FormatTypeSchema', () => {
        it.each(['text', 'markdown', 'json', 'structured'])('should accept %s', (val) => {
            expect(FormatTypeSchema.safeParse(val).success).toBe(true);
        });
    });

    describe('EnvelopeSchema', () => {
        it.each(['none', 'conversation_message', 'email', 'raw'])('should accept %s', (val) => {
            expect(EnvelopeSchema.safeParse(val).success).toBe(true);
        });
    });

    // =========================================================================
    // PRESENTATION SUB-SCHEMAS (compose into the treatment)
    // =========================================================================

    describe('TreatmentStyleSchema', () => {
        it('should accept empty style', () => {
            expect(TreatmentStyleSchema.safeParse({}).success).toBe(true);
        });

        it('should accept full style', () => {
            const result = TreatmentStyleSchema.safeParse({
                tone: 'formal',
                verbosity: 'high',
                greeting: 'include',
                signature: 'include',
                max_length: 500,
                emojis: 'omit',
            });
            expect(result.success).toBe(true);
        });

        it('should reject max_length below 10', () => {
            expect(TreatmentStyleSchema.safeParse({ max_length: 5 }).success).toBe(false);
        });

        it('should reject max_length above 10000', () => {
            expect(TreatmentStyleSchema.safeParse({ max_length: 20000 }).success).toBe(false);
        });
    });

    describe('TreatmentFormatSchema', () => {
        it('should accept a type + envelope', () => {
            expect(TreatmentFormatSchema.safeParse({ type: 'text', envelope: 'conversation_message' }).success).toBe(true);
        });

        it('should reject an unknown type', () => {
            expect(TreatmentFormatSchema.safeParse({ type: 'yaml' }).success).toBe(false);
        });
    });

    describe('TreatmentOutputSchema', () => {
        it('should accept empty constraints', () => {
            expect(TreatmentOutputSchema.safeParse({}).success).toBe(true);
        });

        it('should accept full constraints', () => {
            const result = TreatmentOutputSchema.safeParse({
                forbid_text_body: true,
            });
            expect(result.success).toBe(true);
            expect(TreatmentOutputSchema.safeParse({ forbid_text_body: true, schema_ref: 'order_status_v1' }).success).toBe(false);
        });

        // A contract that declares either is refused at publish, in no compatibility path.
        it.each(['include_fields', 'exclude_fields'])('should refuse the retired %s', (key) => {
            expect(TreatmentOutputSchema.safeParse({ [key]: ['id'] }).success).toBe(false);
            expect(ProfileSchema.safeParse({ name: 'api', output: { [key]: ['id'] } }).success).toBe(false);
        });
    });

    describe('RailsSchema', () => {
        it('should accept empty policies', () => {
            expect(RailsSchema.safeParse({}).success).toBe(true);
        });

        it('should accept full policies', () => {
            const result = RailsSchema.safeParse({
                coercion: { enforce_machine_format: true, enforce_email_envelope: true },
                safety: { require_structured_for_machine_audience: true },
            });
            expect(result.success).toBe(true);
        });
    });

    // =========================================================================
    // BASELINE TREATMENT (treatment)
    // =========================================================================

    describe('MergeableTreatmentSchema', () => {
        it('accepts behavior-only (no presentation)', () => {
            expect(MergeableTreatmentSchema.safeParse({
                persona: 'Helpful assistant',
                instructions: ['Be concise'],
            }).success).toBe(true);
        });

        it('accepts behavior + presentation (style/format/constraints/locale)', () => {
            expect(MergeableTreatmentSchema.safeParse({
                persona: 'Helpful assistant',
                style: { tone: 'casual', verbosity: 'medium' },
                format: { type: 'markdown' },
                output: { forbid_text_body: false },
                locale: 'es-AR',
            }).success).toBe(true);
        });

        // Coherence is refined on the WIRE shape. `MergeableTreatmentSchema` is the
        // raw field set that `TreatmentSchema` and `ProfileSchema` are composed FROM
        // — a `.superRefine()` yields a ZodEffects, which cannot be `.extend()`ed, so
        // exactly one of the two can be extensible and it has to be this one.
        it('rejects json format with greeting: include (coherence)', () => {
            expect(BaselineTreatmentSchema.safeParse({
                format: { type: 'json' },
                style: { greeting: 'include' },
            }).success).toBe(false);
        });

        it('rejects forbid_text_body=true with markdown format (coherence)', () => {
            expect(BaselineTreatmentSchema.safeParse({
                format: { type: 'markdown' },
                output: { forbid_text_body: true },
            }).success).toBe(false);
        });
    });

    // =========================================================================
    // PROFILE (a named partial override of the baseline)
    // =========================================================================

    describe('ProfileSchema', () => {
        it('accepts a minimal named profile', () => {
            const result = ProfileSchema.safeParse({ name: 'api_machine', format: { type: 'json' } });
            expect(result.success).toBe(true);
        });

        it('accepts a full profile (treatment override + name)', () => {
            const result = ProfileSchema.safeParse({
                name: 'email_notification',
                style: { tone: 'formal', signature: 'include' },
                format: { type: 'markdown', envelope: 'email' },
                output: { forbid_text_body: false },
                instructions: ['Structure the response as a professional email'],
            });
            expect(result.success).toBe(true);
        });

        it('rejects a profile with no name', () => {
            expect(ProfileSchema.safeParse({ format: { type: 'json' } }).success).toBe(false);
        });

        it('rejects a non-slug name', () => {
            expect(ProfileSchema.safeParse({ name: 'Bad-NAME', format: { type: 'json' } }).success).toBe(false);
        });

        it('enforces the same coherence rules as the baseline (forbid_text_body ⊥ text)', () => {
            expect(ProfileSchema.safeParse({
                name: 'bad_text',
                format: { type: 'text' },
                output: { forbid_text_body: true },
            }).success).toBe(false);
        });
    });

    // =========================================================================
    // ENGINE (llm — strict, treatment lifted out)
    // =========================================================================

    describe('LLMProviderConfigSchema', () => {
        it('accepts a services[]-only engine', () => {
            expect(LLMProviderConfigSchema.safeParse({
                services: [{ name: 'primary', provider: 'gemini', model: 'gemini-3.5-flash-lite', priority: 10 }],
            }).success).toBe(true);
        });

        it('rejects a nested assistant (treatment no longer lives under the engine)', () => {
            expect(LLMProviderConfigSchema.safeParse({
                services: [{ name: 'primary', provider: 'gemini', model: 'gemini-3.5-flash-lite', priority: 10 }],
                assistant: { persona: 'x' },
            }).success).toBe(false);
        });
    });

    // =========================================================================
    // THE DISSOLVED BLOCK (ADR-0138) — each member is now a ROOT of the contract.
    // There is no `RuntimeConfigSchema`; these assertions therefore run against
    // the root schemas themselves, which is what the authored document now uses.
    // =========================================================================

    describe('the roots the `runtime:` block dissolved into (ADR-0138)', () => {
        it('accepts a baseline-treatment-only config', () => {
            expect(TreatmentSchema.safeParse(
                { persona: 'Professional assistant', instructions: ['Be accurate'] },
            ).success).toBe(true);
        });

        it('accepts profiles and rejects duplicate profile names', () => {
            expect(TreatmentSchema.safeParse({
                profiles: [{ name: 'a', format: { type: 'json' } }],
            }).success).toBe(true);
            expect(TreatmentSchema.safeParse({
                profiles: [
                    { name: 'dup', format: { type: 'json' } },
                    { name: 'dup', format: { type: 'text' } },
                ],
            }).success).toBe(false);
        });

        // NG-003 QI-005: the timezone singleton is a validated IANA identifier.
        it('accepts valid IANA timezones (named + UTC)', () => {
            expect(TimezoneSchema.safeParse('America/New_York').success).toBe(true);
            expect(TimezoneSchema.safeParse('UTC').success).toBe(true);
            expect(TimezoneSchema.safeParse('Europe/Madrid').success).toBe(true);
        });

        it('rejects an invalid timezone identifier (publish error)', () => {
            expect(TimezoneSchema.safeParse('Not/AZone').success).toBe(false);
            expect(TimezoneSchema.safeParse('').success).toBe(false);
        });

        // ADR-0138 D3: the rails live UNDER the treatment, as its non-overridable
        // half — one node, so the type, the key, the DDL column and the path all
        // agree there is exactly one of them.
        it('accepts the rails node under the treatment', () => {
            expect(TreatmentSchema.safeParse({
                rails: { coercion: { enforce_machine_format: true }, safety: { require_structured_for_machine_audience: true } },
            }).success).toBe(true);
        });

        // ADR-0139 D2: a rail is not overridable, so a profile cannot declare one — not
        // under `rails`, and not as a bare key beside the overridable ones.
        it('rejects a profile that declares the machine-audience structure rail', () => {
            expect(ProfileSchema.safeParse({ name: 'api', rails: { safety: { require_structured_for_machine_audience: false } } }).success).toBe(false);
            expect(ProfileSchema.safeParse({ name: 'api', safety: { require_structured_for_machine_audience: false } }).success).toBe(false);
            expect(ProfileSchema.safeParse({ name: 'api', require_structured_for_machine_audience: false }).success).toBe(false);
            expect(ProfileSchema.safeParse({ name: 'api', output: { require_structured_for_machine_audience: false } }).success).toBe(false);
            expect(TreatmentSchema.safeParse({
                profiles: [{ name: 'api', rails: { safety: { require_structured_for_machine_audience: false } } }],
            }).success).toBe(false);
            // Control: the same profile without the rail parses.
            expect(ProfileSchema.safeParse({ name: 'api' }).success).toBe(true);
        });

        it('accepts the full agent surface across its roots', () => {
            expect(LLMProviderConfigSchema.safeParse(
                { services: [{ name: 'primary', provider: 'gemini', model: 'gemini-3.5-flash-lite', priority: 10 }] },
            ).success).toBe(true);
            expect(TreatmentSchema.safeParse({
                persona: 'Professional assistant',
                style: { tone: 'formal' },
                format: { type: 'markdown' },
                profiles: [{ name: 'api_machine', format: { type: 'json' }, output: { forbid_text_body: true } }],
                rails: { coercion: { enforce_machine_format: true } },
            }).success).toBe(true);
            expect(TimezoneSchema.safeParse('America/New_York').success).toBe(true);
        });
    });
});
