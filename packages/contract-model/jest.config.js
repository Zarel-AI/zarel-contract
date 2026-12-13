// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
module.exports = {
    // A public repository's package takes no preset from outside its root (`lint-a-public-repository-is-self-contained`):
    // ts-jest compiles the tests under `tsconfig.test.json`, the same program that type-checks them.
    transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
    },
    // The preset points ts-jest at `tsconfig.test.json`; its header carries why.
    testEnvironment: 'node',
    roots: ['<rootDir>/src', '<rootDir>/tests'],
    testMatch: ['**/*.test.ts'],
    setupFiles: ['../core/jest-setup-silent-logs.js'],
    moduleFileExtensions: ['ts', 'js', 'json'],
    moduleNameMapper: {
        // The package names itself in its tests, and a clean checkout links no workspace to itself: read its own source.
        '^@zarel-ai/contract-model/(.*?)(?:\\.js)?$': '<rootDir>/src/$1',
        '^(\\.{1,2}/.*)\\.js$': '$1',
    },
    collectCoverageFrom: [
        'src/**/*.ts',
        '!src/**/*.d.ts',
    ],
    passWithNoTests: true,
};
