#!/usr/bin/env python3
"""lez-chunk CID <-> manifest transaction hash. CIDv1, multicodec 0x300c01 (lez-chunk manifest,
private-use range), multihash sha2-256 (0x12) of the manifest's Borsh PublicTransaction (= the LEZ tx
hash), base58btc with the multibase prefix 'z'.  Usage: cid.py <64-hex hash> | cid.py <z... cid>"""
import sys
A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
CODEC = 0x300c01
def varint(n):
    out = bytearray()
    while True:
        b = n & 0x7f; n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n: return bytes(out)
def b58(b):
    n = int.from_bytes(b, 'big'); s = ''
    while n: n, r = divmod(n, 58); s = A[r] + s
    return '1' * (len(b) - len(b.lstrip(b'\0'))) + s
def unb58(s):
    n = 0
    for c in s: n = n * 58 + A.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, 'big')
    return b'\0' * (len(s) - len(s.lstrip('1'))) + raw
def to_cid(h):
    return 'z' + b58(varint(1) + varint(CODEC) + bytes([0x12, 0x20]) + bytes.fromhex(h))
def from_cid(c):
    assert c[0] == 'z', 'not base58btc'
    b = unb58(c[1:]); pre = varint(1) + varint(CODEC) + bytes([0x12, 0x20])
    assert b.startswith(pre) and len(b) == len(pre) + 32, 'not a lez-chunk CID'
    return b[len(pre):].hex()
a = sys.argv[1]
print(from_cid(a) if a.startswith('z') else to_cid(a))
