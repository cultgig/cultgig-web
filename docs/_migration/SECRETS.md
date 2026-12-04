# Historical secret scan and rotation checklist

The full reachable Git history was scanned with `npm run scan:secrets` (137 commits reachable from
local refs). The scanner reports credential names and locations only; secret values are never
printed.

## Findings

| Credential identifier | Historical location | Commit | Action |
|---|---|---|---|
| `CLERK_SECRET_KEY` | `docs/MANUAL_QA.md` | `0880c25a8820` | Revoke/rotate in Clerk and replace the API deployment secret. |
| `VITE_CLOUDINARY_API_KEY` | `.env.example` | `7f0b3b607aff` | Rotate the Cloudinary API key because it appeared in a committed frontend example. |
| `VITE_CLOUDINARY_API_SECRET` | `.env.example` | `7f0b3b607aff` | **Rotate the Cloudinary API secret now**; it appeared as a `VITE_` value, which is shipped to every browser. |

These values are intentionally omitted. A rotated secret remains present in old Git objects; rotation
is mandatory even if the corresponding file has since been changed. The automated scanner uses
high-confidence patterns and is not a substitute for provider-side credential inventory.

## Manual to-do

- [ ] **Rotate the Cloudinary API secret now** in Cloudinary, then update the server deployment
  variable `CLOUDINARY_API_SECRET`. Never add it to a `VITE_` variable.
- [ ] Rotate the Cloudinary API key that was committed in the frontend example and update
  `CLOUDINARY_API_KEY` in the server deployment.
- [ ] Revoke and replace the historical Clerk secret key; update `CLERK_SECRET_KEY` in the API
  deployment and verify the Clerk webhook secret remains valid.
- [ ] Review provider dashboards and rotate any other real credential that ever appeared in a
  committed file, including credentials not recognized by the scanner.
