// verify-packet.js — asserts the magic packet builder in web/packet.js
// produces the exact Wake-on-LAN packet structure:
//   102 bytes = 6 x 0xFF, then the 6-byte MAC repeated 16 times.
// Run: node tools/verify-packet.js
'use strict';

const assert = require('assert');
const WolPacket = require('../web/packet.js');

const MAC = '08-BF-B8-3F-B9-A8'; // Michael's PC, Intel I226-V
const EXPECTED_MAC_BYTES = [0x08, 0xBF, 0xB8, 0x3F, 0xB9, 0xA8];

function checkPacket(macInput) {
  const packet = WolPacket.buildMagicPacket(macInput);
  assert.strictEqual(packet.length, 102, 'packet must be exactly 102 bytes');
  for (let i = 0; i < 6; i++) {
    assert.strictEqual(packet[i], 0xFF, `byte ${i} must be 0xFF`);
  }
  for (let rep = 0; rep < 16; rep++) {
    for (let b = 0; b < 6; b++) {
      assert.strictEqual(
        packet[6 + rep * 6 + b],
        EXPECTED_MAC_BYTES[b],
        `repetition ${rep} byte ${b} must match MAC`
      );
    }
  }
  return packet;
}

// Same packet regardless of the MAC format the user typed.
const reference = checkPacket(MAC);
for (const variant of ['08:BF:B8:3F:B9:A8', '08bfb83fb9a8', '08-BF-b8-3f-B9-a8']) {
  const p = checkPacket(variant);
  assert.deepStrictEqual([...p], [...reference], `format ${variant} must give identical packet`);
}

// Normalization + hex rendering.
assert.strictEqual(WolPacket.normalizeMac('08-bf-b8-3f-b9-a8'), '08:BF:B8:3F:B9:A8');
const hex = WolPacket.packetToHex(reference);
assert.strictEqual(hex.length, 204, 'hex of 102 bytes is 204 chars');
assert.ok(hex.startsWith('ffffffffffff08bfb83fb9a8'), 'hex starts FF x6 then MAC');
assert.strictEqual(WolPacket.packetToSpacedHex(reference).split(' ').length, 102);

// Bad input must throw, not silently build a wrong packet.
for (const bad of ['', '08:BF:B8:3F:B9', 'ZZ:BF:B8:3F:B9:A8:11', 'not-a-mac', null, 42]) {
  assert.throws(() => WolPacket.buildMagicPacket(bad), undefined, `should throw for ${bad}`);
}

console.log('PASS: magic packet is exactly 102 bytes (6 x 0xFF + MAC x16) for 08-BF-B8-3F-B9-A8');
console.log('First 24 bytes:', WolPacket.packetToSpacedHex(reference).split(' ').slice(0, 24).join(' '));
