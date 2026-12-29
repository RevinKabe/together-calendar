# Together

[Download Together for Android](https://revinkabe.github.io/together-calendar/together.apk) for automatic sync, or [open the browser calendar](https://revinkabe.github.io/together-calendar/) for manual sync. Both work offline with no login or cloud database. Each installation starts with a separate calendar. The [previous cloud calendar](https://revinkabe.github.io/together-calendar/legacy.html) remains separate and requires its original credentials.

## Pair two Android phones once

1. Install the same signed APK on both phones running Android 10 or later with an up-to-date Android System WebView. Use the download link above or **Settings → Download Together for Android** on the website. Opening a Chrome home-screen shortcut still runs the browser version.
2. Connect both phones to the same trusted Wi-Fi. Open **Sync phones** in both apps. Tap **Show my code** on the first phone and **Scan a code** on the other. Scan the first screen once using Together. Allow camera access for the scan and notifications for the sync status.
3. Wait for **Synced** on both. All events and tasks are shared. Offline changes merge when the phones meet on Wi-Fi. If you both change the same item, use **Review** to choose a version.
4. Tap the sync status for **Pause sync**, **Resume sync** or **Forget phone**. Pausing keeps the pairing. Forgetting removes this device's pairing and keeps its plans. To start over, forget the pairing on both phones and scan once again.

The Android foreground service monitors Wi-Fi while the calendar is in the background. It attempts to resume after a reboot and first unlock. If Android stops or restricts it, open Together again. Guest Wi-Fi, device isolation, IPv6-only networks and some power-saving modes can block or delay sync. Use Wi-Fi with local IPv4 connectivity between devices.

Tap the sliders icon for **Settings → Appearance**. **System**, **Light** and **Dark** are remembered separately on each device. Pick a date and tap **+** for an event. Type in **Add a task** for a quick entry or tap the calendar icon for a due date and notes. Tap an existing item to edit it.

## Bring existing browser plans into the Android app

First sync the two browser copies if both contain edits. On one phone open the **Android app → Settings → Copy plans from a browser**. On the other open the **browser calendar → Sync phones**. Show the code in the Android app, scan it in the browser, then scan the browser's reply with the app. This one-time transfer merges both calendars in both directions. Wait for saving to finish, close the transfer, and pair the two Android apps as above. Verify the plans on both phones before clearing any data. This does not import from the older cloud calendar.

## Browser-only use

1. Open the app online once on each phone. In Settings, check for **Ready to use offline**. To install, open Chrome’s ⋮ menu, choose **Install and create shortcut** or **Add to Home screen**, then **Install**. See [Chrome’s instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en).
2. Pick a date and tap **+** for an event. Use **Add a task** for a quick entry or the calendar icon for a due date and notes. Tap any item to edit or delete it.
3. Put both phones on the same trusted Wi-Fi. Open **Sync phones** on both. Choose **Show my code** on the first phone and **Scan a code** on the second. Allow camera and local network access if asked. Use the scanner inside Together.
4. The second phone displays a reply. On the first phone, tap **Scan reply code** and scan it. Wait for **Synced** on both phones. Keep the apps open for automatic updates. To stop, tap the sync status and **Disconnect**.
5. Pair again for each new session. Changes made while apart merge when you reconnect. If you both changed the same item, tap **Review** to choose a version. This also covers a deletion racing with an edit.

Each phone stores its own calendar data. Pairing shares **all** events and tasks with the other phone. Anyone with access to the unlocked app can see your plans. Use normal Chrome browsing and protect your devices. There is no cloud backup. Clearing browser data or losing both copies can permanently remove plans.

The browser uses local WebRTC with QR signaling. It has no internet relay, online pairing service or Bluetooth dependency. If pairing fails, use a network that permits communication between devices, avoid guest Wi-Fi and VPNs, and check Chrome’s camera and local network permissions. Keep both screens awake. Browser suspension or switching networks can end a session.

## Implementation and checks

The Android source is under `android/`. The APK embeds the local calendar interface and uses Android Keystore, network service discovery and a Wi-Fi foreground service. The browser has separate storage. No user records are bundled. Android update builds must use the same signing identity. The release signer SHA-256 fingerprint is `b317782c6c424625ec2090025cf2a3570bd31bd247ce4b36e82adb77c0f500f5`.

- On Windows use PowerShell 7, a JDK, Android SDK Platform 36 and build-tools 36. Set `TOGETHER_PLATFORM` to the full path of android.jar and `TOGETHER_BUILD_TOOLS` to the build-tools directory. For a first independent build, run `pwsh -File android/build.ps1 -CreateKey`. Keep the signing identity and its Windows-protected password private. For updates run `pwsh -File android/build.ps1`. Copy only the verified `android/build/Together.apk` to `site/together.apk`.
- Use `-Tests` to build a separate instrumentation APK. Use only disposable emulators with shared Wi-Fi. Install both APKs on each. With ADB under `.tools/sdk/platform-tools` and emulator ports 5582 and 5584, run `pwsh -File android/test-pair.ps1` with each of `new`, `network`, `rediscover`, `return` in order. The tests use fictional records and pass the initial QR contents directly between test processes. They exercise an offline edit in the background, address rediscovery, pause, resume and forgetting. The network test temporarily disables Wi-Fi on the second emulator. Camera focus and manufacturer-specific power policies require real phones.

The files in `site/nearby/`, `site/index.html` and `site/offline.js` implement the app. The service worker caches only the local static shell. Change its cache version when releasing updated assets. Encrypted IndexedDB writes use version checks across tabs. The app exchanges snapshots up to 8 MiB over an ordered WebRTC data channel with bounded frames. Per-item version vectors retain concurrent versions, including deletions, without depending on phone clocks. Acknowledgements follow durable writes. Dates and times are local calendar values.

- Run `node scripts/serve.mjs` and open http://127.0.0.1:4173/ for development.
- Run `node scripts/check-syntax.mjs` and `node --test tests/*.test.mjs` with Node 24. GitHub Actions checks and deploys only `site/` to GitHub Pages.
- Run `node scripts/serve-fixture.mjs` and open http://127.0.0.1:4180/__nearby.html for two independent test databases, QR encoding and decoding, real WebRTC, live edits, disconnect, conflict resolution and reopen. This loopback test uses fictional data and no physical cameras. The test page is excluded from deployment.
- Offline dependencies are bundled from npm with licenses in `site/nearby/vendor/` — qrcode-generator 2.0.4, jsQR 1.4.0, and @fontsource-variable/dm-sans 6.0.1. No runtime package installation is required.

See [security and limitations](SECURITY.md) and [previous app documentation](LEGACY.md).
