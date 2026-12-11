//! Cycle report for lez-chunk (host only; executor, never proves).
//!
//! For pieces of 1, 64, 128, 256 and 448 KiB, runs the old guest (`lez_chunk_old`, LEZ's stock
//! `run_actor_with(handle_raw)`) and the lean guest (`lez_chunk`) in the RISC Zero executor,
//! checks that both journals equal the host-built reference journal, and prints cycles and
//! LEZ per MiB at the LEZ v0.4.1 testnet floor (storage 8 per transaction byte, execution 8 per
//! cycle). Storage bytes are `charged_bytes()` of a real-shaped signed public transaction (fee
//! declaration, Schnorr witness at nonce 0, so the largest). Also checks that bad inputs fail on
//! both guests, that a 448 KiB piece transaction stays under LEZ's 500,000-byte block storage
//! target, and prints the zstd ratio of a file given as the first argument.
//!
//! Build + run (Mac mini; builds both guest ELFs with the risc0 toolchain):
//!   cargo run --release -p lez_chunk_bench --bin cycles -- [file-to-compress]

use std::collections::BTreeMap;

use anyhow::{Context as _, Result, bail};
use common::transaction::LeeTransaction;
use lee::{
    FeeDeclaration, PublicTransaction,
    public_transaction::{Message as TxMessage, WitnessSet},
    signature::{PublicAccountSecret, Signer},
};
use lee_core::{
    account::{AccountId, Actor, Nonce},
    execution_state::Authority,
    program::ReceiveInput,
    signing_key::KeyType,
};
use lez_chunk_core::{
    ENCODING_NONE, ENCODING_ZSTD, Instruction, MAX_PIECE, pattern_mod251, prepare, reference_journal, zstd_compress,
};
use lez_chunk_methods::{LEZ_CHUNK_ELF, LEZ_CHUNK_OLD_ELF};
use risc0_zkvm::{ExecutorEnv, ExitCode, default_executor};

/// LEZ v0.4.1 testnet floor (`BASE_FEE_STOR_MIN`, `BASE_FEE_EXEC_MIN`).
const FEE_STOR: u128 = 8;
const FEE_EXEC: u128 = 8;
/// LEZ v0.4.1 `TARGET_GAS_STOR`: storage bytes per block before the storage base fee rises.
const TARGET_GAS_STOR: u64 = 500_000;
const MIB: f64 = 1_048_576.0;
const PROGRAM: AccountId = AccountId::new([0x42; 32]);

struct Run {
    cycles: u64,
    journal: Vec<u8>,
}

/// Runs `elf` on `frame` (= borsh(ReceiveInput)) in the executor, as LEZ does (`to_frame` input).
fn execute(elf: &[u8], frame: &[u8]) -> Result<Run> {
    let mut builder = ExecutorEnv::builder();
    builder.write_slice(&lee_core::to_frame(frame));
    let env = builder.build()?;
    let info = default_executor().execute(env, elf)?;
    if info.exit_code != ExitCode::Halted(0) {
        bail!("exit {:?}", info.exit_code);
    }
    Ok(Run { cycles: info.cycles(), journal: info.journal.bytes })
}

/// A signed public transaction carrying `message` to the program, with a fee declaration.
fn charged_bytes(message: &[u8]) -> Result<u64> {
    let signer = Signer::new(&PublicAccountSecret::new([7; 32]), Nonce(0), KeyType::Schnorr, KeyType::Schnorr);
    let sender = signer.account_id();
    let actor = Actor::new(sender, PROGRAM);
    let fee = FeeDeclaration::new(sender, 10_000_000, 0, u128::MAX / 4);
    let tx = TxMessage::new(actor, message.to_vec(), [(actor, Authority::Signer)], BTreeMap::from([(sender, Nonce(0))]), Some(fee), Vec::new());
    let witness = WitnessSet::sign(&tx, &[0x52; 32], &[signer]);
    let tx = LeeTransaction::Public(PublicTransaction::new(tx, witness));
    Ok(tx.charged_bytes()?)
}

fn frame_for(message: Vec<u8>, authorized: bool, from: Option<Actor>) -> Vec<u8> {
    let receiver = Actor::new(AccountId::new([1; 32]), PROGRAM);
    let input = ReceiveInput {
        receiver,
        from,
        grants: authorized.then_some(receiver).into_iter().collect(),
        pre_state: Default::default(),
        message,
    };
    borsh::to_vec(&input).expect("borsh")
}

fn piece_message(size: usize) -> Vec<u8> {
    let total = 4096;
    borsh::to_vec(&Instruction::Piece { root: [0x5a; 32], index: 1, total, data: pattern_mod251(size) }).expect("borsh")
}

fn lez_per_mib(piece: usize, tx_bytes: u64, cycles: u64) -> f64 {
    let per_piece = u128::from(tx_bytes) * FEE_STOR + u128::from(cycles) * FEE_EXEC;
    per_piece as f64 * MIB / piece as f64
}

