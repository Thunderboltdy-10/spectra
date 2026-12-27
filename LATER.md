# Later

Decided, not yet done. Each says what sets it off.

## Convex plan and telemetry

- **Convex Pro** ($25 a developer a month) when the canary or the bill says the
  Starter allowances are close. It brings log streams, which feed the
  telemetry worker (`workers/telemetry`), daily backups and the Management API.
- Until then the canary (an email only when something is unexpected) and
  `npm run ops:health` are the telemetry.

## Gmail and Google

- Gmail reading and Drive browsing stay off (`SPECTRA_GMAIL_READ`,
  `SPECTRA_DRIVE_BROWSE`): they are restricted scopes and need a paid CASA
  security assessment.
- Submit the sensitive scopes (Calendar, Tasks, `gmail.send`) for Google's free
  verification before about 100 users; unverified apps stop at 100.
- Microsoft publisher verification is optional; do it if schools ask.
