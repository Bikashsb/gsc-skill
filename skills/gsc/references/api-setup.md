# API mode setup (once, free)

## Quick connect (shared app)

If `status` shows `sharedApp: true`, only run `node <skill folder>/scripts/gsc.mjs auth login`.
Sign in, and if "Google hasn't verified this app" appears, choose Advanced and continue, then Allow.
Google limits an unverified app to 100 users. If sign-in is refused for that reason, create your own app ID below.
To go back to the shared app later: `auth login --shared`.

## Your own app ID

If you can control the user's browser, offer to guide or do the clicks; the user signs in and accepts any terms themselves.
Google renames these screens occasionally; follow the closest label.

1. Open https://console.cloud.google.com/ and create a project, e.g. `gsc-skill`.
2. Enable the API: https://console.cloud.google.com/apis/library/searchconsole.googleapis.com > **Enable**.
3. Open **Google Auth Platform** (https://console.cloud.google.com/auth/overview) > **Get started**. Enter an app name and your email.
4. Audience:
   - Google Workspace account that owns the Search Console access: **Internal**.
   - Otherwise: **External**, then on the Audience page press **Publish app** so the status is "In production".
     In "Testing" status the login expires every 7 days.
     For your own use you can continue past the "Google hasn't verified this app" screen (Advanced > Go to app).
5. **Clients** > **Create client** > Application type **Desktop app** > Create > **Download JSON**.
6. Connect:

```bash
node <skill folder>/scripts/gsc.mjs auth login --client ~/Downloads/client_secret_XXXX.json
```

A browser tab opens. Choose the Google account that has the property, tick Search Console access, and approve.
The command waits up to 5 minutes, so run it where it can stay open. It prints the URL if no tab opens.
The browser must be on the same computer as the command (for a remote server, forward the printed local port).

Credentials are copied to `~/.gsc-skill/` (owner-only permissions). The downloaded JSON can then be deleted.
Access is read-only. Disconnect with `auth logout`.

## Problems

| Message | Fix |
|---|---|
| `access_denied` | External app still in Testing: publish it, or add the account as a test user. |
| 403 "API has not been used" | Step 2, in the same project as the client. Wait a few minutes. |
| 403 no permission | Wrong Google account or wrong property string. Run `sites`. |
| `invalid_grant` | Login expired or revoked. Run `auth login` again. |
