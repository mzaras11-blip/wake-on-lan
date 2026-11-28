// packet.js — Wake-on-LAN magic packet builder.
//
// A magic packet is exactly 102 bytes:
//   - 6 bytes of 0xFF (the "synchronization stream")
//   - the target's 6-byte MAC address, repeated 16 times
//
// This file is pure logic with no DOM access, so it can be unit-tested
// under Node (see tools/verify-packet.js) and loaded by index.html in
// the browser / WKWebView.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WolPacket = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Accepts "08:BF:B8:3F:B9:A8", "08-BF-B8-3F-B9-A8", "08bfb83fb9a8",
  // or mixed case. Returns an array of 6 byte values (0-255).
  // Throws on anything that is not exactly 12 hex digits.
  function parseMac(mac) {
    if (typeof mac !== 'string') {
      throw new Error('MAC address must be text');
    }
    var hex = mac.replace(/[:.\-\s]/g, '');
    if (!/^[0-9a-fA-F]{12}$/.test(hex)) {
      throw new Error('MAC address must be 6 bytes (12 hex digits), e.g. 08:BF:B8:3F:B9:A8');
    }
    var bytes = [];
    for (var i = 0; i < 12; i += 2) {
      bytes.push(parseInt(hex.substr(i, 2), 16));
    }
    return bytes;
  }

  // Canonical display form: "08:BF:B8:3F:B9:A8".
  function normalizeMac(mac) {
    return parseMac(mac).map(function (b) {
      return ('0' + b.toString(16)).slice(-2).toUpperCase();
    }).join(':');
  }

  // Build the 102-byte magic packet for a MAC address.
  // Returns a Uint8Array of length 102.
  function buildMagicPacket(mac) {
    var macBytes = parseMac(mac);
    var packet = new Uint8Array(102);
    for (var i = 0; i < 6; i++) {
      packet[i] = 0xFF;
    }
    for (var r = 0; r < 16; r++) {
      packet.set(macBytes, 6 + r * 6);
    }
    return packet;
  }

  // Continuous lowercase hex string of a packet (204 chars for 102 bytes).
  function packetToHex(packet) {
    return Array.prototype.map.call(packet, function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }

  // Grouped hex for display: "ff ff ff ... 08 bf b8 ..."
  function packetToSpacedHex(packet) {
    return packetToHex(packet).replace(/(..)/g, '$1 ').trim();
  }

  return {
    parseMac: parseMac,
    normalizeMac: normalizeMac,
    buildMagicPacket: buildMagicPacket,
    packetToHex: packetToHex,
    packetToSpacedHex: packetToSpacedHex
  };
});
