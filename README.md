# ChunkTech

On-chain file storage via chunked transactions for EVM chains.

Store and retrieve files on Ethereum, Base, Arbitrum, and Robinhood Chain using transaction calldata. Includes specialized support for censorship-resistant browser extension distribution.

## Features

- **Chunk** - Split files into 33.3KB pieces for on-chain storage
- **Send** - Broadcast chunks as self-transfer transactions
- **Track** - Monitor transaction confirmations
- **Reassemble** - Reconstruct files from on-chain data
- **Encrypt** - Optional X3DH encryption for private data
- **Cross-Chain** - Store data on L2, pointer on mainnet
- **Extensions** - Distribute Chrome/Firefox extensions via inscriptions

## Installation

```bash
npm install chunktech viem
```

For encryption support:
```bash
npm install @noble/curves @noble/hashes
```

## Quick Start

```typescript
import { ChunkTech } from 'chunktech';
import { createWalletClient, http } from 'viem';
import { base } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

const account = privateKeyToAccount(`0x${process.env.PRIVATE_KEY}`);
const walletClient = createWalletClient({
  account,
  chain: base,
  transport: http(),
});

const ct = new ChunkTech({ walletClient });

// Upload
const result = await ct.upload(fileData, {
  onProgress: (sent, total) => console.log(`${sent}/${total}`),
});

// Download
const downloaded = await ct.download(result.txHashes);
```

## Browser Extension Distribution

Distribute Chrome and Firefox extensions as on-chain inscriptions. The inscription itself is the installer - a self-contained HTML page that fetches extension data from L2 and offers downloads.

```
┌─────────────────────────────────────────────────────────┐
│  Inscription (Ethereum)                                 │
│                                                         │
│  Self-contained HTML that:                              │
│  ├── Shows extension info + download buttons            │
│  ├── Fetches chunks from Base via RPC                   │
│  ├── Reassembles + verifies SHA256                      │
│  └── Downloads as .zip (Chrome) or .xpi (Firefox)       │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

### Upload Extension

```typescript
import { ExtensionUploader } from 'chunktech';
import { createWalletClient, http } from 'viem';
import { base, mainnet } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { readFileSync } from 'fs';

const account = privateKeyToAccount(`0x${process.env.PRIVATE_KEY}`);

const uploader = new ExtensionUploader({
  keyChain: 'ethereum',     // Inscription lives here (1 tx)
  dataChain: 'base',        // Extension data lives here (cheap)
  keyWalletClient: createWalletClient({
    account,
    chain: mainnet,
    transport: http(),
  }),
  dataWalletClient: createWalletClient({
    account,
    chain: base,
    transport: http(),
  }),
});

const result = await uploader.upload({
  name: 'My Extension',
  version: '1.0.0',
  developer: 'vitalik.eth',
  description: 'A censorship-resistant browser extension',
  homepage: 'https://myextension.xyz',
  chrome: readFileSync('dist/chrome.zip'),
  firefox: readFileSync('dist/firefox.xpi'),
}, {
  onProgress: (phase, sent, total) => {
    console.log(`${phase}: ${sent}/${total}`);
  },
});

console.log('Inscription TX:', result.inscriptionTxHash);
// View at: https://ethscriptions.com/ethscriptions/0x...
```

### What Users See

The inscription renders as a download page:

```
╔═══════════════════════════════════════════════════╗
║         My Extension v1.0.0                       ║
║         vitalik.eth                               ║
╚═══════════════════════════════════════════════════╝

A censorship-resistant browser extension

┌─────────────────┐    ┌─────────────────┐
│  Chrome/Brave   │    │    Firefox      │
│   [Detected]    │    │                 │
│  [Download]     │    │  [Download]     │
│   142 KB        │    │   138 KB        │
└─────────────────┘    └─────────────────┘

Installation Instructions:
1. Download the extension
2. Unzip (Chrome) or keep as .xpi (Firefox)
3. Load in developer mode / Install from file
```

### Why This Matters

- **Censorship-resistant** - No app store can remove it
- **Immutable** - Code is permanently on-chain
- **Verifiable** - SHA256 verified on download
- **Self-contained** - The inscription IS the installer
- **Multi-browser** - Chrome, Brave, Edge, Firefox from one inscription

## Cross-Chain Upload

Store bulk data on L2 (cheap), pointer on mainnet (durable):

```typescript
import { CrossChainUploader } from 'chunktech';

