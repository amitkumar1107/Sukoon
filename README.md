# Sukoon App

This workspace contains a Flutter prototype for Sukoon, a peer-listening platform. It includes a Django prototype backend and the first signup endpoints for the Node.js backend specified by the full PRD.

## Project structure

- backend/sukoon_backend/ - Django prototype API and signaling backend
- backend/node/ - Express and PostgreSQL API for the PRD implementation
- frontend/sukoon_flutter/ - Flutter application source
- docs/ - project documentation

## Implementation goals

- Mobile-first peer listening and guided support
- No third-party call or voice service dependency
- Self-hosted WebRTC signaling and voice flow using Django + Channels
- Clean architecture ready for Android and iOS builds

## Useful commands

### PRD signup API

Use Node.js 22 or later and a PostgreSQL database. From `backend/node`, run:

```text
npm ci
```

Create `backend/node/.env` with a `DATABASE_URL` for your development database. To send SMS, also set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for a Supabase project with phone authentication and an SMS provider configured. Set the provider resend interval to match the app's 30-second cooldown. [Supabase phone sign-in](https://supabase.com/docs/guides/auth/phone-login)

```text
npm run migrate
npm test
npm start
```

The server listens on `127.0.0.1:8001` by default. `POST /auth/signup/user/step1` and `POST /auth/signup/listener/step1` accept JSON with `fullName`, `email`, `phone` (Indian mobile number in E.164 format), `dateOfBirth` (`YYYY-MM-DD`), and `gender` (`female`, `male`, `other`, or `prefer_not_to_say`). Set `photo` to an object with `contentType` and `base64` for a JPEG, PNG, or WebP image up to 1 MiB. Listeners must include a photo.

The API returns a draft ID, expiry timestamp, and `phoneOtpRequired` on success, field errors on validation failure, and HTTP 409 for contact details already registered in the selected role. The ID is a private credential for that signup. Listener signup updates the profile with `PATCH /auth/signup/listener/step2`. When `phoneOtpRequired` is true, use `POST /auth/otp/send`, `/auth/otp/resend`, and `/auth/otp/verify` with `draftId` and, on verification, a six-digit `code` string.

For signup testing on Render, set `SUKOON_REQUIRE_SIGNUP_OTP=false`. On **Phone verification (optional)**, tap **Skip** to continue to password setup. Accounts created without SMS verification log in by email. Set the flag back to `true` when SMS verification is required. The backend requires OTP by default.

Seekers complete signup at `POST /auth/signup/user/complete`. Listeners use `POST /auth/signup/listener/password`, read the current rate at `GET /auth/signup/listener/commission`, and complete signup at `POST /auth/signup/listener/agree-commission`. Password requests take `draftId`, `password`, and `confirmPassword`. The commission request takes `draftId`, `accepted`, and `commissionRateBps`. `POST /auth/login` takes `identifier`, `password`, and optional `role`. Account creation and login return a session token for `GET /auth/me` and `POST /auth/logout`.

`npm test` includes the account workflow when `SUKOON_AUTH_TEST_DATABASE_URL` points to a fresh, disposable PostgreSQL database. The integration test uses a fake SMS provider and creates fixture records.

### Django prototype backend

```bash
cd backend
python -m venv .venv
. .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cd sukoon_backend
python manage.py migrate
python manage.py runserver 0.0.0.0:8000
```

### Frontend

```bash
cd frontend/sukoon_flutter
flutter pub get
flutter run
```

To open the new signup and login flow against the Node API from an Android emulator, run:

```text
flutter run --dart-define=SUKOON_API_URL=http://10.0.2.2:8001
```

Pass an explicitly empty `SUKOON_API_URL` to run the legacy local demo. Use the API-backed path for signup, payment, recording, and release verification.

Without the flag, Flutter opens the Django prototype. The new flow includes listener identity and bank verification from the authenticated account screen. Release builds of the new flow require an HTTPS API URL.

