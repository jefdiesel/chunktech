# ChunkTech v2 (branch v2-zstd-lean): lean entry point, zstd, bigger pieces

Nothing is deployed and nothing was sent to any chain. The live program (0.2.0,
`G6P3us…mCHE`) and the existing readers (Names Wallet, LNS Browser, gateway) still handle only
version 1 manifests with pieces of at most 64 KiB. Using v2 means deploying the new guest (new
image id) and updating those readers.

## Cycle table (RISC Zero executor, LEZ v0.4.1 floor fees)

LEZ per MiB = (tx bytes × 8 + cycles × 8) × 1,048,576 / piece size. Tx bytes are
`charged_bytes()` of a real-shaped signed public transaction (fee declaration, Schnorr witness at
nonce 0, the largest case). Old = LEZ's stock `actor_entrypoint!(raw handle_raw)`; lean = the new
guest. Both run the same v2 rules. From `bench.txt` (Mac mini, 2026-12-07):

| piece | tx bytes | old cycles | lean cycles | saved | old LEZ/MiB | lean LEZ/MiB | of which storage |
|---|---|---|---|---|---|---|---|
| 1 KiB | 1,542 | 13,930 | 6,603 | 53% | 126.75M | 66.72M | 12.63M |
| 64 KiB | 66,054 | 283,685 | 104,998 | 63% | 44.77M | 21.89M | 8.45M |
| 128 KiB | 131,590 | 557,725 | 204,958 | 63% | 44.12M | 21.54M | 8.42M |
| 256 KiB | 262,662 | 1,105,771 | 404,844 | 63% | 43.79M | 21.36M | 8.41M |
| 448 KiB | 459,270 | 1,927,874 | 704,707 | 63% | 43.65M | 21.28M | 8.40M |

- Old at 64 KiB is 283,685 cycles and 44.8M LEZ/MiB, which matches the live testnet figure
  (~284k cycles, ~44M/MiB), so the bench reproduces production.
- Lean is about 1.6 cycles per byte against about 4.3 for old. Bigger pieces barely help (21.9M →
  21.3M per MiB): the cost is per byte, not per transaction.
- zstd -19 on the real site bundle `site-text.tar`: 748,544 → 86,832 bytes (8.62x, 88.4%
  smaller). With the lean guest at 64 KiB pieces that is ≈ 15.6M LEZ raw against ≈ 1.8M
  compressed (manifest not included).
- In the executor, all five sizes gave byte-identical journals (old guest == lean guest == host
  reference). Five bad inputs failed on both guests: unsigned, relayed, unknown tag, piece over
  the cap, and a trailing byte.

## Piece-size cap: 448 KiB, not 512

LEZ v0.4.1 targets 500,000 storage bytes per block (`TARGET_GAS_STOR` in
`lez/programs/fee/core/src/market.rs`; max 1,000,000). The storage base fee rises when a block
goes over target, so one piece transaction must stay under 500,000 bytes. `MAX_PIECE` = 458,752
(448 KiB) gives a 459,270-byte transaction, which the bench checks. Version 1 manifests keep
P ≤ 65,536.

## What changed, file by file

- `core/src/lib.rs`
  - **Lean entry point.** `check_message` holds the message rules that `handle_raw` and the
    lean path share. `lean_check(frame)` parses `borsh(ReceiveInput)` in place, using the
    receiver, `from` tag 0, strictly ascending grants (lee_core turns on borsh
    `de_strict_order`), and lengths with checked arithmetic and no trailing bytes.
  - `lean_finish` turns `[4 reserved] ‖ frame` into `u32le(len+17) ‖ frame ‖ KEEP_STATE_RESPONSE`.
    `reference_journal` is the stock path built on the host (`from_slice` → `handle_raw` →
    `to_borsh_frame(Transition)`).
  - **Formats.** Added `VERSION_1`/`VERSION_2`, `MAX_PIECE_V1` = 65,536 and `MAX_PIECE` = 458,752.
    `Manifest` gets `encoding` and `original_size`, with hand-written Borsh keyed on `version`:
    v1 bytes are unchanged and v2 appends the two fields.
  - **Validation and readers.** `validate_manifest` applies per-version rules. `prepare()` and
    `Prepared::manifest()` build uploads; `decode_stored()` handles readers.
  - **zstd.** `zstd_compress` and `zstd_decompress_capped` sit behind the optional `zstd` feature.
    The decompressor streams with `take(cap+1)` and allocates nothing up front from
    `original_size`.
