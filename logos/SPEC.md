# lez-chunk format, versions 1 and 2

A file is stored in LEZ public transactions sent to the lez-chunk program. Nothing is written
to account state: the program checks each call and keeps no state, so the bytes live only in
the transactions, which every LEZ node keeps and `getTransaction` / `getBlock` return.

Anyone holding the file can recompute every value below and check it against the chain.

## Pieces

- The file must not be empty.
- Piece size `P`: 1 ≤ P ≤ 65,536 (default 65,536). Pieces are the file's raw bytes cut every
  `P` bytes; the last piece may be shorter. No encoding (no base64).
- At most 4,096 pieces.

## Hashes (SHA-256)

- leaf(i) = SHA-256( "lez-chunk/leaf/v1" ‖ u32 little-endian i ‖ piece i )
- node(a, b) = SHA-256( "lez-chunk/node/v1" ‖ a ‖ b )
- root: pair the leaves left to right into nodes, level by level; an odd last node goes up
  unchanged. One leaf: the root is that leaf.
- file_sha256 = SHA-256( whole file ).

The index is inside each leaf, so a piece in the wrong place changes the root, and a missing
piece makes the count or the root wrong.

## Transactions

Each is a public LEZ transaction whose root call goes to the lez-chunk program with a
Borsh-encoded `Instruction`:

- `Piece { root: [u8;32], index: u32, total: u32, data: Vec<u8> }`, one per piece, any order.
- `Manifest { version: 1, root, total_size: u64, piece_size: u32, total: u32,
  file_sha256: [u8;32], filename: String (≤ 256 bytes), mime: String (≤ 128 bytes),
  piece_txs: Vec<[u8;32]> }`, sent last, listing the piece transaction hashes in index order.

The manifest's transaction hash is the file's handle.

## Reading

1. Fetch the manifest transaction; check it was sent to the lez-chunk program and decodes.
2. Fetch each piece transaction in `piece_txs`; each must be sent to the same program and carry
   `Piece` with the manifest's `root` and `total` and its own index.
3. Recompute every leaf and the root; both must match. Join the pieces; the length must be
   `total_size` and the SHA-256 must be `file_sha256`. Any mismatch: refuse the file.

## Cost (LEZ v0.4.1)

Every transaction byte pays storage gas (base fee 8 LEZ per byte at the floor), plus execution
gas for the program's run. One block takes at most 1,000,000 bytes of transaction data.

## Version 2

Version 1 above is unchanged; a reader handles both, and the program accepts both. Version 2
adds compression and bigger pieces.

- The uploader may compress the WHOLE file first: `encoding` 0 = none (the stored bytes are the
  file), 1 = zstd (the stored bytes are one zstd stream of the whole file; the uploader uses
  level 19, but readers accept any valid zstd stream). The stored bytes are then cut into pieces
  exactly as in version 1.
- Pieces, leaves and the Merkle root are over the STORED bytes. Hashes are unchanged (the same
  `lez-chunk/leaf/v1` and `lez-chunk/node/v1` domains).
- Piece size `P`: 1 ≤ P ≤ 458,752 (448 KiB). Reason: LEZ v0.4.1 targets 500,000 storage-gas bytes
  per block (`TARGET_GAS_STOR`; a block takes at most 1,000,000) and raises the storage base fee
  when a block goes over target, so a single piece transaction (header, signature and all) must
  stay under 500,000 bytes. A 448 KiB piece transaction is 459,270 bytes (measured, signed at nonce 0). The program
  accepts `Piece` data up to 458,752 bytes; a version 1 manifest still allows only P ≤ 65,536.
- Manifest version 2 is the version 1 manifest with `version: 2` and two more fields at the end:
  `Manifest { version: 2, root, total_size: u64, piece_size: u32, total: u32,
  file_sha256: [u8;32], filename: String, mime: String, piece_txs: Vec<[u8;32]>,
  encoding: u8, original_size: u64 }`.
  - `total_size` = stored size; `total = ceil(total_size / piece_size)`.
  - `original_size` = size of the original file, 1 ≤ original_size ≤ 2^32. With `encoding` 0 it
    must equal `total_size`.
  - `file_sha256` = SHA-256 of the ORIGINAL file.
  - Other `encoding` values are refused.

Borsh: the `Instruction` tag is still 1 for both manifest versions; the version byte picks the
layout (1: the version 1 fields only; 2: plus `encoding`, `original_size`; anything else is
refused).

Reading version 2: steps 1 and 2 as in version 1. Then recompute every leaf and the root over the
pieces; join them; the length must be `total_size`. If `encoding` is 1, decompress, stopping with
a refusal as soon as the output would exceed `original_size` (zip-bomb guard; never allocate from
`original_size` up front). The result's length must be `original_size` and its SHA-256 must be
`file_sha256`. Any mismatch: refuse the file.

Which version an uploader writes: version 1 when the file is stored raw in pieces of at most
65,536 bytes (so existing version 1 readers can read it), version 2 otherwise.

## Address (CID)

`z` + base58btc( varint(1) ‖ varint(0x300c01) ‖ 0x12 ‖ 0x20 ‖ manifest transaction hash (32 bytes) ).
The manifest transaction hash is SHA-256 of the Borsh `PublicTransaction` (the LEZ transaction hash), so the
CID checks the manifest's bytes; the manifest's Merkle root and SHA-256 check everything else.
