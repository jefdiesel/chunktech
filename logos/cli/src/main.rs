//! `lezchunk`: store a file permanently in LEZ transactions, and read it back.
//!
//! `put` cuts the file into raw pieces (SPEC.md), sends one public transaction per piece to the
//! lez-chunk program, then a manifest transaction listing the piece transactions. The manifest's
//! transaction hash is the file's handle. `get` and `verify` read the manifest and the pieces back
//! with `getTransaction` (no wallet needed) and check every leaf, the Merkle root and the whole
//! file's SHA-256. Nothing is stored in account state and no storage node is involved.
//!
//! `put` signs with the LEZ wallet at `LEE_WALLET_HOME_DIR` (default `~/.lee/wallet`); the sender
//! pays the fees.

use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, anyhow, bail};
use clap::{Parser, Subcommand};
use common::{HashType, transaction::LeeTransaction};
use lee::{
    PublicTransaction, Simulation,
    privacy_preserving_transaction::circuit::ProgramCatalog,
    program::Program,
    public_transaction::{Message as TxMessage, WitnessSet},
    simulate_public_transaction,
};
use lee_core::{
    account::{AccountId, Actor},
    execution_state::Authority,
};
use lez_chunk_core::{
    DEFAULT_PIECE_SIZE, ENCODING_NONE, ENCODING_ZSTD, Instruction, MAX_PIECE, MAX_PIECE_V1, Manifest, PieceData, Prepared,
    STORAGE_FEE_FLOOR_PER_BYTE, VERSION_1, VERSION_2, hex_decode_32, hex_encode, prepare, validate_manifest,
    verify_and_reassemble,
};
use sequencer_service_rpc::{RpcClient, SequencerClient, SequencerClientBuilder};
use wallet::{
    AccountIdentity, AccountMention, FeeParams, WalletCore, WalletSequencerClient as _,
    config::{SequencerConnectionData, WalletConfigOverrides},
    max_fee_for,
    program_facades::program_loader::ProgramLoader,
    utils::{fetch_config_path, fetch_persistent_storage_path, read_password},
};

/// The least gas limit a transaction is sent with; the limit is the simulated cycles × 1.5.
const MIN_GAS_LIMIT: u64 = 30_000;
/// How many blocks to wait for a sent transaction (60 s blocks; sequencers take turns).
const TX_POLL_MAX_BLOCKS: usize = 30;
/// Sends of one transaction before giving up.
const SEND_TRIES: usize = 3;
/// Transaction bytes besides the message (header, fee declaration, Schnorr witness), for fee
/// estimates: 473 = 66,054 charged bytes − 65,581 message bytes for a 64 KiB piece at nonce 0,
/// measured with `charged_bytes()` by the bench (`cycles`).
const TX_OVERHEAD: usize = 473;
/// `--compress auto` uses zstd only when it makes the file at least this much smaller (percent).
const AUTO_COMPRESS_MIN_GAIN: usize = 5;

#[derive(Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
enum Compress {
    /// zstd when it makes the file at least 5% smaller.
    Auto,
    /// Always zstd (manifest version 2).
    On,
    /// Never: store the file as is.
    Off,
}

#[derive(Parser)]
#[command(name = "lezchunk", version, about = "Store a file permanently in LEZ transactions, and read it back")]
struct Cli {
    /// The LEZ sequencer.
    #[arg(long, env = "LEZCHUNK_RPC", default_value = "https://testnet.lez.logos.co", global = true)]
    rpc: String,
    /// The lez-chunk program's account ID.
    #[arg(long, env = "LEZCHUNK_PROGRAM", global = true)]
    program: Option<String>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Store a file: one transaction per piece, then the manifest. Prints the manifest's hash.
    Put {
        file: PathBuf,
        /// The account that signs and pays: one this wallet holds.
        #[arg(long)]
        from: String,
        /// Piece size in bytes (at most 458752; above 65536 needs a version 2 manifest).
        #[arg(long, default_value_t = DEFAULT_PIECE_SIZE)]
        piece_size: u32,
        /// Compress the whole file with zstd before cutting it (manifest version 2).
        #[arg(long, value_enum, default_value_t = Compress::Auto)]
        compress: Compress,
        /// MIME type recorded in the manifest.
        #[arg(long, default_value = "application/octet-stream")]
        mime: String,
        /// Simulate the first piece and print the cost, without sending.
        #[arg(long)]
        dry_run: bool,
        /// Where progress is kept, so an interrupted put resumes (default: <file>.lezchunk.json).
        #[arg(long)]
        state: Option<PathBuf>,
    },
    /// Read a file back by its manifest hash, check it, and write it to `-o`.
    Get {
        manifest: String,
        #[arg(short, long)]
        out: PathBuf,
    },
    /// Read a file back by its manifest hash and check it, without writing it.
    Verify { manifest: String },
    /// Print the pieces, root and storage fee floor for a file, offline.
    Plan {
        file: PathBuf,
        #[arg(long, default_value_t = DEFAULT_PIECE_SIZE)]
        piece_size: u32,
        #[arg(long, value_enum, default_value_t = Compress::Auto)]
        compress: Compress,
    },
}

