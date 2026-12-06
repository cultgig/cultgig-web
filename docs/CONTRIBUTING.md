# Contributing

## Setting up

Use Node 24, as CI does. The tests do not run on Node 20.

```sh
npm ci
npm ci --prefix server
```

If you change dependencies, use npm 11 (`npx -y npm@11 install <package>`). Older npm versions drop
other platforms' packages from the lockfile, and `npm ci` then fails in CI.

## Making a change

1. Branch from `main`. Do not commit to `main` directly. If your editor commits or pushes on its
   own, check which branch you are on first.
2. Put business rules in `src/domain/` with tests. Keep the demo backend working.
3. Run the checks below.
4. Open a pull request. Merge when CI is green.

Never delete or skip a failing test to get a green run. Fix the code, or change the test and say why
in the pull request.

## Checks

```sh
npm run typecheck && npm run lint && npm test && npm run build
cd server && npm run lint && npm test && npm run build && cd ..
```

Browser tests need `npx playwright install chromium` once.

| Command | What it covers | In CI |
| --- | --- | --- |
| `npm run test:coverage` | Web tests; `src/domain` must stay at 90% or more | Yes |
| `npm run test:coverage --prefix server` | Server tests; coverage must not fall below the set floor | Yes |
| `npm run test:smoke` | Main journeys in a browser, demo mode, no outside services | Yes |
| `npm run test:e2e` | Smoke, plus accessibility, layout, behaviour and screenshot tests | Yes, in `browser-suite.yml` (pull requests that touch `src`, `e2e` or config) |
| `npm run build:report` | Initial JavaScript stays under 250 KB gzip | No |

Run `npm run test:e2e` and `npm run build:report` yourself when you change screens. The screenshot
baselines were made on Linux, and the screenshot tests are skipped on other systems.

If the screenshots fail in CI but pass for you, the fonts differ. Run **Browser suite** from the Actions
tab with `update_snapshots` ticked, download the `screenshot-baselines` artifact, look at every image
that changed, and commit them. The workflow never commits anything itself.

## CI

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. It has two jobs:

- **Secret scan**: gitleaks over the files and the new commits.
- **Test and build**: install, typecheck, lint, tests with coverage, build, dependency audit and
  browser smoke tests. If it fails in the browser, download the `playwright-report` artifact from the
  run.

It uses free GitHub-hosted runners. Private repositories get 2,000 free minutes a month, so keep a
run under about 8 minutes.

## Branch protection

A repository admin sets this up once, in **Settings → Branches → Add branch protection rule** (or
**Settings → Rules → Rulesets**) for `main`:

- Require a pull request before merging.
- Require status checks to pass: **Secret scan** and **Test and build**. A check appears in the
  list only after it has run once.
- Require branches to be up to date before merging.
- Do not allow bypassing the rules, so admins cannot push to `main` directly either.
- Do not allow force pushes or deletions.

**Check your GitHub plan.** On the Free plan, GitHub enforces branch protection on public
repositories only. A private repository needs GitHub Pro or Team. Until then, the rules above are a
team agreement: no direct pushes to `main`, and no merging with a red check.
