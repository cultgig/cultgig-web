# Scheduled jobs setup

Payment reconciliation, payment windows, event starts, auto-completion, payout holds and releases, reminders and
emails all depend on one endpoint being called regularly:

```
POST https://<api-host>/internal/jobs/run
x-cron-secret: <CRON_SECRET>
```

The endpoint is safe to call more often than needed. A database lease stops two runs overlapping,
and every step can be repeated without doing anything twice.

## Before you start

1. Generate a secret: `openssl rand -hex 32`.
2. Set it as `CRON_SECRET` in the API's environment on Render. Don't commit it.
3. Create the database indexes (`npm run sync:indexes` in `server/`).
4. Check it works:

   ```bash
   curl --fail -X POST -H "x-cron-secret: $CRON_SECRET" https://<api-host>/internal/jobs/run
   ```

   The answer lists a count per step, for example
   `{"ok":true,"data":{"offersExpired":0,"unpaidBookingsCancelled":1,…}}`. A step that failed shows
   `"failed"` and its error is in the API logs. `{"skipped":true}` means another run was already
   in progress. The response is still HTTP 200 when a step fails.

## 1. Primary: cron-job.org, every 5 minutes

Create a cron job with:

| Setting | Value |
|---|---|
| URL | `https://<api-host>/internal/jobs/run` |
| Schedule | Every 5 minutes |
| Request method | `POST` |
| Custom header | `x-cron-secret: <CRON_SECRET>` |
| Notifications | Turn on failure and auto-disable emails |

Limits from the [cron-job.org FAQ](https://cron-job.org/en/faq/), checked 4 December 2026. Check
them again before relying on them:

- The service is free, allows runs as often as every minute, and supports custom headers.
- A request **times out after 30 seconds**. A Render cold start can take longer, so keep the
  service warm (section 3). A timed-out call doesn't stop the run on the server.
- It reads at most 64 KB of response, far more than the summary needs.
- A job is **disabled automatically after more than 25 failures in a row**. If that happens, fix the
  cause and enable it again.
- Punctuality isn't guaranteed.

## 2. Backup: GitHub Actions, every 10 minutes

[`.github/workflows/cron.yml`](../.github/workflows/cron.yml) calls the same endpoint with
`curl --fail --retry 3`, and fails the run if any step reports `"failed"`.

In the repository's **Settings → Secrets and variables → Actions**:

- Variable `API_BASE_URL`: `https://<api-host>` (no trailing slash). The job is skipped until this is set.
- Secret `CRON_SECRET`: the same value as on Render.

To test it, open **Actions → Scheduled jobs (backup) → Run workflow** (`workflow_dispatch`).

What to expect ([GitHub's schedule documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)):

- The shortest interval is 5 minutes.
- Runs can start late under load, and some queued runs may be dropped.
- It runs **only from the default branch**. Merging the file is what switches the schedule on.
- In a public repository, schedules are disabled after 60 days without repository activity.
- **Private repository:** Actions minutes are limited, and each run counts as at least one minute.
  Every 10 minutes is about 4,400 minutes a month, more than the free allowance of 2,000. Check
  [GitHub's billing page](https://docs.github.com/en/billing/concepts/product-billing/github-actions),
  and if the repository is private, change the schedule to every 30 minutes or less often
  (`"3,33 * * * *"`).

## 3. Keep-warm: GET /health every 10 minutes

Add a second cron-job.org job: `GET https://<api-host>/health` every 10 minutes, with no headers.

Render's [free web services](https://render.com/docs/free) spin down after 15 minutes without
inbound traffic and take about a minute to wake. A free workspace gets **750 instance hours a
month**, and a 31-day month is 744 hours, so keeping **one** service awake uses nearly all of them.
Do not add a second free service to this workspace: the hours would run out and Render suspends
every free service until the next month.

The 5-minute job call also counts as traffic. The separate health ping keeps the service awake if
that job is ever disabled.

## The opportunistic sweep

As a last safety net the API also starts the jobs after an ordinary request, at most once a minute
per instance, without making the request wait. It only helps while people are using the site, so it
doesn't replace the schedules above.

## Rate limits

The job endpoint accepts 10 calls a minute per client address. The API doesn't currently set
Express's `trust proxy`, so behind Render's proxy different callers can share one address, and
with it this limit and the global one. If scheduled calls start getting HTTP 429, configure
`trust proxy` first.

## Changing the secret

Update Render, cron-job.org and the GitHub secret together. Calls with the old value get HTTP 401.