fn account(s: &str) -> Result<AccountId> {
    let bare = s.strip_prefix("Public/").unwrap_or(s);
    bare.parse().map_err(|_| anyhow!("{s} is not a public account ID"))
}

fn program_id(cli: &Cli) -> Result<AccountId> {
    account(cli.program.as_deref().ok_or_else(|| anyhow!("pass --program <id> or set LEZCHUNK_PROGRAM"))?)
}

fn tx_hash(s: &str) -> Result<HashType> {
    Ok(HashType(hex_decode_32(s.trim().trim_start_matches("0x")).map_err(|e| anyhow!("{s}: {e}"))?))
}

fn encoding_name(encoding: u8) -> &'static str {
    match encoding {
        ENCODING_NONE => "raw",
        ENCODING_ZSTD => "zstd",
        _ => "unknown encoding",
    }
}

fn describe_encoding(m: &Manifest) -> String {
    if m.encoding == ENCODING_ZSTD {
        format!("version {}, zstd: {} bytes stored", m.version, m.total_size)
    } else {
        format!("version {}, raw", m.version)
    }
}

/// The raw and (when it works) zstd forms of `data`.
fn candidates(data: &[u8], piece_size: u32) -> Result<(Prepared, Option<Prepared>)> {
    if piece_size == 0 || piece_size as usize > MAX_PIECE {
        bail!("--piece-size must be in 1..={MAX_PIECE}");
    }
    let raw = prepare(data, piece_size, ENCODING_NONE).map_err(|e| anyhow!(e))?;
    let zstd = prepare(data, piece_size, ENCODING_ZSTD).ok();
    Ok((raw, zstd))
}

fn gain_percent(raw: &Prepared, zstd: &Prepared) -> f64 {
    100.0 * (1.0 - zstd.bundle.total_size as f64 / raw.bundle.total_size as f64)
}

fn choose<'a>(compress: Compress, raw: &'a Prepared, zstd: &'a Option<Prepared>) -> &'a Prepared {
    match (compress, zstd) {
        (Compress::Off, _) | (_, None) => raw,
        (Compress::On, Some(z)) => z,
        (Compress::Auto, Some(z)) => {
            // At least AUTO_COMPRESS_MIN_GAIN percent smaller.
            if z.bundle.total_size * 100 <= raw.bundle.total_size * (100 - AUTO_COMPRESS_MIN_GAIN as u64) { z } else { raw }
        }
    }
}

fn describe_choice(compress: Compress, raw: &Prepared, chosen: &Prepared) -> String {
    let why = match compress {
        Compress::Auto => format!("auto, on at ≥{AUTO_COMPRESS_MIN_GAIN}% smaller"),
        Compress::On => "--compress on".into(),
        Compress::Off => "--compress off".into(),
    };
    if chosen.encoding == ENCODING_ZSTD {
        format!("compressed with zstd, {} → {} bytes, {:.1}% smaller ({why})", raw.bundle.total_size, chosen.bundle.total_size, gain_percent(raw, chosen))
    } else {
        format!("not compressed ({why})")
    }
}

/// Version 1 when an old reader can read it (raw, pieces ≤ 64 KiB), else version 2.
fn manifest_version(p: &Prepared) -> u8 {
    if p.encoding == ENCODING_NONE && p.bundle.piece_size as usize <= MAX_PIECE_V1 { VERSION_1 } else { VERSION_2 }
}

