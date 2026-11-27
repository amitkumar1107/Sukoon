# Sukoon Architecture

## PRD implementation

The current PRD uses Flutter for seekers and listeners, Express and PostgreSQL for the API, and a separate web app for reviewers. The Express server lives under `backend/node` and the Flutter client selects it with `SUKOON_API_URL`. See the [workspace README](../README.md) for setup.

- Account APIs use Supabase SMS to prove phone ownership, then issue separate Sukoon sessions for seeker, listener, and admin accounts.
- Listener verification uses signed private document uploads, encrypted bank details, independent document and bank decisions, and an append-only review log.
- Seeker wallet top-ups use a Razorpay order and a signed checkout result or captured-payment webhook. PostgreSQL records each credit once in the wallet ledger.
- Seeker and listener dashboards use the authenticated platform API. The React admin console uses the separate reviewer session and writes audited appearance settings. Flutter refreshes the application accent from the public appearance endpoint.
- The voice API handles microphone-based WebRTC calls and settles each completed call in the wallet ledger. Call history links to ratings, reports, and blocking. Moderators can investigate, warn, suspend, block, resolve, hide, and restore through the admin console.
- Listener earnings come from settled calls. Withdrawal requests hold the requested amount, rejection releases it, and the admin records a bank reference for a completed manual transfer. Commission changes are audited and affect new calls.
- Admins can configure the signup price suggestion, minimum wallet balance, billing interval and warning threshold. Calls retain the policy in effect at dial time. Admins can publish updated community guidelines to both app roles.

### Prototype acceptance checklist

The [Sukoon HTML prototype](/C:/Users/Amita/Downloads/sukoon-ui-ux-prototype.html) defines the expected screens and interactions. Each flow needs working data, navigation, and the states shown in the reference before release.

| Prototype area | Verification and remaining work |
| --- | --- |
| Design system | Compare the teal palette, typography, buttons, input and OTP states, badges, cards, phone and desktop navigation, confirmations, and loading, empty, and error screens against the reference. The admin colour setting changes the application accent. |
| Welcome and signup | Exercise role selection, seeker details, listener profile and pricing, OTP, password setup, success, login, and commission agreement. Real SMS delivery and provider error states need staging checks. |
| Listener verification | Exercise document and bank submission, preview, approval, rejection, resubmission, pending status, and the offline gate. Verify private storage and access in staging. |
| Seeker home, discovery, and profile | Exercise search, language, gender, price, availability, sorting, empty results, listener profiles, ratings, reviews, and blocked profiles. The remaining profile, help, and account settings need parity checks. |
| Wallet and payment | Exercise presets, custom amount, payment methods, confirmation, success, failure, retry, pending settlement, and empty history. Verify hosted checkout, webhooks, refunds, and ledger reconciliation with test-mode payments. |
| Voice and history | Exercise permission denial, low balance, call confirmation, incoming accept and decline, mute, audio output, wallet cutoff, end and earnings, history filters, details, ratings, reports, and blocking. Calls need cross-network TURN and physical-device testing. |
| Listener dashboard and payments | Exercise pending, online, and offline states, recent calls, profile pricing, earnings, withdrawal requests, approval or rejection, reference entry, and payout status. Automated bank payouts and signed provider webhook reconciliation are pending. |
| Notifications and safety | Exercise notification read state, moderation messages, ratings, verification, payments, and the editable Safety & Community Guidelines. Push delivery is pending. |
| Recordings | Both participants opt in, supported clients capture individual microphone tracks, and Super Admins can play, download or delete consented audio independently of reports. Verify the indicator, upload, audits, 90-day expiry and Android device behavior. Older records retain their report-based access. |
| Admin operations and settings | Exercise searchable user and listener directories, account history tabs, account status changes, KYC decisions, live and historical calls, emergency force-end, withdrawal decisions, commissions, call billing, reports, review moderation, and daily analytics. Directory date and spend filters, CSV export, payment refunds, and other settings still need parity work. |

Release verification also requires signed Android and iOS builds, real staging providers, two-network voice tests, and testing the prototype’s error states end to end.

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
