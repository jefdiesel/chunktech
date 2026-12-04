/**
 * ChunkTech - Type Definitions
 */

import type { WalletClient, PublicClient, Hash, Chain } from 'viem';

// ============================================================================
// Chain Configuration
// ============================================================================

export interface ChainConfig {
  id: number;
  name: string;
  rpcUrl?: string;
}

export const SUPPORTED_CHAINS: Record<string, ChainConfig> = {
  ethereum: { id: 1, name: 'Ethereum' },
  base: { id: 8453, name: 'Base' },
  arbitrum: { id: 42161, name: 'Arbitrum One' },
  robinhood: { id: 4663, name: 'Robinhood Chain' },
  sepolia: { id: 11155111, name: 'Sepolia' },
  baseSepolia: { id: 84532, name: 'Base Sepolia' },
  arbitrumSepolia: { id: 421614, name: 'Arbitrum Sepolia' },
  robinhoodTestnet: { id: 46630, name: 'Robinhood Chain Testnet' },
};

// ============================================================================
// Core Types
// ============================================================================

export interface ChunkTechConfig {
  /** Wallet client for signing transactions */
  walletClient: WalletClient;
  /** Public client for reading from chain (optional, created from walletClient if not provided) */
  publicClient?: PublicClient;
  /** Chain to use */
  chain?: Chain;
  /** Custom RPC URL */
  rpcUrl?: string;
}

export interface ChunkMetadata {
  /** Unique chunk set ID (hex) */
  id: string;
  /** 1-indexed chunk number */
  part: number;
  /** Total chunks in set */
  total: number;
}

export interface Chunk extends ChunkMetadata {
  /** Raw chunk data (Uint8Array) */
  data: Uint8Array;
}

export interface ChunkedData {
  /** Chunk set ID */
  id: string;
  /** Total number of chunks */
  total: number;
  /** Chunks ready to send */
  chunks: Chunk[];
}

// ============================================================================
// Upload Types
// ============================================================================

export interface UploadOptions {
  /** Enable encryption (requires crypto module) */
  encrypt?: boolean;
  /** Encryption keys (required if encrypt: true) */
  keys?: EncryptionKeys;
  /** Recipients for encrypted data */
  recipients?: Recipient[];
  /** Progress callback */
  onProgress?: (sent: number, total: number) => void;
  /** Wait for confirmations (default: 1) */
  confirmations?: number;
}

export interface UploadResult {
  /** Unique chunk set ID */
  chunkId: string;
  /** Transaction hashes for each chunk */
  txHashes: Hash[];
  /** Total chunks sent */
  totalChunks: number;
  /** Total bytes uploaded */
  totalBytes: number;
}

// ============================================================================
// Download Types
// ============================================================================

export interface DownloadOptions {
  /** Decryption keys (required if data was encrypted) */
  keys?: EncryptionKeys;
  /** Your recipient ID (required if data was encrypted) */
  recipientId?: string;
}

export interface DownloadResult {
  /** Reassembled file data */
  data: Uint8Array;
  /** Chunk set ID */
  chunkId: string;
  /** Total chunks retrieved */
  totalChunks: number;
}

// ============================================================================
// Transaction Types
// ============================================================================

export interface TxStatus {
  /** Transaction hash */
  hash: Hash;
  /** Chunk part number */
  part: number;
  /** Transaction status */
  status: 'pending' | 'confirmed' | 'failed';
  /** Block number (if confirmed) */
  blockNumber?: bigint;
  /** Confirmations count */
  confirmations?: number;
}

export interface TrackerOptions {
  /** Required confirmations (default: 1) */
  confirmations?: number;
  /** Poll interval in ms (default: 2000) */
  pollInterval?: number;
  /** Timeout in ms (default: 300000 = 5 min) */
  timeout?: number;
  /** Status update callback */
  onStatus?: (status: TxStatus) => void;
}

// ============================================================================
// Encryption Types (Optional)
// ============================================================================

export interface KeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

export interface KeyBundle {
  identityKey: Uint8Array;
  signedPreKey: Uint8Array;
}

export interface EncryptionKeys {
  identity: KeyPair;
  signedPreKey: KeyPair;
  bundle: KeyBundle;
}

export interface Recipient {
  id: string;
  bundle: KeyBundle;
}

export interface EncryptedPayload {
  version: number;
  senderIdentityKey: string;
  iv: string;
  ciphertext: string;
  authTag: string;
  keys: WrappedKey[];
}

export interface WrappedKey {
  recipientId: string;
  recipientIdentityKey: string;
  ephemeralKey: string;
  wrappedKey: string;
  iv: string;
  authTag: string;
}

// ============================================================================
// Constants
// ============================================================================

/** Maximum chunk size in bytes (33.3KB) */
export const MAX_CHUNK_SIZE = 33333;

/** Chunk data prefix for identification */
export const CHUNK_PREFIX = 'data:chunk,';

/** Encrypted chunk prefix */
export const CHUNK_ENCRYPTED_PREFIX = 'data:chunk-enc,';

// ============================================================================
// Cross-Chain Types
// ============================================================================

export type ChainName =
  | 'ethereum'
  | 'base'
  | 'arbitrum'
  | 'robinhood'
  | 'sepolia'
  | 'baseSepolia'
  | 'arbitrumSepolia'
  | 'robinhoodTestnet';

export interface CrossChainConfig {
  /** Chain for the key/manifest transaction */
  keyChain: ChainName;
  /** Chain for bulk data chunks */
  dataChain: ChainName;
  /** Wallet client for key chain */
  keyWalletClient: WalletClient;
  /** Wallet client for data chain */
  dataWalletClient: WalletClient;
  /** RPC URL for key chain (optional) */
  keyRpcUrl?: string;
  /** RPC URL for data chain (optional) */
  dataRpcUrl?: string;
}

export interface CrossChainUploadOptions {
  /** Output format: 'html' for self-loading inscription, 'json' for manifest only */
  format?: 'html' | 'json';
  /** Title for HTML output */
  title?: string;
  /** Description for HTML output */
  description?: string;
  /** MIME type of the data */
  mimeType?: string;
  /** Progress callback */
  onProgress?: (phase: 'data' | 'key', sent: number, total: number) => void;
  /** Wait for confirmations (default: 1) */
  confirmations?: number;
}

export interface CrossChainUploadResult {
  /** Key transaction hash (on keyChain) */
  keyTxHash: Hash;
  /** Key chain ID */
  keyChainId: number;
  /** Data transaction hashes (on dataChain) */
  dataTxHashes: Hash[];
  /** Data chain ID */
  dataChainId: number;
  /** Chunk set ID */
  chunkId: string;
  /** Total chunks (including embedded) */
  totalChunks: number;
  /** Total bytes */
  totalBytes: number;
  /** SHA256 hash of original data */
  sha256: string;
}

export interface CrossChainManifest {
  /** ChunkTech version */
  version: number;
  /** Chunk set ID */
  chunkId: string;
  /** SHA256 of original data */
  sha256: string;
  /** Original file size */
  size: number;
  /** MIME type */
  mimeType: string;
  /** Data chain ID */
  dataChainId: number;
  /** Data chain name */
  dataChain: string;
  /** Total chunks */
  totalChunks: number;
  /** Transaction hashes for ALL data chunks on L2 */
  dataTxHashes: Hash[];
  /** Timestamp */
  timestamp: number;
}
