# Playwright E2E Tests

> [!CAUTION]
> The global setup empties the local D1 database in `.cloudflare/state`, auth
> included. It opens only that file (`scripts/lib/local-d1.ts`), never a remote
> database. Never point `REDIS_URL` at a shared, staging, or production service.

## Prerequisites

- Export the environment yourself; the Playwright process does not read
  `.env`. Use the variables from `.github/workflows/performance.yml`.
- Export every variable in that list. The Next.js server that Playwright
  starts falls back to `.env` for anything missing, which would hand real
  Resend or R2 credentials to the test run.
- Install browser binaries once:

```bash
pnpm test:e2e:install
```

## Run

```bash
pnpm test:e2e
```

For the production-build path used by CI (including the Next.js `instant()`
testing API):

```bash
pnpm test:e2e:prod
```

The production command seeds before `next build`, so Cache Components and
`generateStaticParams()` see the deterministic fixture. It intentionally uses
the in-process cache handler; leave `REDIS_URL` unset for this disposable run.

## Optional

- UI mode: `pnpm test:e2e:ui`
- Headed mode: `pnpm test:e2e:headed`
- Use an existing server:
  - Set `PLAYWRIGHT_BASE_URL`, e.g. `PLAYWRIGHT_BASE_URL=http://localhost:3000`
  - Then run `pnpm test:e2e`

For non-destructive checks against an already-running production build:

```bash
pnpm perf:instant
PERF_OUTPUT=performance.json pnpm perf:measure
pnpm perf:budget performance.json baseline.json
```
