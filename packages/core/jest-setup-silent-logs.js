// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// Shared Jest setup: silences all Logger output during tests.
// Uses require() to load the compiled dist/ so we modify the same
// module singleton that runtime code resolves to via package.json "main".
const { setDefaultLogSink } = require('./dist/logger');

setDefaultLogSink(() => {});
