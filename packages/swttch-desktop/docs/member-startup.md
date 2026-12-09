# Account startup

Swttch starts with a logo-only splash. It checks saved member sessions and loads device settings while the logo shimmers. Both initialization and a minimum two-second display must finish before the next screen appears. The splash runs once per renderer mount, not when adding, switching, or removing accounts. An initialization error reveals recovery controls after the minimum delay.

A valid saved session goes directly to the workspace. Otherwise the local React frontend displays email/password sign-in, signup, email verification, and password-reset requests. Google/GitHub authentication uses the existing browser device flow. Reset links open the central password-reset page; the user returns to the app to sign in.

The local Node service forwards only allowlisted email authentication actions to the central HTTPS API. Session creation, password hashing, email verification, delivery, and rate limits stay on the central service. Local mutations require the existing client session and CSRF token. Passwords and verification codes are not persisted locally. Successful email and browser sign-ins share profile validation, entitlement checks, license linking, and the encrypted local session vault; the renderer never receives the central session token.

Only the successful post-sign-in link result mentions a former JetBrains Allround license. Other account surfaces assume new users.

The exit moves the central logo to the measured form-header logo position while fading the canvas. The destination logo stays hidden until the shared-element flight completes. Reduced-motion preferences replace spatial motion with a short fade. The shimmer pauses while the document is hidden.

The right pane presents three explicitly labeled example reviews in an automatic carousel; its selected slide persists across sign-in, signup, and verification screens.

## Verification

Behavior tests cover the two-second minimum, slow initialization, saved-session bypass, new-user copy, post-login license notices, central password-session storage, verification gating, action allowlisting, and local CSRF enforcement. UI review covers the splash, automatic sign-in reveal, signup, and recovery navigation. Production password signup requires a real email verification flow and is not established by the isolated fixture.


### Account entry greeting and review panel

The sign-in heading follows local morning/day/evening/night and account-add context. Signup, verification and password recovery retain action-specific titles. The right column uses large sample quotes, fictional portrait avatars and names and a visible “Example review” label, separated from the form by a thin rule. These are illustrative copy, not attributed customer endorsements. Three slides rotate every seven seconds; hover, keyboard focus, hidden documents, narrow screens and reduced motion suspend autoplay. Previous/next and pause controls remain available. The shared splash-to-brand logo transition is unchanged.

Account forms place recovery beside the password label, password visibility controls inside each field, a localized signup sentence below sign-in, and subdued legal consent copy at the bottom of the form column. Review dot indicators are omitted; slide content and fictional reviewer roles/names are localized.

Social sign-in wait names the selected provider and offers reopening/cancelling. The device request code stays an internal protocol value; neither app nor browser asks the user to compare codes. The browser still requires an explicit continue action for the displayed signed-in account before approving the request. OAuth errors return to the same login/device URL with localized recovery guidance.

The browser connection card offers approve and deny, with only “Logged in as {email}” below it. Verified new-signup sessions can receive a quiet email-license match notice; existing sign-ins do not. Approval atomically links eligible Allround licenses and consumes the signup proof. Denial terminates the device request; the app discards its pending request and returns to sign-in with a localized explanation. Plugin-only license notices do not grant app benefits.