const uploader = new CrossChainUploader({
  keyChain: 'ethereum',
  dataChain: 'base',
  keyWalletClient,
  dataWalletClient,
});

const result = await uploader.upload(fileData, {
  format: 'html',
  title: 'My File',
});

// result.keyTxHash = mainnet inscription (self-loading HTML)
// result.dataTxHashes = Base data chunks
```

### Robinhood Chain

Robinhood Chain (an Arbitrum Orbit L2 that pays gas in ETH) works as a data chain, a key chain, or both. viem doesn't define it yet, so ChunkTech exports the chain objects:

```typescript
import { ChunkTech, CrossChainUploader, robinhood } from 'chunktech';
import { createWalletClient, http } from 'viem';

const walletClient = createWalletClient({ account, chain: robinhood, transport: http() });

// Everything on Robinhood Chain
const chunktech = new ChunkTech({ walletClient });

// Or chunks on Robinhood Chain, pointer on Ethereum
const uploader = new CrossChainUploader({
  keyChain: 'ethereum',
  dataChain: 'robinhood',
  keyWalletClient,
  dataWalletClient: walletClient,
});
```

The calldata-rpc directory has no Robinhood Chain entry yet, so the self-loading HTML pages fall back to the public RPC `https://rpc.mainnet.chain.robinhood.com`, which allows browser CORS requests. Use `robinhoodTestnet` (chain id 46630) for testing.

## API Reference

### ChunkTech

Main class for single-chain uploads.

```typescript
const ct = new ChunkTech({
  walletClient: WalletClient,  // viem wallet
  publicClient?: PublicClient, // Optional
  chain?: Chain,               // Auto-detected
  rpcUrl?: string,             // Custom RPC
});

// Upload
const result = await ct.upload(data, {
  encrypt?: boolean,
  keys?: EncryptionKeys,
  recipients?: Recipient[],
  onProgress?: (sent, total) => void,
  confirmations?: number,
});

// Download
const result = await ct.download(txHashes, {
  keys?: EncryptionKeys,
  recipientId?: string,
});
```

### ExtensionUploader

Specialized uploader for browser extensions.

```typescript
const uploader = new ExtensionUploader({
  keyChain: ChainName,   // usually 'ethereum' or 'sepolia'
  dataChain: ChainName,  // usually 'base', 'robinhood', or a testnet
  keyWalletClient: WalletClient,
  dataWalletClient: WalletClient,
  keyRpcUrl?: string,
  dataRpcUrl?: string,
});

const result = await uploader.upload({
  name: string,
  version: string,
  developer: string,
  description?: string,
  homepage?: string,
  chrome?: Uint8Array,
  firefox?: Uint8Array,
}, {
  onProgress?: (phase, sent, total) => void,
  confirmations?: number,
});
```

### CrossChainUploader

General-purpose cross-chain uploader with HTML loader.

```typescript
const uploader = new CrossChainUploader({
  keyChain: ChainName,
  dataChain: ChainName,
  keyWalletClient: WalletClient,
  dataWalletClient: WalletClient,
});

const result = await uploader.upload(data, {
  format?: 'html' | 'json',
  title?: string,
  description?: string,
  mimeType?: string,
});
```

### Low-Level Utilities

```typescript
import {
  // Chunking
  chunkData,
  encodeChunk,
  decodeChunk,
  reassembleChunks,
  ChunkTracker,
  estimateChunks,

  // Sending
  sendChunk,
  sendChunks,
  sendChunksParallel,

  // Tracking
  waitForTransaction,
  waitForTransactions,
  TransactionMonitor,

  // Fetching
  fetchChunk,
  fetchChunks,
  assembleFromHashes,
  StreamingAssembler,

  // Encryption
  generateEncryptionKeys,
  deriveKeysFromSignature,
  encryptForRecipients,
  decryptForRecipient,
} from 'chunktech';
```

## Encryption

Optional X3DH + AES-256-GCM encryption for private data.

```typescript
import { generateEncryptionKeys } from 'chunktech';

const myKeys = await generateEncryptionKeys();

// Upload encrypted
await ct.upload(data, {
  encrypt: true,
  keys: myKeys,
  recipients: [
    { id: 'alice', bundle: aliceKeys.bundle },
  ],
});

// Download encrypted
const result = await ct.download(txHashes, {
  keys: myKeys,
  recipientId: 'sender',
});
```

