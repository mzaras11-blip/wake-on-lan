# Wake on LAN — Chrome extension install

The Chrome extension is the desktop companion to the Wake on LAN app.
It has the same computer list and Wake buttons as the phone/web
version, in a toolbar popup.

**How it works:** a Chrome extension can't send the network signal
that wakes a computer (a UDP "magic packet") by itself. So the
extension talks to a tiny helper program on this PC
(`native-host/wol_host.py`), and the helper sends the signal. Both
parts are in this folder and both need a one-time setup below.

**What it can and can't do — honestly:** the extension and the helper
run on this PC, so they can wake *other* computers while this PC is
on. They **cannot** wake this PC while it's asleep — nothing running
on a sleeping PC can. To wake this PC, use the phone app from the
same Wi-Fi.

- Extension ID (fixed): `ikgophcpcbckhccdbjempjahdlnegkoo`
- Native helper name: `com.swishgame.wakeonlan`

## Step 1 — Install the helper (one command)

Open PowerShell in this project's `extension\native-host` folder and
run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-host.ps1
```

That writes the helper's Chrome registration file
(`com.swishgame.wakeonlan.json`, generated — not in git) and points
Chrome at it under your Windows user account. No admin rights needed.
The helper runs on Python: it tries the `py` launcher, then `python`,
then the Alpaca environment's Python at
`%USERPROFILE%\alpaca_env\Scripts\python.exe`.

To remove it later, run `uninstall-host.ps1` the same way.

## Step 2 — Load the extension in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked**.
4. Pick this `extension` folder (the one containing `manifest.json`).
5. The extension appears as **Wake on LAN** with the ID above. Pin it
   to the toolbar if you like.

Because the extension's public key is pinned in its manifest, it
always loads with that same ID, which is what the helper's
registration expects.

## Step 3 — Test it

1. Click the Wake on LAN toolbar icon.
2. The banner at the top should say **"Helper connected — Wake
   buttons send for real."** If it instead says the helper wasn't
   found, re-run Step 1 (and make sure you loaded *this* extension
   folder, so the ID matches).
3. If the list is empty, click **Add Michael's PC** — it's prefilled
   with MAC `08:BF:B8:3F:B9:A8`, broadcast `192.168.1.255`, port `9`.
4. Put the target computer to sleep, then click its round power
   button. The helper sends the magic packet (3 copies, 306 bytes)
   and the popup confirms "Wake signal sent"; the attempt is recorded
   in the Wake log.

## Notes

- **Private key:** `extension-key.pem` in the project root signs the
  extension's identity. It's kept out of git on purpose. You don't
  need it for everyday use — it's only needed to preserve this exact
  extension ID if the extension is ever packaged for the Chrome Web
  Store. Keep the file somewhere safe; if it's lost, a new key means
  a new ID, and `install-host.ps1` and the manifest would need the
  new values.
- Device list and wake log are stored in Chrome's local extension
  storage on this PC only. No accounts, no tracking, nothing is sent
  anywhere except the wake signal on your own network.
- Verified before shipping: the helper's packet code is unit-tested
  (`tools/verify-wol-host.py` — exact 102-byte packet, 3 copies,
  broadcast flag set) and the extension's packet builder passes
  `tools/verify-packet.js`. The extension itself was not loaded into
  Chrome by the developer (no Chrome on the build machine) — the
  Step 3 test above is the first live run.
