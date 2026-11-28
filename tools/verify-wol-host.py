#!/usr/bin/env python3
"""verify-wol-host.py — tests for extension/native-host/wol_host.py.

Two layers:

  A. Packet path (in-process, fake socket): wol_host.send_wake is run
     with a recording stand-in for socket.socket. Checks the magic
     packet is exactly 102 bytes (6 x 0xFF, then the MAC repeated 16
     times), that SO_BROADCAST is set, that 3 copies go to the
     requested broadcast:port, and that the byte count is 306.

  B. Protocol path (subprocess): the host is spawned and spoken to in
     Chrome's native messaging format (4-byte little-endian length
     prefix + JSON). Checks the ping reply, that a bad MAC gets an
     {"ok": false, ...} reply instead of a crash, and that the host
     exits cleanly (code 0) when stdin closes.

Note: this dev sandbox blocks all outbound UDP (sendto returns
EPERM even to 127.0.0.1), so an actual over-the-wire datagram cannot
be exercised here — layer A verifies everything up to the send call
itself. On Windows the identical code path transmits for real.

Run: python3 tools/verify-wol-host.py
"""

import importlib.util
import json
import os
import socket
import struct
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = os.path.join(HERE, "..", "extension", "native-host", "wol_host.py")

MICHAELS_MAC = "08:BF:B8:3F:B9:A8"
EXPECTED_PACKET = b"\xff" * 6 + bytes.fromhex("08bfb83fb9a8") * 16


def load_host():
    spec = importlib.util.spec_from_file_location("wol_host", HOST)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeSocket:
    instances = []

    def __init__(self, family, sock_type):
        self.family = family
        self.sock_type = sock_type
        self.options = []
        self.sent = []
        self.closed = False
        FakeSocket.instances.append(self)

    def setsockopt(self, level, optname, value):
        self.options.append((level, optname, value))

    def sendto(self, data, address):
        self.sent.append((bytes(data), address))
        return len(data)

    def close(self):
        self.closed = True


def test_packet_path():
    host = load_host()
    real_socket = socket.socket
    socket.socket = FakeSocket
    try:
        sent = host.send_wake(MICHAELS_MAC, "192.168.1.255", 9)
    finally:
        socket.socket = real_socket

    assert len(FakeSocket.instances) == 1
    fake = FakeSocket.instances[0]
    assert (socket.SOL_SOCKET, socket.SO_BROADCAST, 1) in fake.options, fake.options
    assert sent == 3 * 102, sent
    assert len(fake.sent) == 3, fake.sent
    for data, address in fake.sent:
        assert data == EXPECTED_PACKET, "packet bytes mismatch"
        assert len(data) == 102
        assert address == ("192.168.1.255", 9), address
    assert fake.closed
    print("PASS packet path -> SO_BROADCAST set, 3 copies of the exact")
    print("     102-byte packet (ff*6 + 08:bf:b8:3f:b9:a8 *16) to 192.168.1.255:9,")
    print("     send_wake reported 306 bytes")

    # MAC format variants all build the same packet.
    for variant in ("08-bf-b8-3f-b9-a8", "08bfb83fb9a8", "08.BF.B8.3F.B9.A8"):
        assert host.build_magic_packet(variant) == EXPECTED_PACKET, variant
    print("PASS MAC variants (dash / bare / dotted) build the identical packet")


def send_msg(proc, message):
    body = json.dumps(message).encode("utf-8")
    proc.stdin.write(struct.pack("<I", len(body)) + body)
    proc.stdin.flush()


def read_msg(proc):
    header = proc.stdout.read(4)
    assert len(header) == 4, "no reply header from host"
    (length,) = struct.unpack("<I", header)
    body = proc.stdout.read(length)
    assert len(body) == length, "short reply body from host"
    return json.loads(body.decode("utf-8"))


def test_protocol_path():
    proc = subprocess.Popen(
        [sys.executable, HOST],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    try:
        send_msg(proc, {"ping": True})
        reply = read_msg(proc)
        assert reply.get("ok") is True and reply.get("pong") is True, reply
        print("PASS ping ->", reply)

        send_msg(proc, {"mac": "not-a-mac", "broadcast": "192.168.1.255", "port": 9})
        reply = read_msg(proc)
        assert reply.get("ok") is False and reply.get("error"), reply
        print("PASS bad MAC ->", reply)

        proc.stdin.close()
        code = proc.wait(timeout=5)
        assert code == 0, "host exit code %r" % code
        print("PASS clean exit on EOF")
    finally:
        if proc.poll() is None:
            proc.kill()


def main():
    assert len(EXPECTED_PACKET) == 102
    test_packet_path()
    test_protocol_path()
    print("ALL CHECKS PASSED")


if __name__ == "__main__":
    main()
