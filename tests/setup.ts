import { startMockAcs } from "./mocks/genieacs";
import { loadDevices } from "./helpers";

// Config is read from process.env at import time, so the mock ACS must be
// listening before any application module is imported by a test file.
const mock = await startMockAcs(loadDevices());
process.env.GENIEACS_URL = mock.url;
process.env.GENIEACS_TIMEOUT_MS = "5000";
process.env.NODE_ENV = "test";

(globalThis as unknown as { __mockAcs: typeof mock }).__mockAcs = mock;
