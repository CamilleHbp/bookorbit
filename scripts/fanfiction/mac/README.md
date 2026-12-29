# ScribbleHub on macOS

This optional worker requires Docker Desktop, Zen, Python 3.13 and uv. Use a single BookOrbit server process. One device is paired with one library maintainer. Only enabled updates for that maintainer and library qualify.

Run `python3 install.py https://books.example.org USER_ID LIBRARY_ID TOKEN_VERSION` with the account's current numeric token version. Copy only the generated `~/Library/Application Support/BookOrbit/ScribbleHub/scribble-device.json` into the server's private application data directory. Restrict it to the BookOrbit service account with mode 0600. The Mac's `pair` file is a secret and must stay on the Mac.

Add `--reuse-flaresolverr` to reuse the existing pinned, loopback-only `flaresolverr` container on the default bridge. The worker starts it if needed and stops it after each batch, including when it was already running. Remove the installation’s `existing-container` file to return to a private browser.

Run the same installer with `--enable` to register the login agent. Sign in to ScribbleHub in your usual Zen profile. BookOrbit never needs your browser password or cookies. A previous Brave installation may have saved a session in Keychain under `BookOrbit ScribbleHub`. The Zen worker does not use it.

## Connect Zen

1. Open `about:debugging#/runtime/this-firefox` in Zen. Choose **Load Temporary Add-on** and select `~/Library/Application Support/BookOrbit/ScribbleHub/Zen/manifest.json`. Repeat after restarting Zen.
2. Open **Sign in.command** in the installation directory if you need to sign in. Click **BookOrbit ScribbleHub** in Zen’s extensions menu to resume pending work.
3. Leave the update tab open while the extension reads the requested story pages. If the site requires verification, complete it yourself and click the extension again.

The extension reads story metadata, chapter lists, statistics and chapter text on www.scribblehub.com. It sends these to the local worker for your paired BookOrbit server. It pauses before claiming an update if it cannot confirm sign-in.

While logged in, the Mac checks once per minute. Eligible jobs are browser verification failures or scheduled retries after three transient failures. Signed-in jobs use Zen. Public jobs without a website connection use Docker Desktop and FlareSolverr. The agent starts Docker Desktop if needed and removes its own containers when finished. It leaves existing Docker sessions running. A forced exit is cleaned up on the next check. See `status.log` in the installation directory for failures.

To stop the agent, run `launchctl bootout gui/$(id -u)/studio.bookorbit.scribble`. Remove its plist from `~/Library/LaunchAgents` to keep it disabled after login. Delete the pairing record on the server to revoke access. A change to the user's token version also invalidates the pairing.