### Listener verification API

The Node API accepts listener KYC submissions for identity documents and bank details independently. Configure `SUPABASE_SECRET_KEY`, `KYC_BUCKET` (a private bucket restricted to JPEG, PNG, WebP, and PDF up to 10 MiB), and `KYC_BANK_ENCRYPTION_KEY` (a secret 32-byte key encoded in Base64) on the server. The storage secret and encryption key are server-only. Keep the encryption key available for the lifetime of encrypted bank records.

Use a listener session for `GET /kyc/status`, `POST /kyc/uploads`, `GET /kyc/uploads/{id}/preview`, and `POST /kyc/submit`. An upload grant takes `kind` (`government_id` or `tax_id`), `contentType`, and `sizeBytes`. Upload the file with `PUT` to the returned URL before submitting its ID. A submission can include `documents` with `governmentUploadId`, `taxUploadId`, and `dateOfBirth`, and/or `bank` with `accountHolder`, `accountNumber`, and `ifsc`. The status API returns at most the last four bank account digits.

The admin console is served at `/console/` after `npm ci` and `npm run build` in `frontend/admin`. Provision a reviewer with `npm run admin:create` in `backend/node` using `SUKOON_ADMIN_EMAIL` and `SUKOON_ADMIN_PASSWORD` supplied only for that command. The console includes the verification queue, review decisions, user and listener directories, payments, withdrawals, and global and listener-specific commission settings. Document previews, review decisions, withdrawal decisions, and commission changes append audit records. A listener activates after both verification groups are approved.

Listeners can see daily, weekly, and monthly earnings, available funds, and withdrawals in the Payments tab. The default minimum is ₹500 and the default fee is zero. Admins can adjust both in the withdrawal queue. Approval moves a request to Processing for manual bank transfer. Mark processed records a bank transfer reference. Rejection of a pending request returns the held amount to the listener’s available earnings.

Under **Platform settings**, an administrator can preview and save an application accent colour. Saves are audited, and the PRD Flutter app refreshes the setting automatically.

### Wallet API

#### Admin wallet credits

After applying migration `025_admin_wallet_credits.sql`, authorized admins can open **Users → Wallet → Add money**, type an amount in rupees, enter a reason, and confirm. The server records the credit directly in the wallet ledger and writes an append-only record with the administrator, amount, and reason. The user's wallet history displays **Admin credit**.

The `admin_accounts.can_credit_wallets` permission defaults to false. The release owner can grant it to a designated finance admin. For a new designated account, pass `SUKOON_ADMIN_CAN_CREDIT_WALLETS=true` only to the secure admin bootstrap command.

#### Refund reconciliation

Apply migration `023_wallet_refund_reconciliation.sql` before deploying this API version. Finance operators with the database permission `admin_accounts.can_reconcile_refunds` can use **Payments → Reconcile refund**. For a new designated finance admin, pass `SUKOON_ADMIN_CAN_RECONCILE_REFUNDS=true` only to the secure admin bootstrap command. The permission defaults to false for existing and new accounts.