## Supported Chains

| Chain | ID | Use Case |
|-------|-----|----------|
| Ethereum | 1 | Inscriptions, durability |
| Base | 8453 | Cheap data storage |
| Arbitrum | 42161 | Cheap data storage |
| Robinhood Chain | 4663 | Cheap data storage |
| Sepolia | 11155111 | Testing |
| Base Sepolia | 84532 | Testing |
| Arbitrum Sepolia | 421614 | Testing |
| Robinhood Chain Testnet | 46630 | Testing |

## Cost Estimates

A full 33,333-byte chunk becomes 59,363 bytes of calldata (the chunk is base64-encoded inside base64-encoded JSON). Measured with `eth_estimateGas` on 2026-11-04, ETH at $2,416:

| Data chain | Gas per chunk | Gas price | Per chunk | 500 KB (16 chunks) | 4 MB (126) | 19 MB (598) |
|---|---|---|---|---|---|---|
| Robinhood Chain | 979,680 (includes the L1 posting cost) | 0.021 gwei | ~$0.050 | ~$0.80 | ~$6.30 | ~$30 |
| Base | 2,415,699, plus an L1 data fee of at most ~$0.001 | 0.006 gwei | ~$0.036 | ~$0.58 | ~$4.50 | ~$21.50 |

Gas prices move a lot, so re-estimate before a big upload. Add one key transaction on the key chain (an Ethereum inscription varies with L1 gas).

## How It Works

1. **Chunking** - Files split into 33.3KB pieces with metadata (ID, part, total)
2. **Encoding** - Each chunk → JSON → base64 → prefixed calldata
3. **Sending** - Self-transfer transactions (to == from, value = 0)
4. **Storage** - Calldata stored permanently in transaction history
5. **Retrieval** - Fetch via `eth_getTransactionByHash`, decode, reassemble
6. **Verification** - SHA256 hash checked after reassembly

## On-Chain Viewer Pages

Create standalone HTML pages that fetch, verify, and display on-chain content. Perfect for:
- NPM packages with auditable source
- Browser extensions with install instructions
- Any file needing public verification

### Quick Inscribe

```javascript
import { readFileSync } from 'fs';
import { createWalletClient, http, toHex } from 'viem';
import { base } from 'viem/chains';
import { createHash } from 'crypto';

const zipData = readFileSync('package.zip');
const base64 = zipData.toString('base64');
const sha256 = createHash('sha256').update(zipData).digest('hex');

const dataUri = `data:application/zip;base64,${base64}`;
const calldata = toHex(new TextEncoder().encode(dataUri));

const hash = await walletClient.sendTransaction({
  to: account.address,
  data: calldata,
});

console.log(`TX: ${hash}`);
console.log(`SHA256: ${sha256}`);
```

### Viewer HTML

The viewer fetches from any RPC, verifies SHA256, and displays source:

```
┌─────────────────────────────────────────┐
│  MyPackage v1.0.0                       │
│                                         │
│  [Download]  [Verify On-Chain]          │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ README │ index.ts │ package.json│    │
│  ├─────────────────────────────────┤    │
│  │                                 │    │
│  │  // Source code displayed here  │    │
│  │                                 │    │
│  └─────────────────────────────────┘    │
└─────────────────────────────────────────┘
```

Key features:
- Fetches tx via public RPC (no backend)
- SHA256 verification on download
- Source code tabs for auditing
- Works offline once loaded

See `skill.md` for full implementation details.

## Acknowledgments

- [calldata-rpc](https://github.com/chopperdaddy/calldata-rpc) by [@chopperdaddy](https://github.com/chopperdaddy) - Decentralized RPC endpoint discovery via IPFS and ENS, used in the HTML loaders for reliable chain access.

## License

MIT

## On Logos (LEZ)

ChunkTech also runs on the Logos Execution Zone: [jefdiesel/lez-chunk](https://github.com/jefdiesel/lez-chunk)
stores a file in LEZ v0.4.1 transactions (raw ≤64 KiB pieces, a Merkle-rooted manifest, a `z…` CID that
an LNS name holds), readable with no storage node — e.g. `https://chunktech.lnsweb.online/`.
