/**
 * ChunkTech - On-chain file storage via chunked transactions
 *
 * Store and retrieve files on EVM chains (Ethereum, Base, Arbitrum)
 * using transaction calldata.
 */

import { createPublicClient, http } from 'viem';
import type { WalletClient, PublicClient, Hash, Chain } from 'viem';
import { mainnet, base, arbitrum, sepolia, baseSepolia, arbitrumSepolia } from 'viem/chains';

import type {
  ChunkTechConfig,
  UploadOptions,
  UploadResult,
  DownloadOptions,
  DownloadResult,
  TxStatus,
  EncryptionKeys,
  Recipient,
} from './types.js';

import { chunkData, generateChunkId } from './chunker.js';
import { sendChunks } from './sender.js';
import { waitForTransactions, TransactionMonitor } from './tracker.js';
import { assembleFromHashes, StreamingAssembler } from './assembler.js';
import { encryptForRecipients, decryptForRecipient } from './crypto.js';

// ============================================================================
// Chain Registry
// ============================================================================

const CHAINS: Record<number, Chain> = {
  1: mainnet,
  8453: base,
  42161: arbitrum,
  11155111: sepolia,
  84532: baseSepolia,
  421614: arbitrumSepolia,
};

// ============================================================================
// ChunkTech Class
// ============================================================================

export class ChunkTech {
  private walletClient: WalletClient;
  private publicClient: PublicClient;
  private chain: Chain;

  constructor(config: ChunkTechConfig) {
    this.walletClient = config.walletClient;
    this.chain = config.chain || this.detectChain();

    this.publicClient =
      config.publicClient ||
      createPublicClient({
        chain: this.chain,
        transport: http(config.rpcUrl),
      });
  }

  private detectChain(): Chain {
    const chainId = this.walletClient.chain?.id;
    if (chainId && CHAINS[chainId]) {
      return CHAINS[chainId];
    }
    return base; // Default to Base
  }

  /**
   * Upload data to chain
   */
  async upload(
    data: Uint8Array | ArrayBuffer | string,
    options: UploadOptions = {}
  ): Promise<UploadResult> {
    // Convert input to Uint8Array
    let bytes: Uint8Array;
    if (typeof data === 'string') {
      bytes = new TextEncoder().encode(data);
    } else if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data);
    } else {
      bytes = data;
    }

    // Encrypt if requested
    let payload = bytes;
    let encrypted = false;

    if (options.encrypt && options.keys) {
      const recipients = options.recipients || [];
      const encryptedPayload = await encryptForRecipients(options.keys, recipients, bytes);
      payload = new TextEncoder().encode(JSON.stringify(encryptedPayload));
      encrypted = true;
    }

    // Chunk the data
    const chunked = chunkData(payload);

    // Send chunks
    const results = await sendChunks(this.walletClient, chunked.chunks, {
      onProgress: options.onProgress,
      encrypted,
    });

    // Wait for confirmations
    const confirmations = options.confirmations ?? 1;
    if (confirmations > 0) {
      await waitForTransactions(this.publicClient, results, { confirmations });
    }

    return {
      chunkId: chunked.id,
      txHashes: results.map((r) => r.hash),
      totalChunks: chunked.total,
      totalBytes: bytes.length,
    };
  }

  /**
   * Download data from chain
   */
  async download(
    txHashes: Hash[],
    options: DownloadOptions = {}
  ): Promise<DownloadResult> {
    const data = await assembleFromHashes(this.publicClient, txHashes, options);

    if (!data) {
      throw new Error('Failed to assemble data from transactions');
    }

    // Extract chunk ID from first chunk (if available)
    let chunkId = '';
    try {
      const tx = await this.publicClient.getTransaction({ hash: txHashes[0] });
      if (tx?.input) {
        const calldata = hexToString(tx.input);
        const match = calldata.match(/"id":"([^"]+)"/);
        if (match) {
          chunkId = match[1];
        }
      }
    } catch {
      // Ignore - chunkId is optional
    }

    return {
      data,
      chunkId,
      totalChunks: txHashes.length,
    };
  }

  /**
   * Get a streaming assembler for progressive downloads
   */
  getStreamingAssembler(options: DownloadOptions = {}): StreamingAssembler {
    return new StreamingAssembler(this.publicClient, options);
  }

  /**
   * Get a transaction monitor for tracking uploads
   */
  getTransactionMonitor(options: { pollInterval?: number; confirmations?: number } = {}): TransactionMonitor {
    return new TransactionMonitor(this.publicClient, options);
  }

  /**
   * Estimate chunks needed for data
   */
  estimateChunks(dataSize: number): number {
    return Math.ceil(dataSize / 33333);
  }

  /**
   * Get the current chain
   */
  getChain(): Chain {
    return this.chain;
  }

  /**
   * Get the public client
   */
  getPublicClient(): PublicClient {
    return this.publicClient;
  }
}

// ============================================================================
// Exports
// ============================================================================

// Main class
export { ChunkTech as default };

// Types
export type {
  ChunkTechConfig,
  UploadOptions,
  UploadResult,
  DownloadOptions,
  DownloadResult,
  TxStatus,
  EncryptionKeys,
  Recipient,
  Chunk,
  ChunkedData,
  ChunkMetadata,
} from './types.js';

// Chunking utilities
export {
  chunkData,
  encodeChunk,
  decodeChunk,
  reassembleChunks,
  isChunk,
  isEncryptedChunk,
  generateChunkId,
  estimateChunks,
  estimateCalldataSize,
  ChunkTracker,
} from './chunker.js';

// Sender utilities
export { sendChunk, sendChunks, sendChunksParallel } from './sender.js';
export type { SendResult, SendOptions } from './sender.js';

// Tracker utilities
export {
  waitForTransaction,
  waitForTransactions,
  checkTransactionStatus,
  TransactionMonitor,
} from './tracker.js';
export type { TrackerOptions } from './types.js';

// Assembler utilities
export {
  fetchTransaction,
  fetchChunk,
  fetchChunks,
  fetchChunksParallel,
  assembleFromHashes,
  StreamingAssembler,
} from './assembler.js';
export type { FetchResult } from './assembler.js';

// Crypto utilities (optional)
export {
  generateKeyPair,
  generateEncryptionKeys,
  deriveKeysFromSignature,
  encryptForRecipients,
  decryptForRecipient,
  toHex,
  fromHex,
  bundleToHex,
  bundleFromHex,
} from './crypto.js';

// Constants
export { MAX_CHUNK_SIZE, CHUNK_PREFIX, CHUNK_ENCRYPTED_PREFIX, SUPPORTED_CHAINS } from './types.js';

// Cross-chain utilities
export { CrossChainUploader, generateHtmlLoader } from './crosschain.js';
export type {
  ChainName,
  CrossChainConfig,
  CrossChainUploadOptions,
  CrossChainUploadResult,
  CrossChainManifest,
} from './types.js';

// Extension utilities
export { generateExtensionLoader } from './extension-loader.js';
export type {
  ExtensionBuild,
  ExtensionManifest,
  ExtensionLoaderOptions,
} from './extension-loader.js';

export { ExtensionUploader } from './extension-uploader.js';
export type {
  ExtensionUploaderConfig,
  ExtensionUploadInput,
  ExtensionUploadResult,
  UploadProgressPhase,
} from './extension-uploader.js';

// ============================================================================
// Utilities
// ============================================================================

function hexToString(hex: string): string {
  const cleanHex = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes[i / 2] = parseInt(cleanHex.substr(i, 2), 16);
  }
  return new TextDecoder().decode(bytes);
}
