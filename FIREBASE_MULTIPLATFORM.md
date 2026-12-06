# MediFlow AI — Unified Multi-Platform Firebase Integration Guide

## 1. Repository Architecture Audit

MediFlow AI in this repository is currently a **Web SPA + Express Backend** (`React 19 + TypeScript + Vite 8 + Express 4`).

- **Capacitor**: Not installed (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios` are absent).
- **React Native**: Not installed.
- **Native Android project (`android/`)**: Not present in this repository.
- **Native iOS project (`ios/`)**: Not present in this repository.

All three platforms (Web, Android, and iOS) share **one Firebase project (`medflow-ai-d2e10`, project number `74785167043`)** for identity verification, while the **Express backend** verifies Firebase ID tokens and **Supabase PostgreSQL** enforces all 6 roles, multi-hospital/branch memberships, and per-hospital patient registration approvals.

---

## 2. Attached Mobile Config Audit (`medflow-ai-d2e10`)

| Platform | Source File Checked | Project ID | Sender / Project Number | App Identifier | Notable Findings |
| --- | --- | --- | --- | --- | --- |
| Web | Firebase Web SDK config | `medflow-ai-d2e10` | `74785167043` | `1:74785167043:web:d9b5645cb768414ebbf476` | Bind via `VITE_FIREBASE_*` env vars (no keys hardcoded in source). |
| Android | `mobile-config/google-services.json` | `medflow-ai-d2e10` | `74785167043` | `package_name`: **`com.Mediflow`** | `oauth_client` includes Web OAuth client (`client_type: 3`) and `other_platform_oauth_client` links the iOS OAuth client (`client_type: 2`). Add debug & release **SHA-1 / SHA-256** fingerprints in Firebase Console to emit `client_type: 1` Android entries before testing native Android Google Sign-In or Phone OTP. Note uppercase `M` in `com.Mediflow`. |
| iOS | `mobile-config/GoogleService-Info.plist` | `medflow-ai-d2e10` | `74785167043` | `BUNDLE_ID`: **`com.mediflow`** | Populated with `CLIENT_ID` and `REVERSED_CLIENT_ID` for Google Sign-In URL scheme handling. Lowercase `m` (`com.mediflow`, differs in casing from Android's `com.Mediflow`). `IS_ANALYTICS_ENABLED` is `false`. |

---

## 3. Web Configuration (`src/lib/firebaseClient.ts`)

`src/lib/firebaseClient.ts` reads Firebase configuration from Vite environment variables first (falling back to `firebase-applet-config.json` only when `VITE_FIREBASE_*` are unset), enables `browserLocalPersistence` (with session/memory fallback), optionally initializes guarded Analytics when `VITE_FIREBASE_ENABLE_ANALYTICS="true"`, and supports Email/Password, Google Sign-In, Phone OTP (reCAPTCHA + backend rate-limit preflight), and TOTP MFA.

Configure these variables in local `.env` or your hosting platform's secret manager (never commit `.env`):

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID` (`medflow-ai-d2e10`)
- `VITE_FIREBASE_STORAGE_BUCKET` (`medflow-ai-d2e10.firebasestorage.app`)
- `VITE_FIREBASE_MESSAGING_SENDER_ID` (`74785167043`)
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MEASUREMENT_ID` (optional)
- `VITE_FIREBASE_APP_CHECK_SITE_KEY` (optional reCAPTCHA v3 site key)
- `VITE_FIREBASE_ENABLE_ANALYTICS` (`"false"` by default)

---

## 4. Backend Configuration (`server/config/env.ts` & `server/middleware/auth.ts`)

Set `FIREBASE_PROJECT_ID="medflow-ai-d2e10"` on the Express server.

- `server/middleware/auth.ts` initializes `firebase-admin` with `{ projectId: getActiveFirebaseProjectId() }` and verifies every incoming `Authorization: Bearer <Firebase ID Token>` via `getAuth().verifyIdToken(idToken)`.
- `verifyIdToken()` verifies Google public signing keys and audience (`aud === medflow-ai-d2e10`) without requiring a committed service account private key JSON file.
- Never place Firebase Admin SDK credentials or `SUPABASE_SERVICE_ROLE_KEY` in any `VITE_*` variable or client bundle.
- Verify alignment live via `GET /api/health` (`firebaseProjectId` and `firebaseConfigSource`).

---

## 5. Android Native / Capacitor Integration Blueprint

When wrapping MediFlow AI with **Capacitor** (`npx cap add android`) or integrating an existing Android Gradle project:

1. **Verify `applicationId`** in `android/app/build.gradle.kts` matches `package_name` in `google-services.json` (`com.Mediflow` — or re-register lowercase `com.mediflow` in Firebase Console to match iOS).
2. **Place `google-services.json`** at:
   `android/app/google-services.json` (never in the root `android/` folder or `public/`).
3. **Project-level `android/build.gradle.kts`** (preserve existing plugin versions):
   ```kotlin
   plugins {
     // Preserve existing plugins
     id("com.google.gms.google-services") version "4.6.0" apply false
   }
   ```
4. **Module-level `android/app/build.gradle.kts`**:
   ```kotlin
   plugins {
     id("com.android.application")
     id("com.google.gms.google-services")
   }

   dependencies {
     implementation(platform("com.google.firebase:firebase-bom:35.2.0"))
     implementation("com.google.firebase:firebase-auth")
     // Optional — include only if analytics is required:
     implementation("com.google.firebase:firebase-analytics")
   }
   ```
5. **Capacitor note**: If using Capacitor, use `@capacitor-firebase/authentication` so native Android auth shares the WebView session and retrieves the Firebase ID token for `Authorization: Bearer <idToken>` calls to the Express API. Do not build a second authentication architecture.
6. **Verify locally**: Run `./gradlew assembleDebug`, launch on an Android emulator/device, sign in, and verify `GET /api/auth/me` returns `200` with the user's PostgreSQL profile.

---

## 6. iOS Native / Capacitor Integration Blueprint

When wrapping MediFlow AI with **Capacitor** (`npx cap add ios`) or integrating an existing Xcode project:

1. **Verify Bundle Identifier** in Xcode target **Signing & Capabilities** matches `BUNDLE_ID` in `GoogleService-Info.plist` (`com.mediflow`).
2. **Place `GoogleService-Info.plist`**:
   - Capacitor: `ios/App/App/GoogleService-Info.plist` (checked into the `App` target's Copy Bundle Resources).
   - Native SwiftUI: `ios/<AppTarget>/GoogleService-Info.plist` (checked into the app target).
3. **Add Firebase iOS SDK via Swift Package Manager**:
   - Xcode → **File → Add Package Dependencies…**
   - Repository URL: `https://github.com/firebase/firebase-ios-sdk`
   - Select **FirebaseAuth** (and **FirebaseAnalytics** only if needed).
4. **Initialization**:
   - **If using Capacitor**: Initialize `FirebaseApp.configure()` inside the existing Capacitor `AppDelegate.swift` (`application(_:didFinishLaunchingWithOptions:)`) and use `@capacitor-firebase/authentication`. **Do NOT add a duplicate SwiftUI `@main struct MediFlowApp: App` entry point.**
   - **If using a standalone native SwiftUI app**: Use `@UIApplicationDelegateAdaptor(AppDelegate.self)` calling `FirebaseApp.configure()` in `didFinishLaunchingWithOptions`.
5. **Verify locally**: Resolve SPM packages in Xcode, build for Simulator/Device, sign in, and verify `GET /api/auth/me` with `Authorization: Bearer <idToken>`.

---

## 7. Environment Separation Matrix

| Environment | Frontend Firebase Config | Backend Firebase Config | Mobile Config Files |
| --- | --- | --- | --- |
| Local Development | `.env.local` (`VITE_FIREBASE_*`) | `.env.local` (`FIREBASE_PROJECT_ID=medflow-ai-d2e10`) | Local `google-services.json` / `GoogleService-Info.plist` |
| Web Production | Hosting secret env (`VITE_FIREBASE_*`, `VITE_ENABLE_DEMO_MODE=false`) | Server env (`FIREBASE_PROJECT_ID=medflow-ai-d2e10`) | N/A |
| Android Dev / Prod | N/A or Capacitor WebView bundle | Shared Express API (`FIREBASE_PROJECT_ID`) | Flavor-specific `android/app/src/{debug,release}/google-services.json` |
| iOS Dev / Prod | N/A or Capacitor WebView bundle | Shared Express API (`FIREBASE_PROJECT_ID`) | Target/scheme-specific `GoogleService-Info.plist` |

---

## 8. Required Firebase Console Checklist (`medflow-ai-d2e10`)

1. **Authentication → Sign-in method**: Enable **Email/Password**, **Google**, and **Phone** (configure test phone numbers or Blaze billing for real SMS OTP).
2. **Authentication → Settings → Authorized domains**: Add `localhost`, AI Studio preview domain(s) (`*.run.app`), and your final production custom domain.
3. **Identity Platform / MFA**: Enable TOTP Multi-Factor Authentication and enroll MFA for Platform Super Admin (`boinasathvika05@gmail.com`).
4. **Project Settings → Android app (`com.Mediflow`)**: Register debug & release **SHA-1** and **SHA-256** signing fingerprints, then re-download `google-services.json` so `oauth_client` is populated.
5. **Project Settings → Apple app (`com.mediflow`)**: Upload your Apple APNs Authentication Key (`.p8`) under Cloud Messaging (required for silent push verification in iOS Phone OTP) and add the `REVERSED_CLIENT_ID` URL scheme in `Info.plist` if using Google Sign-In on iOS.
6. **App Check**: Register reCAPTCHA v3 (Web), Play Integrity (Android), and App Attest (iOS), then set `VITE_FIREBASE_APP_CHECK_SITE_KEY` for Web.
