// Full business logic test entrypoint (run via `pnpm test`).
// Individual suites in scripts/tests/ can also be run directly with `node --test`.
import "./tests/core-quotes.test.mjs";
import "./tests/payments.test.mjs";
import "./tests/cancellations-refunds.test.mjs";
import "./tests/operations-hardening.test.mjs";