/// Estimated transaction bytes of all pieces plus the manifest.
fn tx_bytes_of(p: &Prepared) -> usize {
    let pieces: usize = p.bundle.pieces.iter().map(|d| 1 + 44 + d.len() + TX_OVERHEAD).sum();
    pieces + TX_OVERHEAD + 600 + 32 * p.bundle.pieces.len()
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match &cli.command {
        Command::Put { file, from, piece_size, compress, mime, dry_run, state } => {
            let state = state.clone().unwrap_or_else(|| file.with_extension(format!("{}lezchunk.json", file.extension().map_or(String::new(), |e| format!("{}.", e.to_string_lossy())))));
            put(&cli, file, account(from)?, *piece_size, *compress, mime, *dry_run, &state).await
        }
        Command::Get { manifest, out } => {
            let (m, bytes) = fetch(&cli, tx_hash(manifest)?).await?;
            std::fs::write(out, &bytes).with_context(|| format!("writing {}", out.display()))?;
            println!("ok: {} ({} bytes, {} pieces, {}) written to {}", m.filename, bytes.len(), m.total, describe_encoding(&m), out.display());
            Ok(())
        }
        Command::Verify { manifest } => {
            let (m, bytes) = fetch(&cli, tx_hash(manifest)?).await?;
            println!("ok: {} ({} bytes, {} pieces, {}), root {}, sha256 {}", m.filename, bytes.len(), m.total, describe_encoding(&m), hex_encode(&m.root), hex_encode(&m.file_sha256));
            Ok(())
        }
        Command::Plan { file, piece_size, compress } => {
            let data = std::fs::read(file).with_context(|| format!("reading {}", file.display()))?;
            let (raw, zstd) = candidates(&data, *piece_size)?;
            let chosen = choose(*compress, &raw, &zstd);
            for p in std::iter::once(&raw).chain(zstd.as_ref()) {
                let tx_bytes = tx_bytes_of(p);
                println!(
                    "{}: {} bytes stored → {} pieces of up to {} bytes, root {}; storage fee floor ≈ {} LEZ ({} transaction bytes × {}), plus execution gas",
                    encoding_name(p.encoding),
                    p.bundle.total_size,
                    p.bundle.total,
                    p.bundle.piece_size,
                    hex_encode(&p.bundle.root),
                    tx_bytes as u128 * STORAGE_FEE_FLOOR_PER_BYTE,
                    tx_bytes,
                    STORAGE_FEE_FLOOR_PER_BYTE
                );
            }
            println!("sha256 {}", hex_encode(&raw.original_sha256));
            println!("would store: {} (manifest version {})", describe_choice(*compress, &raw, chosen), manifest_version(chosen));
            Ok(())
        }
    }
}

// --- reads ----------------------------------------------------------------------------------

fn client(rpc: &str) -> Result<SequencerClient> {
    SequencerClientBuilder::default().build(rpc).context("cannot make a sequencer client")
}

/// The lez-chunk instruction carried by transaction `hash`, with the program it was sent to.
async fn instruction_of(c: &SequencerClient, hash: HashType) -> Result<(Instruction, AccountId, u64)> {
    let (tx, block) = RpcClient::get_transaction(c, hash).await.context("getTransaction")?.ok_or_else(|| anyhow!("transaction {hash} is not on the chain"))?;
    let LeeTransaction::Public(tx) = tx else { bail!("transaction {hash} is not a public transaction") };
    let root = &tx.message().execution.root;
    let instruction: Instruction = borsh::from_slice(&root.message).map_err(|_| anyhow!("transaction {hash} does not carry a lez-chunk instruction"))?;
    Ok((instruction, root.to.program_account_id, block))
}

