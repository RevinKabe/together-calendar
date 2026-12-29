# Together

[Open Together](https://revinkabe.github.io/together-calendar/) in Chrome on each Android phone. The new calendar starts empty. It has no sign-in, cloud database or background polling. The [previous encrypted calendar](https://revinkabe.github.io/together-calendar/legacy.html) remains separate and still requires its original credentials. No entries are automatically copied between versions.

## Use it on two phones

1. Open the app online once on each phone. In the info menu, check for **Ready to use offline**. To install, open Chrome’s ⋮ menu, choose **Install and create shortcut** or **Add to Home screen**, then **Install**. See [Chrome’s instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en).
2. Pick a date and tap **+** for an event. Use **Add a task** for a quick entry or the calendar icon for a due date and notes. Tap any item to edit or delete it.
3. Put both phones on the same trusted Wi-Fi. Open **Sync phones** on both. Choose **Show my code** on the first phone and **Scan a code** on the second. Allow camera and local network access if asked. Use the scanner inside Together.
4. The second phone displays a reply. On the first phone, tap **Scan reply code** and scan it. Wait for **Synced** on both phones. Keep the apps open for automatic updates. To stop, tap the sync status and **Disconnect**.
5. Pair again for each new session. Changes made while apart merge when you reconnect. If you both changed the same item, tap **Review** to choose a version. This also covers a deletion racing with an edit.

Each phone stores its own calendar data. Pairing shares **all** events and tasks with the other phone. Anyone with access to the unlocked app can see your plans. Use normal Chrome browsing and protect your devices. There is no cloud backup. Clearing browser data or losing both copies can permanently remove plans.

The app uses local network WebRTC with QR signaling. It has no internet relay, online pairing service or Bluetooth dependency. If pairing fails, use a network that permits communication between devices, avoid guest Wi-Fi and VPNs, and check Chrome’s camera and local network permissions. Keep both screens awake. Browser suspension or switching networks can end a session.

## Implementation and checks

The files in `site/nearby/`, `site/index.html` and `site/offline.js` implement the app. The service worker caches only the local static shell. Change its cache version when releasing updated assets. Encrypted IndexedDB writes use version checks across tabs. The app exchanges snapshots up to 8 MiB over an ordered WebRTC data channel with bounded frames. Per-item version vectors retain concurrent versions, including deletions, without depending on phone clocks. Acknowledgements follow durable writes. Dates and times are local calendar values.

- Run `node scripts/serve.mjs` and open http://127.0.0.1:4173/ for development.
- Run `node scripts/check-syntax.mjs` and `node --test tests/*.test.mjs` with Node 24. GitHub Actions checks and deploys only `site/` to GitHub Pages.
- Run `node scripts/serve-fixture.mjs` and open http://127.0.0.1:4180/__nearby.html for two independent test databases, QR encoding and decoding, real WebRTC, live edits, disconnect, conflict resolution and reopen. This loopback test uses fictional data and no physical cameras. The test page is excluded from deployment.
- Offline dependencies are bundled from npm with licenses in `site/nearby/vendor/` — qrcode-generator 2.0.4, jsQR 1.4.0, and @fontsource-variable/dm-sans 6.0.1. No runtime package installation is required.

See [security and limitations](SECURITY.md) and [previous app documentation](LEGACY.md).