fn main() -> Result<()> {
    if LEZ_CHUNK_ELF.is_empty() || LEZ_CHUNK_OLD_ELF.is_empty() {
        bail!("guest ELFs are empty: build without RISC0_SKIP_BUILD");
    }
    println!("lean guest image id {:?}", lez_chunk_methods::LEZ_CHUNK_ID);

    // 1. Journals equal on the real guests; cycles per piece.
    println!("\n| piece | tx bytes | old cycles | lean cycles | saved | old LEZ/MiB | lean LEZ/MiB | of which storage |");
    println!("|---|---|---|---|---|---|---|---|");
    let mut lean_cycles_at = BTreeMap::new();
    for size in [1024usize, 64 * 1024, 128 * 1024, 256 * 1024, MAX_PIECE] {
        let message = piece_message(size);
        let tx_bytes = charged_bytes(&message)?;
        let frame = frame_for(message, true, None);
        let reference = reference_journal(&frame);
        let old = execute(LEZ_CHUNK_OLD_ELF, &frame).context("old guest")?;
        let lean = execute(LEZ_CHUNK_ELF, &frame).context("lean guest")?;
        if old.journal != reference || lean.journal != reference {
            bail!("{size}: journal mismatch (old == ref: {}, lean == ref: {})", old.journal == reference, lean.journal == reference);
        }
        let storage = (u128::from(tx_bytes) * FEE_STOR) as f64 * MIB / size as f64;
        println!(
            "| {} KiB | {} | {} | {} | {:.0}% | {:.2}M | {:.2}M | {:.2}M |",
            size / 1024,
            tx_bytes,
            old.cycles,
            lean.cycles,
            100.0 * (old.cycles as f64 - lean.cycles as f64) / old.cycles as f64,
            lez_per_mib(size, tx_bytes, old.cycles) / 1e6,
            lez_per_mib(size, tx_bytes, lean.cycles) / 1e6,
            storage / 1e6
        );
        lean_cycles_at.insert(size, (lean.cycles, tx_bytes));
        if size == MAX_PIECE && tx_bytes >= TARGET_GAS_STOR {
            bail!("a {MAX_PIECE}-byte piece transaction is {tx_bytes} bytes, not under {TARGET_GAS_STOR}");
        }
    }
    println!("all journals byte-identical (old guest == lean guest == host reference)");
    println!(
        "448 KiB piece tx = {} bytes < {TARGET_GAS_STOR} (LEZ storage target per block)",
        lean_cycles_at[&MAX_PIECE].1
    );

    // 2. Bad inputs fail on both guests.
    let bad: Vec<(&str, Vec<u8>)> = vec![
        ("unsigned", frame_for(piece_message(100), false, None)),
        ("relayed", frame_for(piece_message(100), true, Some(Actor::new(AccountId::new([1; 32]), AccountId::new([9; 32]))))),
        ("unknown tag", frame_for(vec![7, 0, 0], true, None)),
        ("piece over cap", frame_for(piece_message(MAX_PIECE + 1), true, None)),
        ("trailing byte", {
            let mut f = frame_for(piece_message(100), true, None);
            f.push(0);
            f
        }),
    ];
    for (label, frame) in &bad {
        let old = execute(LEZ_CHUNK_OLD_ELF, frame);
        let lean = execute(LEZ_CHUNK_ELF, frame);
        if old.is_ok() || lean.is_ok() {
            bail!("{label}: old ok={} lean ok={}, both must fail", old.is_ok(), lean.is_ok());
        }
    }
    println!("bad inputs fail on both guests: {}", bad.iter().map(|b| b.0).collect::<Vec<_>>().join(", "));

    // 3. zstd on a real file.
    if let Some(path) = std::env::args().nth(1) {
        let original = std::fs::read(&path).with_context(|| format!("reading {path}"))?;
        let compressed = zstd_compress(&original).map_err(anyhow::Error::msg)?;
        let gain = 100.0 * (1.0 - compressed.len() as f64 / original.len() as f64);
        println!(
            "\nzstd -19 on {path}: {} → {} bytes (ratio {:.2}x, {gain:.1}% smaller)",
            original.len(),
            compressed.len(),
            original.len() as f64 / compressed.len() as f64
        );
        for &piece in &[64 * 1024usize, MAX_PIECE] {
            let (cycles, tx_bytes) = lean_cycles_at[&piece];
            for (label, encoding) in [("raw", ENCODING_NONE), ("zstd", ENCODING_ZSTD)] {
                let p = prepare(&original, piece as u32, encoding).map_err(anyhow::Error::msg)?;
                // Full pieces priced at the measured full-piece cost, the last one pro rata.
                let fee = lez_per_mib(piece, tx_bytes, cycles) * p.bundle.total_size as f64 / MIB;
                println!(
                    "  {} KiB pieces, {label}: {} pieces, ≈ {:.1}M LEZ (lean guest, floor fees, manifest not included)",
                    piece / 1024,
                    p.bundle.total,
                    fee / 1e6
                );
            }
        }
    }
    Ok(())
}
