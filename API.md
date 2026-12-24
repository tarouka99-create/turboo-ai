# TuRbOoO AI — API Contract (v3, multi-user)

Single origin: the server serves both the static UI from `public/` and the API
under `/api/`. The UI must work when mounted under a path prefix (e.g. `/aihub/`),
so every request uses a relative base derived from `location.pathname`.

Zero runtime dependencies. Node >= 22 (uses `node:sqlite`).

## Conventions

- JSON in / JSON out. `Content-Type: application/json`.
- Auth: `Cookie: turboo_session=<token>` (HttpOnly, SameSite=Lax, Path=/).
- Errors: `{ "error": "<code>", "message": "<human text>" }` with a 4xx/5xx status.
- State-changing requests must send header `X-Turboo: 1` (CSRF guard).
- All `/api/*` responses include CORS headers.

## Public

### `GET /api/config`
```json
{ "signupOpen": true, "siteClosed": false, "maxProviders": 6, "user": null }
```
`user` is the session user object or `null`:
```json
{ "id": 1, "email": "a@b.c", "role": "admin" }
```

### `POST /api/auth/signup`
body `{ "email": "a@b.c", "password": "min8chars" }`
→ `201 { "user": {...} }` + Set-Cookie. Errors: `email_taken`, `weak_password`, `bad_email`, `signup_closed`, `site_closed`.

### `POST /api/auth/login`
body `{ "email": "...", "password": "..." }`
→ `200 { "user": {...} }` + Set-Cookie. Errors: `bad_credentials`, `disabled`, `site_closed`, `rate_limited`.

### `POST /api/auth/logout`
→ `200 { "ok": true }` + clears cookie.

### `GET /api/me`
→ `200 { "user": {...} }` or `401 { "error": "unauthorized" }`.

## Providers (per user, max 6)

A provider is any OpenAI-compatible / Anthropic / Gemini endpoint.

```json
{
  "id": 3,
  "name": "My Claude",
  "format": "openai" | "anthropic" | "gemini",
  "baseURL": "https://api.example.com/v1",
  "apiKeyMasked": "sk-…4f2a",
  "models": [{ "id": "claude-haiku-5.5", "name": "Claude Haiku 5.5", "maxTokens": 65536 }],
  "enabled": true,
  "sort": 0,
  "primary": true
}
```

- `GET /api/providers` → `{ "providers": [...], "limit": 6 }`
- `POST /api/providers` body `{name, format, baseURL, apiKey, models[], enabled, primary}`
  → `201 { "provider": {...} }`. Errors: `limit_reached`, `invalid_provider`, `duplicate_name`.
- `PATCH /api/providers/:id` body any subset; omit `apiKey` to keep the stored key.
  → `200 { "provider": {...} }`
- `DELETE /api/providers/:id` → `200 { "ok": true }`
- `POST /api/providers/:id/test` → `{ "ok": true, "latencyMs": 812, "model": "..." }` or
  `{ "ok": false, "kind": "auth|quota|network|model|server|other", "message": "..." }`
- `POST /api/providers/:id/models` → `{ "models": [{id,name}] }` fetched from the provider
  (falls back to a 502 with `error` when the provider has no models endpoint).

- `POST /api/providers/models` body `{ format, baseURL, apiKey?, providerId? }`
  → `{ "models": [{id,name}] }`. Fetches the catalogue from **unsaved** credentials so the
  user can pick models while adding a provider. When `apiKey` is empty, the key stored
  for `providerId` is used. Errors: `invalid_provider` (missing key/base URL),
  `models_unavailable` (the provider exposes no models endpoint).

The API key is never returned in clear. `apiKeyMasked` shows the last 4 characters.

## Settings (per user)

- `GET /api/settings` → `{ "groupMode": false, "defaultProviderId": null }`
- `POST /api/settings` body subset of the above → `200` with the saved object.

`groupMode: true` means every message goes to ALL enabled providers (a group chat);
otherwise it goes to the selected provider.

## Chat

### `POST /api/chat`
```json
{
  "messages": [{ "role": "user", "content": "..." }],
  "providerId": 3 | "__all__" | null,
  "model": "claude-haiku-5.5" | null,
  "groupMode": true | false
}
```
→ `200`
```json
{
  "provider": "sensenova",
  "providerName": "sensenova",
  "model": "sensenova-6.8-flash",
  "content": "...",
  "finish": "stop",
  "usage": { "prompt_tokens": 1, "completion_tokens": 2, "total_tokens": 3 },
  "attempted": 1,
  "failover": false,
  "group": true,
  "mentioned": false,
  "mentionToken": null,
  "errors": [{ "provider": "...", "error": "...", "kind": "quota" }]
}
```

Behaviour:
1. **Mention routing.** A message may address one provider by name:
   `@claude …`, `claude …`, `gpt …`, `gemini …`, `deepseek …`, `glm …`, `grok …`.
   The token is stripped from the message, that provider answers first, and the
   response sets `mentioned: true` and `mentionToken: "claude"`.
2. **Group mode.** Otherwise, if `groupMode` is true, try providers in order.
3. **Failover.** On `quota` / `rate` / `auth` / `server` / `network` errors, continue
   with the next provider automatically and set `failover: true`.
4. **Correction.** If the reply looks like a refusal/broken answer for a follow-up,
   the next provider in the group is asked to correct it (internal, not surfaced).
5. If no providers are configured → `400 { "error": "no_providers" }`.

## Admin (role = `admin` only, otherwise `403 { "error": "forbidden" }`)

- `GET /api/admin/state` → `{ "siteClosed": false, "signupOpen": true, "users": [...], "stats": {...} }`
- `POST /api/admin/site` body `{ "siteClosed": bool, "signupOpen": bool }` → `200` with state.
- `POST /api/admin/users/:id` body `{ "disabled": bool }` → `200`.
- `DELETE /api/admin/users/:id` → `200` (also deletes their providers and sessions).

When `siteClosed` is true: every request except the admin's own and `GET /api/config`
answers `503 { "error": "site_closed", "message": "الموقع مغلق مؤقتاً" }`, and the UI
shows a closed notice.

## UI requirements

- Arabic, RTL, dark "Claude-like" theme (accent `#d97757`).
- Screens: **login**, **signup**, **closed notice**, **chat**, **settings**, **admin**.
- A brand-new account is EMPTY: the chat shows a friendly empty state with one
  primary action, «أضف مزوّدك الأول». No provider is ever pre-created.
- Settings is a real screen/modal with: account info, provider list (add / edit /
  delete / test / set primary), group-mode toggle, and logout.
- Provider editor: name, format (OpenAI / Anthropic / Gemini), base URL, API key,
  models (id + display name + max tokens), enabled, primary.
- Adding a 7th provider must be blocked in the UI with a clear message
  («الحد الأقصى 6 مزوّدين في هذه المرحلة»).
- Admin sees an extra «الإدارة» tab with the site-closed switch, signup switch,
  the user list, and per-user disable/delete.
- Mobile-first: sidebar becomes a drawer on narrow screens; safe-area insets.
- No frameworks, no build step: plain ES modules / vanilla JS + one stylesheet.
