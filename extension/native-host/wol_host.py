#!/usr/bin/env python3
"""wol_host.py — Wake on LAN native messaging host for Chrome.

Chrome talks to this script over stdin/stdout using the native
messaging protocol: each message is a 4-byte little-endian length
prefix followed by that many bytes of UTF-8 JSON.

Messages in:
  {"ping": true}                          -> {"ok": true, "pong": true, ...}
  {"mac": "...", "broadcast": "...", "port": 9}
                                          -> builds the 102-byte magic
                                             packet (6 x 0xFF, then the
                                             MAC repeated 16 times) and
                                             sends 3 copies by UDP
                                             broadcast, then replies
                                             {"ok": true, "sent": 306}
  anything invalid                        -> {"ok": false, "error": "..."}

Only protocol bytes are ever written to stdout; diagnostics go to
stderr so they can never corrupt the message stream.
"""

import json
import os
import socket
import struct
import sys

HOST_VERSION = "1.0.0"
PACKET_COPIES = 3


def parse_mac(mac):
    """Return the 6 MAC bytes. Raises ValueError on bad input.

    Mirrors web/packet.js parseMac: strips ':', '-', '.', and spaces,
    then requires exactly 12 hex digits.
    """
    if not isinstance(mac, str):
        raise ValueError("MAC address must be text")
    hex_digits = mac
    for ch in (":", "-", ".", " "):
        hex_digits = hex_digits.replace(ch, "")
    if len(hex_digits) != 12:
        raise ValueError(
            "MAC address must be 6 bytes (12 hex digits), e.g. 08:BF:B8:3F:B9:A8"
        )
    try:
        return bytes.fromhex(hex_digits)
    except ValueError:
        raise ValueError(
            "MAC address must be 6 bytes (12 hex digits), e.g. 08:BF:B8:3F:B9:A8"
        )


def build_magic_packet(mac):
    """The verified 102-byte magic packet: 6 x 0xFF + MAC x 16."""
    mac_bytes = parse_mac(mac)
    packet = b"\xff" * 6 + mac_bytes * 16
    assert len(packet) == 102
    return packet


def send_wake(mac, broadcast, port):
    """Broadcast the magic packet PACKET_COPIES times. Returns bytes sent."""
    packet = build_magic_packet(mac)
    if not isinstance(broadcast, str) or not broadcast:
        raise ValueError("Broadcast address is required")
    # Validate it is a dotted IPv4 address so a typo fails loudly here
    # instead of as a confusing socket error.
    parts = broadcast.split(".")
    if len(parts) != 4 or any(
        not p.isdigit() or not 0 <= int(p) <= 255 for p in parts
    ):
        raise ValueError("Broadcast address must look like 192.168.1.255")
    port = int(port)
    if not 1 <= port <= 65535:
        raise ValueError("Port must be between 1 and 65535")

    sent = 0
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for _ in range(PACKET_COPIES):
            sent += sock.sendto(packet, (broadcast, port))
    finally:
        sock.close()
    return sent


def handle_message(message):
    if not isinstance(message, dict):
        return {"ok": False, "error": "Message must be a JSON object"}
    if message.get("ping"):
        return {"ok": True, "pong": True, "host": "wol_host", "version": HOST_VERSION}
    try:
        sent = send_wake(
            message.get("mac"),
            message.get("broadcast"),
            message.get("port", 9),
        )
        return {"ok": True, "sent": sent}
    except Exception as exc:  # report, never crash the protocol loop
        return {"ok": False, "error": str(exc)}


def read_message(stream):
    """Read one length-prefixed message. Returns None on EOF."""
    header = stream.read(4)
    if not header or len(header) < 4:
        return None
    (length,) = struct.unpack("<I", header)
    body = stream.read(length)
    if len(body) < length:
        return None
    return json.loads(body.decode("utf-8"))


def write_message(stream, message):
    body = json.dumps(message).encode("utf-8")
    stream.write(struct.pack("<I", len(body)))
    stream.write(body)
    stream.flush()


def main():
    # Windows pipes default to text mode, which would corrupt the
    # binary length prefixes — force binary on both streams.
    if sys.platform == "win32":
        import msvcrt

        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)

    stdin = sys.stdin.buffer
    stdout = sys.stdout.buffer
    while True:
        try:
            message = read_message(stdin)
        except Exception as exc:
            print("wol_host: unreadable message: %s" % exc, file=sys.stderr)
            return 1
        if message is None:
            return 0  # Chrome closed the pipe — normal exit.
        write_message(stdout, handle_message(message))


if __name__ == "__main__":
    sys.exit(main())
