//! Bench only: the lez-chunk program with LEZ's stock entry point, `run_actor_with(handle_raw)`
//! (program 0.2.0's guest), so the bench can compare its journal and cycles with the lean guest.

lee_core::actor_entrypoint!(raw lez_chunk_core::handle_raw);
