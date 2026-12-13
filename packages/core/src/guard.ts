// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Guard utilities for domain invariant enforcement
 *
 * Used in entity constructors and value object factories to validate invariants.
 */

export class Guard {
    static againstNullOrUndefined(value: unknown, name: string): string | null {
        if (value === null || value === undefined) {
            return `${name} is required`;
        }
        return null;
    }

    static againstEmpty(value: string, name: string): string | null {
        if (!value || value.trim().length === 0) {
            return `${name} cannot be empty`;
        }
        return null;
    }

    static inRange(value: number, min: number, max: number, name: string): string | null {
        if (value < min || value > max) {
            return `${name} must be between ${min} and ${max}`;
        }
        return null;
    }

    static minLength(value: string, min: number, name: string): string | null {
        if (value.length < min) {
            return `${name} must be at least ${min} characters`;
        }
        return null;
    }

    static maxLength(value: string, max: number, name: string): string | null {
        if (value.length > max) {
            return `${name} must be at most ${max} characters`;
        }
        return null;
    }

    static matches(value: string, regex: RegExp, name: string, message?: string): string | null {
        if (!regex.test(value)) {
            return message ?? `${name} has invalid format`;
        }
        return null;
    }

    static oneOf<T>(value: T, allowed: readonly T[], name: string): string | null {
        if (!allowed.includes(value)) {
            return `${name} must be one of: ${allowed.join(', ')}`;
        }
        return null;
    }

    static combine(...results: (string | null)[]): string[] {
        return results.filter((r): r is string => r !== null);
    }
}
