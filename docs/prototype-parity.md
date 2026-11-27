# Sukoon prototype parity

This inventory tracks API-backed implementation coverage. Implemented means the repository has a corresponding screen or state and a real API flow where applicable. Visual and provider verification are tracked separately.

| Prototype screen or state | Status | Existing implementation or remaining work |
| --- | --- | --- |
| Design system reference pages | Excluded | The eight design system pages are reference material for the app and console. |
| Welcome, role selection, seeker details, OTP, password, success | Implemented | Flutter signup and session APIs. SMS delivery and provider failure states need staging verification. |
| Listener personal information, profile, OTP, password, commission agreement | Implemented | Listener signup APIs and persisted commission acceptance. |
| KYC identity, bank, under review, rejection and resubmission | Implemented | Private document preview and separate identity and bank decisions. Provider storage needs staging verification. |
| Seeker home, discovery, no results, listener profile | Implemented | Directory search, filters, sorting, profiles and reviews use API data. |
| Wallet, empty wallet, Add money, payment method, success and failure | Implemented | Checkout and ledger states use the wallet APIs. Native checkout and webhook delivery need provider verification. |
| Insufficient balance, call confirmation, microphone permission, active call, low balance, and balance exhausted | Implemented | Voice API gates dialing and settles billing. Recording consent is tracked below. Cross-network media needs device verification. |
| Seeker history, details, rate and review, report and block | Implemented | The voice and safety APIs persist call and moderation activity. |
| Seeker profile, notifications and guidelines | Implemented | Profile updates, in-app notifications and read state, and published guidelines use the API. Push delivery is missing. |
| Recording consent and in-call recording indicator | Missing | Capture and upload are pending. Existing recording playback is report-scoped and audited. |
| Listener dashboard online and offline, incoming call, active call, call-ended earnings, call history | Implemented | Presence gating, call controls and earnings use the API. Cross-network media needs device verification. |
| Listener payments, withdraw and withdrawal submitted | Implemented | Requests reserve funds. Admins record the bank reference after manual payout. Automated payout reconciliation requires a configured provider. |
| Listener profile, pricing, notifications and guidelines | Implemented | Account and platform APIs are shared where appropriate. |
| Admin dashboard, user and listener directories and details | Implemented | Directory date/spend filters and CSV export are missing in the baseline. |
| Admin KYC queue and document review | Implemented | Authenticated review, audit records and private document preview. |
| Admin active calls and call history | Implemented | Active and historical views use voice records. Force-ending persists the moderation action. |
| Admin payments and withdrawals | Implemented | Top-ups and manually settled withdrawals are listed. Payment refunds are missing. |
| Admin commission, reports, report detail, reviews and recordings | Implemented | Existing role-gated admin routes. Recording catalog has report-scoped playback and retention. |
| Admin platform settings | Implemented in part | Appearance, call billing, guidelines and withdrawal policy persist. Recording configuration and full settings parity are pending. |

Visual comparisons at matching viewports, signed Android and iOS builds, staging SMS and storage, payment webhooks, and cross-network voice calls require separate verification.
