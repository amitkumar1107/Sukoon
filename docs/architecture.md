# Sukoon Architecture

## PRD implementation

The current PRD uses Flutter for seekers and listeners, Express and PostgreSQL for the API, and a separate web app for reviewers. The Express server lives under `backend/node` and the Flutter client selects it with `SUKOON_API_URL`. See the [workspace README](../README.md) for setup.

- Account APIs validate age and signup details on the server, use Supabase SMS to prove phone ownership in normal operation, and issue separate Sukoon sessions for seekers, listeners, and admins. Explicit SMS-free testing accounts sign in with email and password.
- Listener verification uses signed private document uploads, encrypted bank details, independent document and bank decisions, and an append-only review log.
- Seeker wallet top-ups use a Razorpay order and a signed checkout result or captured-payment webhook. PostgreSQL records each credit once in the wallet ledger.
- Seeker and listener dashboards use the authenticated platform API. The React admin console uses the separate reviewer session and writes audited appearance settings. Flutter refreshes the application accent from the public appearance endpoint.
- The voice API handles microphone-based WebRTC calls and settles each completed call in the wallet ledger. Call history links to ratings, reports, and blocking. Moderators can investigate, warn, suspend, block, resolve, hide, and restore through the admin console.
- Listener earnings come from settled calls. Withdrawal requests hold the requested amount, rejection releases it, and the admin records a bank reference for a completed manual transfer. Commission changes are audited and affect new calls.
- Admins can configure the signup price suggestion, minimum wallet balance, billing interval and warning threshold. Calls retain the policy in effect at dial time. Admins can publish updated community guidelines to both app roles.

### Prototype acceptance checklist

The [Sukoon HTML prototype](/C:/Users/Amita/Downloads/sukoon-ui-ux-prototype.html) defines the expected screens and interactions. Each flow needs working data, navigation, and the states shown in the reference before release.

| Prototype screens | Implementation status |
| --- | --- |
| Design-system specimens | Reference-only screens. The application uses the teal palette, editable admin accent, Material controls on mobile, and browser-native table and form semantics on desktop. Native controls and browser tables differ visually from the HTML specimens. |
| Welcome, role selection, seeker/listener personal information, listener profile, OTP, password and commission, seeker success, login | Implemented in the API-backed auth flow. Widget coverage exercises welcome, role selection, signup validation, direct test signup and login/logout. Supabase SMS delivery and timeout behaviour require provider staging verification. |
| Seeker home, discovery, empty results, listener profile | Implemented with authenticated search/filter/sort results, call availability, blocked-listener exclusion and reviews. Call availability updates from the server. |
| Seeker wallet, empty wallet, add money, payment methods, success and failure | Implemented with server-side checkout confirmation, webhook credit, pending status and paginated wallet ledger. Test-mode hosted checkout and actual provider webhooks require staging verification. |
| Call confirmation, insufficient balance, microphone denial, incoming, active, low balance, wallet cutoff, completed earnings, consent | Implemented as call screens and contextual states. The server settles funded usage. Verify audio routing, microphone permission changes, reconnection, upload, and TURN on physical devices across networks. |
| Call history for both roles, details, rate/review and report/block | Implemented as role-aware history and detail flows. Backend checks participant ownership and writes moderation audit records. |
| Seeker and listener profiles, safety and guidelines | Implemented for real account information, name changes, listener pricing and verification, guidelines and logout. Privacy, terms and help entries need approved content and support destinations. |
| Notifications | In-app delivery and read state for both roles, including payment, review, moderation, verification, payout, call acceptance and call end. Remote push tokens and background delivery are pending. |
| Listener KYC and review status | Implemented with separate identity/bank submission, private preview, review, rejection and resubmission. Private provider storage needs staging verification during release qualification. |
| Listener dashboard online/offline/pending, payments, withdrawal and submitted state | Implemented with verification gates, calculated earnings, hold/release, status history and audited manual bank settlement. Automated bank payout and provider webhook reconciliation are pending. |
| Admin dashboard, users/listeners, account detail, KYC queue and viewer | Implemented with authenticated KPIs, account details, status actions, paginated directories, date filters, seeker spend filter, audited CSV and separate KYC decisions. |
| Admin active and historical calls, reports, report detail, review moderation | Calls, reports and reviews support server-side search, status filters where applicable, and pagination. Call history amounts come from the settlement record. Emergency force-end, reasoned report actions and review visibility changes are audited. |
| Admin payments and withdrawals | Payments has provider references, search, status filters, paging, totals and permission-gated reconciliation of processed full Razorpay refunds. A provider status must be verified before the audited ledger debit. Withdrawal approval, rejection and manual settlement use the existing audit trail. Live refund and payout provider checks are pending. |
| Admin recordings | Implemented for both consented audio tracks, synchronized playback, download and deletion with designated permission, audit, and 90-day retention. Legacy recording access remains scoped to reports. Same-device and cross-network verification is required for release. |
| Admin commission and platform settings | Audited commission, appearance, call billing, withdrawal policy and editable safety guidelines are implemented. Other reference settings tabs need approved behaviour and content; prototype demonstration actions are excluded. |

Release verification also requires signed Android and iOS builds, real staging providers, two-network voice tests, and testing the prototype’s error states end to end.

Browser comparisons covered the API-backed welcome screen at 351 × 770 and the admin payments screen at 1280 × 820. At 640 px, the admin pages keep wide tables and navigation inside their own scroll areas. The welcome page uses scrollable Material controls and consent-specific copy. The admin uses actual payment totals and an empty state for an empty ledger. The preview had a saved custom accent. The default deployment accent is teal.

## Django prototype

## Overview

The project is designed as a mobile-first mental wellness and peer listening platform. The frontend is a Flutter app for Android and iOS, while the backend is a Django API that will manage users, calls, matching, safety logs, and WebRTC signaling.

## Backend stack

- Python 3.13+
- Django 5.2
- Django REST Framework
- Django Channels
- SQLite for local development

## Frontend stack

- Flutter SDK
- Material 3 design
- HTTP client for Django API checks

## Voice architecture

This implementation avoids any third-party voice or calling service. The planned architecture is:

1. Django backend exposes signaling endpoints and session metadata
2. Mobile clients connect through WebRTC peer-to-peer sessions using self-hosted signaling
3. Media transport is handled directly between devices
4. Optional TURN/STUN can be hosted on the same infrastructure if required in production

## Proposed modules

- auth
- users
- matching
- calls
- sessions
- safety

## Run locally

Backend:

```bash
cd backend
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cd sukoon_backend
python manage.py migrate
python manage.py runserver 0.0.0.0:8000
```

Frontend:

```bash
cd frontend/sukoon_flutter
flutter pub get
flutter run
```
