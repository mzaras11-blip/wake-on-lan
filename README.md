# Wake on LAN

A small Wake-on-LAN app: save your computers once, then wake any of them
from your phone with one tap while you're on the same Wi-Fi. Built for
Michael first (his PC is the one-tap prefill), made to be shared with
anyone.

No accounts, no ads, no analytics, no microphone, no tracking. Devices
and the wake log live only on the phone. The only network traffic the
app ever creates is the wake signal itself, on the local network.

## How it works

Wake-on-LAN uses a "magic packet": exactly 102 bytes — 6 bytes of 0xFF
followed by the target computer's 6-byte MAC address repeated 16 times —
sent as a UDP broadcast (usually to 192.168.1.255, port 9). The sleeping
computer's network card hears it and powers the machine on, provided the
PC side is set up for it (for Michael's PC: done 2026-11-28 — S3 sleep,
Wake on Magic Packet enabled, magic-packet-only; see
`WAKE-ON-LAN-SETUP.md` in the workspace).

A web page can't send UDP, so the app follows the house formula:
**web core + native shell**.

- The **web core** (`web/`) is the whole UI: device list, add/edit/delete,
  the wake log, and the packet builder. It persists devices and the log
  in `localStorage`.
- The **iOS shell** (`ios/`) is a minimal Swift WKWebView wrapper. When
  the user taps Wake, the web layer posts
  `{mac, broadcast, port}` to `window.webkit.messageHandlers.wol`;
  the shell rebuilds the same 102-byte packet in Swift and sends it via
  `NWConnection` (UDP) once the connection is ready — three copies
  back-to-back, since UDP is fire-and-forget. The shell reports back
  through `window.onWolResult(mac, ok, message)`.
- Opened in a plain browser instead, the web core stays honest: tapping
  Wake builds the packet and shows the device's settings with copy
  buttons for use in any sender app. It never pretends a signal was sent.

## Chrome extension (desktop companion)

`extension/` is a Manifest V3 Chrome extension with the same computer
list and Wake buttons in a toolbar popup (devices and log in
`chrome.storage.local`). A Chrome extension can't send UDP either, so
its Wake button calls a small native messaging helper
(`extension/native-host/wol_host.py`, host name
`com.swishgame.wakeonlan`) that runs on the PC and broadcasts the same
verified packet. The helper is registered per Windows user by
`install-host.ps1` — full steps in `extension/INSTALL.md`.

- Extension ID (fixed by the public key pinned in the manifest):
  `ikgophcpcbckhccdbjempjahdlnegkoo`
- The extension + helper run on the PC, so they wake *other* computers
  while the PC is on; they cannot wake the PC itself while it's
  asleep. The signing private key (`extension-key.pem`, project root)
  is git-ignored and only needed to preserve that ID for a future
  Chrome Web Store packaging.

## Project layout

```
wake-on-lan-app/
├── web/                  Self-contained web core (no server, no external requests)
│   ├── index.html
│   ├── styles.css
│   ├── packet.js         Magic packet builder (pure logic, Node-testable)
│   └── app.js            UI, storage, bridge calls
├── ios/
│   ├── WakeOnLAN.xcodeproj
│   └── WakeOnLAN/
│       ├── WakeOnLANApp.swift   SwiftUI shell + wol bridge + NWConnection sender
│       ├── Info.plist           Bundle com.swishgame.wakeonlan, iOS 17.0 floor
│       ├── PrivacyInfo.xcprivacy
│       └── Assets.xcassets/     AppIcon is a PLACEHOLDER (power glyph) — real art later
├── extension/            Chrome extension (MV3) + Windows native helper
│   ├── manifest.json     Fixed extension ID via pinned public key
│   ├── popup.html / popup.css / popup.js   Device list, Wake buttons, log
│   ├── packet.js         Same verified packet builder as web/
│   ├── icons/            16/32/48/128, resized from the iOS placeholder icon
│   ├── native-host/      wol_host.py + wol_host.bat + install/uninstall .ps1
│   └── INSTALL.md        Helper install + Load unpacked + test steps
├── tools/
│   ├── verify-packet.js  Node test for the packet builder
│   └── verify-wol-host.py  Tests for the extension's Python helper
├── codemagic.yaml        Codemagic pipeline (mirrors Santa Countdown Timer)
└── README.md
```

The Xcode project references `../../web` as a folder reference, so the
web core ships inside the app bundle as `web/` — edit the web files in
one place and both the browser preview and the app pick them up.

## Verify the packet builder

```
node tools/verify-packet.js
```

Asserts the packet for Michael's MAC (08-BF-B8-3F-B9-A8) is exactly
102 bytes — 6×0xFF, then the MAC repeated 16 times — for every accepted
MAC format, and that bad input throws instead of building a wrong packet.

For the Chrome extension's Python helper:

```
python3 tools/verify-wol-host.py
```

Checks the packet path (exact 102-byte packet, SO_BROADCAST, 3 copies,
correct destination — via a recording socket stand-in, since the dev
sandbox blocks outbound UDP) and the native messaging protocol path
(ping reply, bad-input error reply, clean exit) against the real host
process.

The Swift side cannot be compiled on the Linux dev box; the first real
compile check is the Codemagic **iOS Unsigned (demo)** workflow.

## Remaining gates, in order

1. **App Store Connect app record** — create the app record for bundle ID
   `com.swishgame.wakeonlan`. Needs Michael present; **warn him before
   any Apple sign-in** (his standing rule — an unannounced Apple prompt
   on his phone is a known pain point).
2. **Codemagic hookup + first build** — add repo `mzaras11-blip/wake-on-lan`
   as a Codemagic app (the team integration `swish-asc-key` and the
   `certificate_credentials` group already exist from the other apps).
   Run the unsigned workflow first as a compile check, then the signed
   iOS Workflow to push a build to TestFlight.
3. **TestFlight install** — Michael installs the build on his iPhone and
   grants the Local Network permission prompt
   (`NSLocalNetworkUsageDescription` is already in Info.plist).
4. **Live extender wake test** — the real end-to-end gate: PC asleep
   (S3) → tap Wake in the app on home Wi-Fi → PC wakes and answers SSH.
   Michael's PC hangs off a Wi-Fi range extender in bridge mode, which
   may or may not pass the broadcast packet — this test is what settles
   it. If the packet doesn't arrive, the next suspects are (a) the
   extender dropping broadcast traffic, and (b) iOS requiring Apple's
   multicast entitlement (`com.apple.developer.networking.multicast`)
   for broadcast sends — request it from Apple if the test points there.
