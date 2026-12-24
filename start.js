#!/usr/bin/env node
/**
 * start.js — boot everything with one command (`npm start`).
 * ---------------------------------------------------------------------------
 * Starts the main PLE app (server.js) AND the separate image-hosting layer
 * (img-server/index.js). Each keeps its own self-contained entrypoint, but
 * both run under a single `npm start` so nothing has to be launched separately
 * during development or local runs.
 *
 * server.js listens on its own PORT at the tail of its module. img-server now
 * calls its own start() unconditionally at load (required by Hostinger's Node
 * runtime, which does not support the `require.main === module` guard), so we
 * just require it here and it self-starts — no extra start() call needed.
 */

"use strict";

require("./server.js");
require("./img-server/index.js");