- `core/Cargo.toml`: optional `zstd` 0.14 (libzstd 1.6.0). A self dev-dependency turns it on for
  the crate's own tests.
- `methods/guest/src/main.rs`: lean `main`. It reads the frame into one buffer with room for the
  prefix and the response, calls `lean_finish`, makes one `commit_slice`, then `exit(0)`.
- `methods/guest-old/` (new, bench only): the stock entry point. `methods/Cargo.toml` builds both.
- `bench/` (new, host only): `cycles` bin. It runs both ELFs with `default_executor()` (risc0
  `client` feature, through the guarded r0vm wrapper; never proves) and checks journals and
  failures. It prints the table, the 448 KiB tx-size check and the zstd figures.
- `cli/src/main.rs`
  - **put.** `put --compress auto|on|off`; the default `auto` turns zstd on when the file gets
    at least 5% smaller, and prints which. Before sending, it prints the fee estimate for raw and
    compressed: piece 0 is simulated, then storage and execution are added up.
  - **Pre-flight.** `put` simulates the manifest before any piece is sent, so an older program
    that refuses v2 costs nothing.
  - **Manifest version.** v1 when the file is raw with pieces ≤ 64 KiB, so old readers can read
    it; otherwise v2.
  - **Reads and plan.** `get`/`verify` read both versions; `plan` shows both forms.
    `TX_OVERHEAD` = 473 (measured).
- `SPEC.md`: new "Version 2" section; version 1 unchanged.
- `tools/gen_vectors.py`, `vectors.json`: two v1 manifest byte vectors (they pin the v1 layout)
  and two v2 vectors, one zstd and one raw under v2. Each has the full manifest Borsh hex. The
  existing v1 vectors are unchanged. This needs Python 3.14+ (`compression.zstd`); it was
  generated with libzstd 1.6.0.

## Build and test

From `logos/`:

1. `RISC0_SKIP_BUILD=1 nice -n 10 cargo test -j 4 --workspace`
2. `cargo tree -p lez_chunk -e normal` must not list zstd.
3. `nice -n 10 cargo build --release -j 4 -p lez_chunk_bench --bin cycles` builds both guest
   ELFs with the risc0 toolchain.
4. `target/release/cycles target/bench-data/site-text.tar > bench.txt` runs in the executor only.

## Results (2026-12-07)

- **Host tests:** `lez_chunk_core` 26 passed, 0 failed. The other crates have no tests; they
  compile, with one warning: an unused `WalletSequencerClient` import in the CLI, unchanged from
  0.2.0.
  - Lean-vs-reference coverage: generated frames combine pieces of 1, 100, 64 KiB, 64 KiB+1,
    128 KiB, 256 KiB, 448 KiB and 448 KiB+1 bytes; v1/v2 manifests; and bad manifests, wrong
    tags, an empty message, a truncated header and length mismatches.
  - Each runs across 6 grant sets, empty and non-empty `pre_state`, and `from` None and Some.
  - Every truncation of a frame; trailing bytes; `from` tags 1, 2 and 255; unsorted and duplicate
    grants; grant counts up to u32::MAX; corrupted length prefixes.
  - 8,000 random mutations. In all of these, journals were byte-identical or both paths panicked.
- **Guest deps:** no zstd.
- **Bench:** exit 0 (table above).

## Unsure or unfinished

- After the run, `TX_OVERHEAD` in the CLI went from 340 to 473, and `SPEC.md`/`CHANGES.md` were
  edited. This is a constant and docs only, not rebuilt.
- **Panic equivalence.** It holds for whether a call fails, not for the panic message: the lean
  path checks in a different order and its messages can differ. One theoretical difference: the
  stock path holds about 3 copies of the input, so a frame near guest memory limits could
  run out of memory there and not in the lean path. Real inputs are under 1 MB (block limit), far
  below that.
- **Not exercised live.** The `put` estimate, the manifest pre-flight and `get` of v2 were not
  run against a chain (no chain transactions allowed). They need the new program deployed first.
- **zstd output.** Compressed bytes may differ between zstd versions, so the vectors pin only
  decoding, never `compress(x) == vector`.
