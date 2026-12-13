// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { PAYMENT_CHECKOUT_LIFETIME_MINUTES, PaymentsConfigSchema } from '../src/parser/index.js';

const service = (extra: Record<string, unknown> = {}): unknown => ({ services: [{ name: 'cobros', provider: 'acme', modes: ['one_time'], currency: 'USD', ...extra }] });

describe('a payment service declares how long its checkout page stays payable', () => {
    it('defaults to an hour, and keeps what it is given inside the bounds', () => {
        expect(PaymentsConfigSchema.parse(service()).services[0]?.checkout_lifetime_minutes).toBe(PAYMENT_CHECKOUT_LIFETIME_MINUTES.default);
        for (const minutes of [PAYMENT_CHECKOUT_LIFETIME_MINUTES.min, 45, PAYMENT_CHECKOUT_LIFETIME_MINUTES.max]) {
            expect(PaymentsConfigSchema.parse(service({ checkout_lifetime_minutes: minutes })).services[0]?.checkout_lifetime_minutes).toBe(minutes);
        }
    });

    it('refuses a lifetime under the narrowest window a provider takes, over a day, or not whole minutes', () => {
        for (const minutes of [0, PAYMENT_CHECKOUT_LIFETIME_MINUTES.min - 1, PAYMENT_CHECKOUT_LIFETIME_MINUTES.max + 1, 45.5, '60']) {
            expect(PaymentsConfigSchema.safeParse(service({ checkout_lifetime_minutes: minutes })).success).toBe(false);
        }
    });
});
