# Tests

The test suite is grouped by scope and execution type.

## Directories

- `unit/` - isolated tests for converters, bridges, security, database helpers and system behavior.
- `integration/` - tests for APIs, services, scenarios, devices and database integration.
- `setup.js` - shared database, Express app and global helpers for integration tests.
- `hardware/` - firmware samples and other artifacts used with real hardware.
- `scripts/` - demos and maintenance scripts that are not Jest test cases.
- `MANUAL.md` - manual hardware, mobile and end-to-end checks.

## Commands

```sh
npm test
npm run test:unit
npm run test:integration
npm run test:manual
npm run test:hardware
npm run test:database-schema
```

Jest discovers only `*.test.js` files under `unit/` and `integration/`.