The operator enters the refund reference and reason for a full refund already processed in Razorpay. The API fetches the reference from Razorpay for the original payment and verifies currency, amount and status. It checks wallet funds and active calls, records the operation in an append-only audit, debits the wallet once and notifies the seeker. Partial refunds and refunds with unavailable wallet funds require finance review. Run staging validation with Razorpay test credentials and fictional transactions. The API only reads the refund from Razorpay. [Razorpay refund verification API](https://razorpay.com/docs/api/refunds/fetch-specific-refund-payment/)

An active seeker can read their balance and recent transactions at `GET /wallet`. `POST /wallet/topup/initiate` takes `requestId` (a UUID reused for a retry), `amountPaise` (at least 5000), and `method` (`upi`, `card`, or `netbanking`). `POST /wallet/topup/confirm` takes `topupId`, `paymentId`, and the checkout `signature`. The signed `payment.captured` webhook at `POST /wallet/webhooks/razorpay` can also settle a top-up. Both paths credit the same payment only once.

For gateway testing, configure test-mode `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` on the backend. The mobile wallet opens Razorpay Checkout and lets a seeker check a pending payment without starting another checkout. The PostgreSQL and Flutter tests use simulated payments. Native checkout and live gateway verification are pending. [Razorpay Flutter package](https://pub.dev/packages/razorpay_flutter)

### Voice calls

Apply migration `024_call_notifications.sql` before deploying this API version. Accepted and ended calls create durable in-app notifications. Both app roles can read their own inbox and mark individual entries as read. Push delivery remains pending provider configuration and integration.

Set `ENABLE_VOICE_CALLS=true` and run migrations before starting the Express API. WebRTC media flows between the devices or through TURN. The authenticated API handles call requests, signaling, and call history. Billing starts when both apps report connected media and is settled once in the wallet ledger when a call ends. Calls use whole started minutes, subject to the available wallet balance. The listener’s earnings are stored on the call record.

For staging or production, use HTTPS and set `WEBRTC_STUN_URLS` and `WEBRTC_TURN_URLS` to comma-separated server URLs. Set `WEBRTC_TURN_SECRET` to the shared TURN authentication secret. The API mints time-limited credentials for call participants. Set `HOST` as appropriate when running behind a reverse proxy. `/health/live` probes the process and `/health/ready` probes database access.

Local testing supports direct browser-to-browser calls on `127.0.0.1` without a TURN server. Cross-network TURN and Android hardware testing are needed before relying on recording in the field.

Under **Platform settings → Call billing**, admins can change the signup price suggestion, minimum wallet balance, billing interval, and low-balance warning. The defaults for new calls are ₹20 minimum, 60-second billing, and a warning at 120 seconds remaining. A call keeps the billing settings it started with. Listeners can change their per-minute price in **Profile → Pricing** between calls. **Platform settings → Safety** publishes updated community guidelines to both app roles.

### Release packaging

From the repository root, build the API and admin console image with `docker build -f backend/node/Dockerfile -t sukoon-api .`. Run `node src/migrate.js` once in the release environment before enabling traffic. Configure `DATABASE_URL`, the provider settings above, and an HTTPS reverse proxy for the service. The container serves the admin console at `/console/`.

For Android release signing, supply `SUKOON_ANDROID_APPLICATION_ID`, `SUKOON_ANDROID_KEYSTORE`, `SUKOON_ANDROID_STORE_PASSWORD`, `SUKOON_ANDROID_KEY_ALIAS`, and `SUKOON_ANDROID_KEY_PASSWORD` through the build environment. Keep these outside the source tree. Android release builds no longer fall back to the debug signing key. iOS release builds require macOS, an Apple distribution identity, and the app’s final bundle identifier. [Flutter Android release guide](https://docs.flutter.dev/deployment/android)

### Render API, Vercel admin and Android testing

For the free deployment, connect the GitHub repository in Render and use the root `render.yaml` Blueprint. It defines one Docker web service on `main` using the Free plan and the `/health/ready` probe. Run migrations from a secure workstation with the direct Neon connection before deploying a new schema. The Docker container starts the API after the schema is in place. Import the same repository into Vercel with `frontend/admin` as Root Directory. Its `vercel.json` selects Vite and the `dist` output.

The deployed API origin is `https://sukoon-6fnt.onrender.com`. Set this value in Vercel as `VITE_SUKOON_API_URL`. Vercel builds and Flutter use it by default, and local development can override the URL. Verify `/health/ready` before testing login or any database-backed features. If it returns 503, inspect Render logs for the sanitized readiness error code and compare the service's `DATABASE_URL` with the production database connection from Neon.

| Render setting | Variables |
| --- | --- |
| PostgreSQL | `DATABASE_URL` for runtime. Keep `DATABASE_URL_UNPOOLED` on the migration workstation. |
| Private storage | `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `KYC_BUCKET`, `RECORDINGS_BUCKET` |
| KYC, SMS and admin | `KYC_BANK_ENCRYPTION_KEY`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `ADMIN_WEB_ORIGINS` |
| Payment test mode | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Voice calls | `ENABLE_VOICE_CALLS`, `WEBRTC_TURN_URLS`, `WEBRTC_TURN_SECRET`, optional `WEBRTC_STUN_URLS` |

Use the existing private Neon buckets `uploads` and `callrecording`. Render supplies `PORT`, and the Docker image binds to `0.0.0.0`. Vercel uses `VITE_SUKOON_API_URL` for the public Render origin. After Vercel assigns the dashboard URL, put that exact origin into Render's `ADMIN_WEB_ORIGINS`.

For fictional-account testing without a relay, apply migration 022 and set `ENABLE_VOICE_CALLS=true` and `WEBRTC_MODE=stun-only` in Render. This mode uses `stun:stun.l.google.com:19302` and ignores TURN settings. Start with two devices on the same Wi-Fi, then try Wi-Fi and cellular. STUN can discover addresses, while restrictive networks can still prevent a direct connection. Either participant can stop recording for the call. Audio captured before stopping is uploaded when the call ends. The Super Admin can play both tracks together from Recordings.

Normal production uses `WEBRTC_MODE=turn`. For TURN, use an existing coturn host with a public IP and DNS name. Configure `use-auth-secret` and `static-auth-secret` with the same private value as Render's `WEBRTC_TURN_SECRET`. Open the configured listener ports and UDP relay range, and set `WEBRTC_TURN_URLS` to the actual relay URLs. [coturn configuration](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)

A release owner can create a designated Super Admin from PowerShell with the existing ignored `.env.local`. Enter the password in the masked prompt.

```powershell
$env:SUKOON_ADMIN_EMAIL = Read-Host "Designated Super Admin email"
$env:SUKOON_ADMIN_CAN_MANAGE_RECORDINGS = 'true'
$adminPassword = Read-Host "New Super Admin password" -AsSecureString
try {
  $env:SUKOON_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $adminPassword).Password
  node --env-file=.env.local backend/node/src/admin-bootstrap.js
} finally {
  Remove-Item Env:SUKOON_ADMIN_PASSWORD, Env:SUKOON_ADMIN_EMAIL, Env:SUKOON_ADMIN_CAN_MANAGE_RECORDINGS -ErrorAction SilentlyContinue
  $adminPassword.Dispose()
}
```

1. Create a Docker web service on **Render** with the repository root as its build context and `backend/node/Dockerfile` as the Dockerfile. Set the HTTP health check path to `/health/ready`. Apply database migrations before startup. For a test service, the Docker Command can be `/bin/sh -c 'node src/migrate.js && exec node src/server.js'`. Set `DATABASE_URL` and the relevant provider variables in Render. Bootstrap the admin once with `node src/admin-bootstrap.js` against the intended database, with the admin credentials supplied only for that command. Enable voice with `ENABLE_VOICE_CALLS=true` and configure TURN before testing calls across networks. [Render Docker setup](https://render.com/docs/docker) · [Render health checks](https://render.com/docs/health-checks)
2. On **Vercel**, select the Vite framework, set the project root to `frontend/admin`, and set `VITE_SUKOON_API_URL` to the Render HTTPS origin. The build output is `dist`. Add the exact Vercel HTTPS origin to `ADMIN_WEB_ORIGINS` on Render. Use a comma-separated list to allow multiple specific sites. The Vercel build is served at the site root, and the bundled local console is served at `/console/`. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)
3. Build one **Android test APK** from `frontend/sukoon_flutter`. Seekers and listeners sign in to the same APK with their respective account roles. After installing the Android SDK and checking it with `flutter doctor`, build against your test API.

   ```powershell
   flutter build apk --debug --dart-define=SUKOON_API_URL=https://sukoon-6fnt.onrender.com
   ```

   The APK is written to `build/app/outputs/flutter-apk/app-debug.apk`. Use fictional accounts and provider test mode when testing. [Flutter Android builds](https://docs.flutter.dev/deployment/android)

For physical-device verification, install the debug APK on two Android phones. Sign in as a fictional seeker and listener, verify listener availability and a sufficient test wallet balance, then put one device on Wi-Fi and one on cellular. With TURN verified and voice enabled, confirm both devices hear each other. First leave one recording checkbox unchecked and verify the recording indicator stays off and no audio is uploaded. Next opt in from both devices, verify both recording indicators, and end the call to stop capture. Wait for the upload to finish. In the admin dashboard, verify that the designated Super Admin can play both tracks and that an ordinary admin cannot. Check the access log and expiry date.

Both participants must opt in for recording to start. On supported clients each device captures its own microphone after the call connects and the UI shows a recording indicator. The app uploads each side as a separate track when the call ends. Super Admins with `can_manage_recordings` can play, download and delete consented tracks from **Recordings** regardless of report status. Use `SUKOON_ADMIN_CAN_MANAGE_RECORDINGS=true` only when bootstrapping a designated Super Admin. Existing report-playback grants retain their original scope. The API logs access and deletion and removes expired audio after 90 days when the backend is running.

Before deployment, use the root `.env.example` as a reference for environment variable names. Store actual values in Render or an ignored local environment file. Run the versioned migrations before starting the new backend. Keep database and private storage credentials on Render. Vercel only needs the public API origin.

For an existing Super Admin, grant `admin_accounts.can_manage_recordings` to that specific account after migration 021. For new accounts, enable `SUKOON_ADMIN_CAN_MANAGE_RECORDINGS` only during that account's bootstrap. The existing report-playback permission does not grant download or delete access. Use fictional accounts and audio for deployment checks.

### Neon data services

The root `neon.ts` declares a private `uploads` bucket. Run `neon deploy` from the linked project root to provision storage and pull the branch environment. The Express API uses the existing node-postgres pool with `DATABASE_URL`. Migrations use the CLI-provided `DATABASE_URL_UNPOOLED` or an explicit `DATABASE_URL_DIRECT` override.

The API selects Neon Object Storage when `AWS_ENDPOINT_URL_S3` is set. It also reads `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` from the server environment. On Neon, KYC and recordings use the private `uploads` bucket by default. Any `KYC_BUCKET` or `RECORDINGS_BUCKET` override must name a provisioned Neon bucket. Existing Supabase objects need a separate copy before switching a database with existing object references. Supabase continues to provide SMS authentication.

From the root, install dependencies in `backend/node` and `frontend/admin` with `npm ci` in each directory. Then run `npm run build`, `npm run migrate`, and `npm start`. The root migration and start commands load the CLI-generated `.env` or `.env.local`. For Render, configure the same database and storage variables in the backend service environment.

For the linked project's Render deployment, set `KYC_BUCKET=uploads` and `RECORDINGS_BUCKET=callrecording`. Enter the database URLs and `AWS_*` credentials in Render's environment dashboard. Also configure `KYC_BANK_ENCRYPTION_KEY` and `SUPABASE_URL` plus `SUPABASE_PUBLISHABLE_KEY` for SMS. Add the Razorpay test credentials for wallet testing and the TURN settings if voice calls are enabled. Set `ADMIN_WEB_ORIGINS` to the exact Vercel site origin. Put only the public Render HTTPS origin in Vercel as `VITE_SUKOON_API_URL`. Keep the local environment files out of Git.

## Notes

- Flutter SDK must be installed locally to run the mobile app.
- This setup is designed for a self-hosted voice architecture instead of using a third-party calling provider.
