//! lez-chunk guest program: checks a piece or manifest and keeps no state; the bytes stay in
//! the transaction. All logic is in `lez_chunk_core` so it is tested on the host.
//!
//! Lean entry point: instead of `lee_core::actor_entrypoint!(raw handle_raw)` (decode the input
//! frame into a `ReceiveInput`, then re-encode `Transition { input, response }`), the frame is
//! read once into a buffer that already reserves the journal's 4-byte length prefix and the
//! response, checked in place, and committed in one call. The journal is byte-identical to the
//! stock entry point's and the same inputs panic (host tests in `lez_chunk_core`, executor check
//! in `bench`).

use risc0_zkvm::guest::env;

fn main() {
    // Same reads as `lee_core::program::read_input_frame`.
    let mut len_bytes = [0u8; 4];
    env::read_slice(&mut len_bytes);
    let len = usize::try_from(u32::from_le_bytes(len_bytes)).expect("frame length fits in usize");
    let mut buf = Vec::with_capacity(lez_chunk_core::lean_buffer_len(len));
    buf.resize(4 + len, 0);
    env::read_slice(&mut buf[4..]);

    lez_chunk_core::lean_finish(&mut buf);
    env::commit_slice(&buf);
    env::exit(0)
}