/// Reads the manifest and every piece, checks them all, and returns the file.
async fn fetch(cli: &Cli, manifest_hash: HashType) -> Result<(Manifest, Vec<u8>)> {
    let c = client(&cli.rpc)?;
    let (instruction, program, _) = instruction_of(&c, manifest_hash).await?;
    let Instruction::Manifest(m) = instruction else { bail!("{manifest_hash} is a piece, not a manifest") };
    if let Some(expected) = cli.program.as_deref() {
        if program != account(expected)? {
            bail!("{manifest_hash} was sent to program {program}, not {expected}");
        }
    }
    validate_manifest(&m).map_err(|e| anyhow!("manifest: {e}"))?;
    let mut pieces = Vec::with_capacity(m.piece_txs.len());
    for (i, h) in m.piece_txs.iter().enumerate() {
        let (instruction, to, _) = instruction_of(&c, HashType(*h)).await?;
        if to != program {
            bail!("piece {i} was sent to program {to}, not the manifest's {program}");
        }
        pieces.push(PieceData::from_instruction(instruction).map_err(|e| anyhow!("piece {i}: {e}"))?);
    }
    let bytes = verify_and_reassemble(&m, &pieces).map_err(|e| anyhow!("check failed: {e}"))?;
    Ok((m, bytes))
}

// --- put ------------------------------------------------------------------------------------

fn write_default_wallet_config(rpc: &str) -> Result<()> {
    let config_path = fetch_config_path()?;
    if let Some(home) = config_path.parent() {
        std::fs::create_dir_all(home).with_context(|| format!("failed to create the wallet home {}", home.display()))?;
    }
    if !config_path.exists() {
        let sequencer = SequencerConnectionData { sequencer_addr: rpc.parse().map_err(|_| anyhow!("{rpc} is not a URL"))?, basic_auth: None };
        let config = wallet::config::WalletConfig { sequencer, ..Default::default() };
        std::fs::write(&config_path, serde_json::to_vec_pretty(&serde_json::to_value(config)?)?)?;
    }
    Ok(())
}

async fn open_wallet(rpc: &str) -> Result<WalletCore<SequencerClient>> {
    let overrides = Some(WalletConfigOverrides {
        sequencer: Some(SequencerConnectionData { sequencer_addr: rpc.parse().map_err(|_| anyhow!("{rpc} is not a URL"))?, basic_auth: None }),
        seq_tx_poll_max_blocks: Some(TX_POLL_MAX_BLOCKS),
        ..Default::default()
    });
    write_default_wallet_config(rpc)?;
    let storage_path = fetch_persistent_storage_path()?;
    if !storage_path.exists() {
        bail!("there is no wallet at {}: set LEE_WALLET_HOME_DIR to one holding the sender's key", storage_path.display());
    }
    let password = read_password(&storage_path)?;
    WalletCore::new_update_chain(fetch_config_path()?, storage_path, overrides, &password).context("cannot open the wallet")
}

async fn actor_state(w: &WalletCore<SequencerClient>, account: AccountId, program: AccountId) -> Result<Vec<u8>> {
    let view = w.get_account_view(Actor::new(account, program)).await.context("reading from the sequencer")?;
    Ok(view.map_or_else(Vec::new, |found| found.data.actor_state(program).to_vec()))
}

/// Runs the transaction against current chain state without sending it. Returns cycles.
async fn simulate(w: &WalletCore<SequencerClient>, mentions: &[AccountMention], message: &[u8], program: (AccountId, Program)) -> Result<u64> {
    let actors: Vec<Actor> = mentions.iter().map(AccountMention::actor).collect();
    let mut states = std::collections::HashMap::new();
    for a in &actors {
        states.insert(*a, actor_state(w, a.account_id, a.program_account_id).await?.into());
    }
    let signers: Vec<AccountId> = mentions
        .iter()
        .filter(|m| m.authorizes && m.identity.public_account_id().is_some())
        .map(|m| m.identity.account_id())
        .filter(|a| w.get_account_initial_key(*a).is_some())
        .collect();
    let nonces = w.get_accounts_nonces(&signers).await?;
    let public_actors = mentions.iter().map(|m| {
        let authority = if m.authorizes && signers.contains(&m.identity.account_id()) { Authority::Signer } else { Authority::None };
        (m.actor(), authority)
    });
    let tx = TxMessage::new(actors[0], message.to_vec(), public_actors, signers.iter().copied().zip(nonces).collect(), None, Vec::new());
    let tx = PublicTransaction::new(tx, WitnessSet::from_raw_parts(Vec::new()));
    let simulation = Simulation { public_actor_states: states, admitted_accounts: None };
    let catalog: ProgramCatalog = std::iter::once(program).collect();
    let budget = RpcClient::get_fee_state(w.client()).await?.max_gas_exec;
    let (cycles, result) = tokio::task::spawn_blocking(move || simulate_public_transaction(&tx, &simulation, &catalog, budget)).await?;
    result.map_err(|e| anyhow!("refused: {e}"))?;
    Ok(cycles)
}

