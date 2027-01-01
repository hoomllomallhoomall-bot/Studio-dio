# Studio Dio

Studio Dio is a touch-friendly project editor built with Vite and Capacitor. It includes a template library, locally saved projects, an object workspace, Explorer and Properties panels, JSON import/export, and Android packaging.

## Current features

- Start from Baseplate, Classic Baseplate, Flat Terrain, Platformer, Laser Tag, or Obby Course templates.
- Search and filter templates; browse projects saved on the device.
- Add, select, move, scale, rotate, rename, recolor, lock, duplicate, and delete editor objects.
- Edit object properties and store script source with a project. Script source is not executed.
- Zoom and pan the workspace, use touch-friendly panels, and preview the current scene.
- Save locally, import/export JSON projects, and export a local backup.
- Optional synthesized interface sounds with an on/off switch and volume setting.
- Optional OpenAI assistant integration through a Cloudflare Worker proxy. Chat Mode answers questions; Edit Mode can propose a limited, validated set of project changes for the app to apply.

Cloud sync, sign-in, plug-ins, Luau execution, multiplayer collaboration, and a full 3D game runtime are not configured in this build.

## Development

Requires Node.js 20.19+ and npm. For local Android builds, install Android Studio or the Android command-line SDK tools and use JDK 17.

```sh
npm ci
npm run dev
npm run build
npm run android:debug
npm run test:worker
```

The Android debug APK is signed with the standard debug key and can be installed for testing. A distributable Play Store release requires a release keystore and signing configuration.

## iOS

The current project contains an Android Capacitor platform only. Building an iOS app requires adding the matching Capacitor iOS platform package and building on macOS with Xcode and Apple signing credentials.

## OpenAI connection (Cloudflare Workers)

The AI connection is **not live until you deploy the Worker and configure your own credentials**. The app sends the OpenAI key once to the configured HTTPS Worker; the Worker verifies it with OpenAI, encrypts it using a Cloudflare secret, and stores only the ciphertext in D1. The raw key is not saved in browser storage, logged, included in source control, or embedded in the Android package. The signed 24-hour session token remains in memory only; reconnect after restarting the app. Disconnect revokes the D1 entry. OpenAI requests use `store: false`.

1. Create a Cloudflare account and install/use Wrangler: `npx wrangler login`.
2. Create the D1 database: `npx wrangler d1 create studio-dio-ai`. Copy the returned database ID into `wrangler.toml` in place of `replace-with-your-cloudflare-d1-database-id`.
3. Apply the schema: `npx wrangler d1 migrations apply studio-dio-ai --remote`.
4. Generate two separate random 32-byte values with `openssl rand -base64 32`. Set them as Worker secrets with `npx wrangler secret put CREDENTIAL_ENCRYPTION_KEY` and `npx wrangler secret put SESSION_SIGNING_KEY`; paste the generated values only into Wrangler's prompts. Never put them in this repository. Back up the encryption secret securely; changing it makes existing encrypted credentials unreadable.
5. Review `ALLOWED_ORIGINS` in `wrangler.toml` and include only the origins serving your app. Deploy with `npx wrangler deploy`. Cloudflare provides the Worker over HTTPS.
6. In Studio Dio, open **Settings → AI Connections**, enter the Worker HTTPS URL and your OpenAI API key, then choose **Connect**. The key field clears after the request. Use **Test** to verify the connection and load models available to that API account.

The Worker exposes `GET /api/health`, `POST /api/connect`, `GET /api/models`, `POST /api/test`, `POST /api/chat`, and `POST /api/disconnect`. Edit Mode accepts only a small allowlist of object/project actions; delete actions require confirmation, and script source is stored but never executed. Configure Cloudflare rate limits for `/api/connect` and `/api/chat` before sharing the Worker publicly. Do not report the AI as connected until the Worker is deployed and the in-app connection test succeeds.