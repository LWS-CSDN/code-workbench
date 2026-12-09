# Swttch member accounts

Swttch accounts are separate from agent-provider accounts. Sign in through the browser to open Desktop. Email sign-in uses a password; a verification code confirms the email address during registration. Social providers are available when configured on the member API.

Desktop requests a short-lived device code from `https://just-swttch.com`. The user signs in, compares the displayed code, and approves the request. Only the local Node.js service polls for the resulting session. The renderer receives account profiles and entitlements, never session tokens or the private device code.

Sessions are stored in an authenticated encrypted vault under the Desktop data directory. Its key and vault have owner-only permissions. Account switching updates the active member without replacing agent credentials, projects, tabs, settings, or conversations. Logging out removes that member's local session and selects the most recently used remaining account. Expired sessions are removed on status access; another valid account is selected when available.

Entitlements refresh on the next status access after 24 hours since the last successful check. A network failure retains that account's last verified rights; an explicit invalid-session response requires sign-in again. Embedded chat checks the current member through an authenticated loopback callback before new paid operations. Ordinary plugin connections retain their existing license behavior. Older running runtimes that lack member entitlement support must be restarted with the updated runtime.

An existing active Allround plugin license is linked automatically after authentication. Its first connection date and owning member are preserved by the central API. Plugin installation identifiers, license files, settings, and transcripts are read without modification. Desktop benefit names and duration are configured centrally after the commercial policy is finalized.

The same renderer and local service run in Electron and localhost browsers. The member API owns password hashes, email verification, browser sessions, device approval, and license ownership; the Desktop host owns its saved sessions and active account.
