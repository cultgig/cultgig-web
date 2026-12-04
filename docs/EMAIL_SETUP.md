# Transactional email setup

1. Add and verify Cultgig's sending domain in the Resend dashboard.
2. Copy the SPF and DKIM DNS records shown by Resend into the domain's DNS provider. Use the exact record names and values from Resend; they are specific to the account and should not be copied from an example.
3. Wait for Resend to verify the records before sending production email.
4. Configure the API server's `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_URL`. `EMAIL_FROM` must use the verified sending domain. Optionally set `GRIEVANCE_EMAIL` for the email footer.
5. Configure the scheduled job to call `POST /internal/jobs/run` with the `x-cron-secret` header so queued notification emails are delivered. See [CRON_SETUP.md](CRON_SETUP.md).

The sender queues critical email notifications independently of the in-app notification transaction. Resend sends are capped at 90 reserved messages per IST day; messages over the cap remain available in-app. Email delivery retries a provider failure once and never fails the user action that created the notification.