/// Waits for `hash`; fails if it reverted (a block includes reverted transactions too).
async fn finish(w: &WalletCore<SequencerClient>, hash: HashType) -> Result<u64> {
    let (_, block_id) = w.poll_transaction(hash).await.context("the transaction was not included in a block")?;
    let block = w.get_block(block_id).await?.ok_or_else(|| anyhow!("block {block_id} is missing"))?;
    let reverted = block.body.transactions.iter().position(|t| t.hash() == hash).is_some_and(|p| block.body.is_reverted(p));
    if reverted {
        bail!("{hash} was included in block {block_id} but reverted; its fee was charged");
    }
    Ok(block_id)
}

/// Progress of one put, so an interrupted put resumes where it stopped.
#[derive(serde::Serialize, serde::Deserialize, Default)]
struct PutState {
    root: String,
    piece_size: u32,
    /// Piece index → included transaction hash.
    sent: std::collections::BTreeMap<u32, String>,
    manifest: Option<String>,
}

fn load_state(path: &Path, root: &str, piece_size: u32) -> Result<PutState> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let s: PutState = serde_json::from_slice(&bytes).with_context(|| format!("reading {}", path.display()))?;
            if s.root != root || s.piece_size != piece_size {
                bail!("{} is for another file or piece size; move it away to start over", path.display());
            }
            Ok(s)
        }
        Err(_) => Ok(PutState { root: root.into(), piece_size, ..Default::default() }),
    }
}

/// Simulates, sends and waits for one transaction carrying `instruction`. Returns (hash, block, cycles).
async fn send_one(w: &mut WalletCore<SequencerClient>, from: AccountId, program: (AccountId, Program), instruction: &Instruction) -> Result<(HashType, u64, u64)> {
    let message = borsh::to_vec(instruction)?;
    let mentions = vec![AccountIdentity::Public(from).select_program_actor_state(program.0)];
    let mut last = anyhow!("not sent");
    for attempt in 1..=SEND_TRIES {
        let cycles = simulate(w, &mentions, &message, program.clone()).await?;
        let limit = cycles.saturating_add(cycles.div_ceil(2)).max(MIN_GAS_LIMIT);
        w.set_fee_params(FeeParams { gas_limit: Some(limit), max_fee: Some(max_fee_for(limit)), ..Default::default() });
        let sent = w.send_pub_tx(mentions.clone(), 0, message.clone()).await;
        w.set_fee_params(FeeParams::default());
        match sent {
            Ok(hash) => match finish(w, hash).await {
                Ok(block) => return Ok((hash, block, cycles)),
                Err(e) => last = e,
            },
            Err(e) => last = anyhow!("the sequencer refused it: {e:?}"),
        }
        eprintln!("  attempt {attempt} failed: {last}");
    }
    Err(last)
}

/// Fee estimate for storing `p`: every piece and the manifest, at the current base fees, with
/// the execution gas of piece 0 (simulated) for each piece.
async fn estimate(w: &WalletCore<SequencerClient>, from: AccountId, program: &(AccountId, Program), p: &Prepared) -> Result<(u64, u128)> {
    let first = Instruction::Piece { root: p.bundle.root, index: 0, total: p.bundle.total, data: p.bundle.pieces[0].clone() };
    let mentions = vec![AccountIdentity::Public(from).select_program_actor_state(program.0)];
    let cycles = simulate(w, &mentions, &borsh::to_vec(&first)?, program.clone()).await?;
    let quote = RpcClient::get_fee_state(w.client()).await?;
    let fee = tx_bytes_of(p) as u128 * u128::from(quote.base_fee_stor)
        + u128::from(cycles) * u128::from(p.bundle.total + 1) * u128::from(quote.base_fee_exec);
    Ok((cycles, fee))
}

