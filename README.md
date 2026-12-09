# Connect Wauw demo

A tiny web app that keeps its lift videos in Wauw. It shows the whole Partner API flow in about 300 lines of plain JavaScript: **Sign in with Wauw**, post a lift with a video, list your lifts, play them, disconnect.

No build step, no framework, no backend. Version 1 of the demo in WW-1108.

## Run it

```sh
cd wauw-connect-demo
python3 -m http.server 8765
```

Open http://localhost:8765. It starts in **Mock** mode: a fake Wauw that runs in your browser (`mock.js`) and follows the Partner API spec, so you can try everything today. Videos in mock mode live in memory and are gone after a reload.

## Switch to the real Wauw

When the Partner API is live (WW-1080 phase 1, WW-1083 phase 2):

1. Register the app at app.wauw.app/developers. Use the redirect URI shown under **Settings** in the demo (the page's own URL).
2. In the demo's **Settings**: choose **Real**, enter the Wauw base URL and your Client ID, Save.
3. Sign in with Wauw.

Real mode needs from the backend: public clients (PKCE, no secret) and CORS for the app's registered origin on `/oauth/token`, `/oauth/revoke`, `/partner/v1/*` and the upload URL (comment on WW-1083).

## How it works (app.js)

| Step | Call |
|---|---|
| Sign in | Redirect to `/oauth/authorize` with `code_challenge` (S256), then `POST /oauth/token` with the `code_verifier`. The access token is kept in `sessionStorage` (this tab only). |
| Find an exercise | `GET /partner/v1/exercises?search=bench` |
| Post a lift | `POST /partner/v1/lifts` with `exerciseCode`, `weightKg`, `reps`, `recordedAt`, `video: { fileSize, uploadProtocol: "basic" }` and an `externalId` (makes retries safe) |
| Upload the video | One `PUT` of the file to `upload.url` from the response. The video goes straight to the video host, never through Wauw's servers or yours. |
| Wait for it | `GET /partner/v1/lifts/{code}` until `state` is `ready` |
| List and play | `GET /partner/v1/lifts`; play `video.playbackUrl` (short-lived HLS, played with hls.js outside Safari). Don't store the URL, fetch a fresh one. |
| Delete | `DELETE /partner/v1/lifts/{code}` (only lifts this app posted, only while private) |
| Disconnect | `POST /oauth/revoke` |

Lifts posted by an app are always **private** in Wauw. The person shares them from Wauw if they want to.

## Assumptions to check against the real API

- `GET /partner/v1/lifts` is assumed to return `{ "lifts": [...], "cursor": … }`. The spec lists the fields per lift but not the wrapper.
- `/oauth/token` and `/oauth/revoke` take `application/x-www-form-urlencoded` (standard OAuth). Revoke is sent with `token` + `client_id`.
- Errors are `{ "error": "code", "message": "…" }`; the demo shows `message` and signs out on `invalid_token`.

## Next: version 2 (Supabase)

Same app on its own branch, with a small backend: tokens and refresh tokens kept on the server, the app's own users linked to their Wauw accounts, and a webhook when a video is ready.
