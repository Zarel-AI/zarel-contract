// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Expression engine errors.
 */

import { declared, ValidationError } from '@zarel-ai/core';

export class CyclicDependencyError extends ValidationError {
    constructor(message: string) {
        super([message], { entity: declared('expression') });
        this.name = 'CyclicDependencyError';
    }
}
