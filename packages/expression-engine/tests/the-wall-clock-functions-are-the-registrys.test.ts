// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { WALL_CLOCK_FUNCTIONS } from '@zarel-ai/expression-core';
import { FUNCTION_REGISTRY } from '../src/function-registry';

/** A publish refuses, with no `timezone`, each function that reads the bare clock's wall clock: every one the registry declares. */
it('names every function of the registry that reads a wall clock', () => {
    const reading = [...FUNCTION_REGISTRY].filter(([, signatures]) => signatures.some((s) => s.requiresWallClockOperand)).map(([name]) => name);
    expect([...WALL_CLOCK_FUNCTIONS].sort()).toEqual(reading.sort());
});
