# Playwright E2E Tests

The tests run the built Worker in local workerd (`vite preview`), with a local D1, R2 and Durable Objects.

## Run

```bash
pnpm test:e2e:install     # once: Chromium
pnpm test:e2e             # build the Worker, then run everything on port 3100
```

`pnpm test:e2e:build` once and `pnpm exec playwright test <file>` afterwards skips the build. Rebuild after changing app code, and not while
a test run is using the build.

Several runs can use one build at the same time. Give each its own port:

```bash
PORT=3101 pnpm exec playwright test --shard=1/2
PORT=3102 pnpm exec playwright test --shard=2/2
```

- UI mode: `pnpm test:e2e:ui`
- Headed mode: `pnpm test:e2e:headed`

`pnpm test:types` can be run before or after a build. It regenerates the route types first, and removes those left by `next typegen`.

## What the tests can touch

No test needs anything outside this computer:

- Every setting is a fake value in `setup/worker-env.ts`. They win over the shell and `.env`.
- State lives in `.cloudflare/e2e/<port>` and is emptied at each start. The development database is not touched.
- The browser resolves no host but `localhost`. The Worker itself is not blocked, so never seed an image or link on a real service that the Worker
  would fetch.
- Local workerd keeps mail instead of sending it. `mails.spec.ts` reads it from the Local Explorer API (`helpers/received-mail.ts`).
- Images are uploaded to a local R2 bucket through its S3 address (`R2_LOCAL_ENDPOINT`). Never set that variable in a deployment.

## Errors in the Worker log

A run fails when the Worker logs an error that no test expected, even if every page looked right (`setup/worker-log.ts`). Add to its
allow-list only what the local runtime itself cannot do.

## Workers with other settings

Some tests need settings the shared Worker must not have, such as a daily cleanup that is allowed to delete images. They start their own Worker
on another port with `helpers/own-worker.ts`.

## Not covered here

Local workerd has no Workers Cache, and its image resizing is a simulation. Check caching at the edge, real image resizing and its monthly
quota on a deployment.
