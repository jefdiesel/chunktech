//! lez-chunk guest program: checks a piece or manifest and keeps no state; the bytes stay in
//! the transaction. All logic is in `lez_chunk_core` so it is tested on the host.

lee_core::actor_entrypoint!(raw lez_chunk_core::handle_raw);
