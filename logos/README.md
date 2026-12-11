# lez-chunk

ChunkTech for Logos: store a file permanently on the LEZ testnet (v0.4.1), inside transactions.
No storage node, no server: every LEZ node keeps the bytes.

    lezchunk plan photo.jpg                              # pieces, root, fee estimate (offline)
    lezchunk put photo.jpg --from Public/<you> --dry-run # simulate the first piece, print its cost
    lezchunk put photo.jpg --from Public/<you>           # send it; prints the handle
    lezchunk get <handle> -o photo.jpg                   # read it back, checked
    lezchunk verify <handle>                             # check without writing

Set `LEZCHUNK_PROGRAM` to the program's account ID. `put` signs with the LEZ wallet at
`LEE_WALLET_HOME_DIR`; reads need no wallet. An interrupted `put` resumes from
`<file>.lezchunk.json`.

The format is in [SPEC.md](SPEC.md): raw pieces of up to 64 KiB, a Merkle root, and a manifest
sent last whose transaction hash is the file's handle.

Cost: every transaction byte pays storage gas (8 LEZ per byte at the floor) plus the program's
execution gas. One 60-second block takes at most 1 MB of transaction data.

## Live on the LEZ testnet (v0.4.1)

- Program, version 2 (where uploads go since 2026-12-07): `Gh1qTEPBjXcSTrWFuyG5vH3WqtKYesMCHoALGCjKCRVb`
  (lean entry point, about 21.9M LEZ per MiB against 44.8M for the first program; zstd-compressed files
  and pieces up to 448 KiB, see `SPEC.md` "Version 2" and `CHANGES.md`). Upgradeable. The deployed ELF
  is a local build, not yet a reproducible Docker build.
- Program, version 1: `G6P3usoP91WiTi8ZnvtMLfPgayK5z8wCtoXqC4uJmCHE` (raw-entry build 0.2.0: about 284k
  cycles per 64 KiB piece). Files stored with it stay readable; readers accept both programs.
- A file's address is a **CID**: CIDv1, multicodec `0x300c01` (lez-chunk manifest, private-use range),
  multihash sha2-256 of the manifest transaction (its LEZ transaction hash), base58btc with the prefix `z`.
  `tools/cid.py` converts between the CID and the hash. An LNS name points at a file with its `cid` record.
- Examples: `https://chunktech.lnsweb.online/` (a page), `https://roykeane.lnsweb.online/` (an image).
- In Logos Basecamp: the ChunkTech app (with Names Wallet 0.19.12+) stores a file and names it; the LNS
  Browser (0.5.3+) shows it.