#[allow(clippy::too_many_arguments)]
async fn put(cli: &Cli, file: &Path, from: AccountId, piece_size: u32, compress: Compress, mime: &str, dry_run: bool, state_path: &Path) -> Result<()> {
    let program = program_id(cli)?;
    let data = std::fs::read(file).with_context(|| format!("reading {}", file.display()))?;
    let (raw, zstd) = candidates(&data, piece_size)?;
    let chosen = choose(compress, &raw, &zstd);
    let version = manifest_version(chosen);
    let bundle = &chosen.bundle;
    let root_hex = hex_encode(&bundle.root);
    let filename = file.file_name().map_or_else(|| "file".into(), |n| n.to_string_lossy().into_owned());
    println!("{filename}: {} bytes; {}", data.len(), describe_choice(compress, &raw, chosen));
    println!("storing {} bytes → {} pieces, root {root_hex}, manifest version {version}", bundle.total_size, bundle.total);

    let mut w = open_wallet(&cli.rpc).await?;
    if w.get_account_initial_key(from).is_none() {
        bail!("this wallet holds no key for {from}");
    }
    let bytecode = ProgramLoader(&w)
        .program(program)
        .await
        .context("reading the lez-chunk program from the sequencer")?
        .ok_or_else(|| anyhow!("{program} is not a deployed program"))?;
    let program = (program, bytecode);

    // Fee estimates for both forms, before anything is sent.
    for p in std::iter::once(&raw).chain(zstd.as_ref()) {
        let (cycles, fee) = estimate(&w, from, &program, p).await?;
        let mark = if std::ptr::eq(p, chosen) { " ← this one" } else { "" };
        println!(
            "fee estimate, {}: {} pieces, ≈ {fee} LEZ ({cycles} cycles for piece 0){mark}",
            encoding_name(p.encoding),
            p.bundle.total
        );
    }

    // Pre-flight the manifest, so a program that refuses it (e.g. an older one without version 2
    // or bigger pieces) is found before any piece is paid for.
    let probe = chosen
        .manifest(version, filename.clone(), mime.into(), vec![[0; 32]; bundle.total as usize])
        .map_err(|e| anyhow!("manifest: {e}"))?;
    let mentions = vec![AccountIdentity::Public(from).select_program_actor_state(program.0)];
    simulate(&w, &mentions, &borsh::to_vec(&Instruction::Manifest(probe))?, program.clone())
        .await
        .context("the program refuses this manifest (an older lez-chunk program takes only version 1 with pieces ≤ 65536 bytes); nothing sent")?;

    if dry_run {
        println!("dry run: nothing sent");
        return Ok(());
    }

    let mut state = load_state(state_path, &root_hex, piece_size)?;
    let balance_before = w.get_account_balance(from).await?;
    for (i, piece) in bundle.pieces.iter().enumerate() {
        let index = u32::try_from(i)?;
        if let Some(h) = state.sent.get(&index) {
            println!("piece {index}: already in {h}");
            continue;
        }
        let instruction = Instruction::Piece { root: bundle.root, index, total: bundle.total, data: piece.clone() };
        let (hash, block, cycles) = send_one(&mut w, from, program.clone(), &instruction).await.with_context(|| format!("piece {index}"))?;
        println!("piece {index}/{}: {} bytes in block {block} ({cycles} cycles), tx {hash}", bundle.total, piece.len());
        state.sent.insert(index, hash.to_string());
        std::fs::write(state_path, serde_json::to_vec_pretty(&state)?)?;
    }
    let piece_txs = (0..bundle.total)
        .map(|i| tx_hash(&state.sent[&i]).map(|h| h.0))
        .collect::<Result<Vec<_>>>()?;
    let manifest: Manifest = chosen.manifest(version, filename, mime.into(), piece_txs).map_err(|e| anyhow!("manifest: {e}"))?;
    validate_manifest(&manifest).map_err(|e| anyhow!("manifest: {e}"))?;
    let manifest_hash = if let Some(h) = &state.manifest {
        println!("manifest: already in {h}");
        tx_hash(h)?
    } else {
        let (hash, block, _) = send_one(&mut w, from, program.clone(), &Instruction::Manifest(manifest)).await.context("manifest")?;
        println!("manifest in block {block}");
        state.manifest = Some(hash.to_string());
        std::fs::write(state_path, serde_json::to_vec_pretty(&state)?)?;
        hash
    };
    let balance_after = w.get_account_balance(from).await?;
    println!("spent {} LEZ in fees", balance_before.saturating_sub(balance_after));
    println!("handle: {manifest_hash}");
    println!("read it back: lezchunk get {manifest_hash} -o <file>");
    Ok(())
}
