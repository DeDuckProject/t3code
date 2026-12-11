# Wrist MVP

Wrist is an unofficial Apple Watch companion for T3 Code. This checkout builds an iPhone app named **Wrist Lab**, with its own icon, URL scheme, bundle identifier, settings, and pairing. It can coexist with the official T3 Code app. Both apps can act on the same server and threads.

The MVP shows the 20 most recently updated, non-archived threads in the phone's loaded thread list, their status, and the last fetched assistant response. You can dictate or type a reply using the watch's system text input, review it, and send it using the thread's existing permissions. Replies queue after an active turn. Approvals and structured questions remain on the phone.

The phone supplies authentication and server access. Pair Wrist Lab with your existing environment through its connection screen. T3 Connect is optional and is disabled in a fresh checkout; direct pairing works without configuring T3's hosted account services. No server or desktop changes are required.

## Current verification

The eight TypeScript protocol/adapter tests, four Swift protocol checks, mobile type checking, and iPhone/watchOS native builds pass with Xcode 26.6. Both apps launched in a paired iPhone 17 / SE 3 (44mm) simulator pair, and Watch refresh received an empty snapshot from the running phone app. Startup, setup instructions, unavailable-phone feedback, cached thread/response reading, disabled offline replies, recovery of a pending reply whose thread left the recent list, and scrolling through a full reply preview were checked. Temporary simulator fixtures were removed afterward.

A signed Release build of Wrist Lab was installed on an iPhone 13 running iOS 27.2.1, and its home screen opened after trusting the Personal Team. The embedded Watch app appeared in the iPhone’s Watch app, but installation on the SE 3 running watchOS 27.2.1 failed with `0xe8008015`: its development provisioning profile included the iPhone and omitted the Watch. Xcode 26.6 did not discover the physical Watch; selecting the connected iPhone explicitly for a rebuild did not repair the profile. Continue physical Watch pairing and provisioning with a compatible newer Xcode/macOS toolchain. Verify that the final Watch profile includes the actual Watch UDID before reinstalling.

Pairing the phone app with a real environment, sending a reply through the complete server connection, physical Watch launch, dictation, and background connectivity still need device verification. Protocol/adapter tests cover reply dispatch, permissions and retry identity, but do not replace those checks.

## Install on your iPhone and Apple Watch

1. Install full Xcode from Apple and its iOS/watchOS platform support. Open Xcode once to finish setup. Select it under **Xcode → Settings → Locations → Command Line Tools**. Check available disk space before installing additional runtimes.
2. Add your Apple Account under **Xcode → Settings → Apple Accounts**. An old paid membership is unlikely to be current; begin with the free Personal Team. Free provisioning lasts seven days, after which you rebuild and reinstall.
3. Install the repository's Vite+ toolchain and dependencies, following the root development guide. Run subsequent commands from `apps/mobile`.
4. Optionally put these values in the repository-root `.env.local` (never commit it):

   ```dotenv
   WRIST_BUNDLE_ID=dev.iftach.wristlab
   # Optional: your ten-character Apple team ID, visible in Xcode.
   # WRIST_APPLE_TEAM_ID=YOURTEAMID
   ```

   Choose another unique identifier if Apple says this one is unavailable. The script defaults to the identifier above. It enables the reduced-capability Personal Team build and disables upstream OTA updates. Push notifications, widgets, share extensions, associated domains, and native Apple sign-in are omitted. A Watch Connectivity companion does not require those capabilities.

5. Generate both native targets:

   ```sh
   vp run watch:prepare
   ```

6. Connect and trust your iPhone, which should already be paired to the watch. Enable Developer Mode on **both devices** when Xcode requests it. Select your Personal Team for **both WristLab and Wrist** under **Signing & Capabilities**, with automatic signing enabled.
7. Build and install the phone app:

   ```sh
   vp run watch:ios
   ```

   For a self-contained phone build that works without Metro:

   ```sh
   vp run watch:release
   ```

   The commands update the native project incrementally and install CocoaPods dependencies through Expo. After this, open `ios/WristLab.xcworkspace` in Xcode. Keep your team ID in `.env.local` so future prebuilds preserve it. `watch:prepare` performs a clean regeneration when needed.

8. In Xcode select the **Wrist** scheme and your physical Apple Watch, then Run. If the companion was already installed with the iPhone app, Run attaches to that installation. The official T3 Code app remains separate.
9. Open **Wrist Lab** on your phone, pair it with your environment, and open **Wrist** on your watch. Refresh, open a test thread, read the response, and send a short reply. Check that it appears exactly once in the same thread on desktop.

For fast phone iteration, use `vp run watch:metro`. The Watch Swift code needs a native rebuild when changed. `watch:prepare` regenerates `ios/` from these sources; edit the files under `watch/` and the config plugin, rather than the generated copy.

For simulator testing, use a paired iPhone/Apple Watch simulator combination in Xcode. Install and run WristLab and Wrist in that pair. No Apple Developer membership is needed for the simulators. Leave simulator code signing enabled: Xcode uses local signing and embeds a simulated application identifier needed for the phone's keychain. `CODE_SIGNING_ALLOWED=NO` is useful for checking unsigned device compilation, but omits that simulator setup.

## Connectivity and delivery

- Watch Connectivity carries a small thread snapshot and fetches full response previews on demand. No credentials are sent to or stored on the watch.
- Cached thread status and last fetched responses remain readable when the phone is unavailable. The sync age is shown. This MVP does not promise live background updates; if a request fails, open Wrist Lab on the phone and retry.
- The watch saves a pending reply before sending it. A manual retry reuses its request ID, message ID, timestamp, and text; the server command ID provides idempotency even if the phone restarts. There is no automatic replay of writes.
- A timeout means delivery is **unconfirmed**. Check the thread on the phone before retrying or discarding the pending reply. A discarded reply may already have reached the server.
- **Review pending reply** stays available from the thread list even when the original thread falls outside the recent list. You can inspect or discard it while offline; retrying requires the thread to be available with permission to reply.
- The phone checks environment identity, connection state, and current session permission before dispatch. Replies cannot approve tools, change permissions, switch providers, or start new threads.
- Thread titles and up to 6,000 characters of each fetched response are cached in the watch app's local storage. Removing an environment clears those entries on the next successful snapshot sync. Uninstall Wrist to remove its local data.

## Checks

From `apps/mobile`:

```sh
vp test run src/features/watch --project unit
vp run typecheck
vp run watch:prepare
cd watch
swift run WristProtocolChecks
```

After Xcode installation, also build both schemes and test the flow on the SE 3. Check offline reading, permission removal, phone suspension, an interrupted send followed by a retry, and coexistence with the official iPhone app. Those platform behaviors cannot be validated by the protocol tests alone.
