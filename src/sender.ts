/**
 * ChunkTech - Transaction Sender
 * Broadcast chunks as calldata transactions
 */

import type { WalletClient, Hash, Account, Chain } from 'viem';
import type { Chunk, UploadOptions } from './types.js';
import { encodeChunk } from './chunker.js';

// ============================================================================
// Types
// ============================================================================

export interface SendResult {
  hash: Hash;
  part: number;
  total: number;
}

export interface SendOptions {
  /** Progress callback */
  onProgress?: (sent: number, total: number) => void;
  /** Whether chunks are encrypted */
  encrypted?: boolean;
}

// ============================================================================
// Sender
// ============================================================================

/**
 * Send a single chunk as a transaction
 */
export async function sendChunk(
  walletClient: WalletClient,
  chunk: Chunk,
  encrypted = false
): Promise<Hash> {
  const calldata = encodeChunk(chunk, encrypted);
  const hexData = stringToHex(calldata);

  const account = walletClient.account;
  if (!account) {
    throw new Error('WalletClient must have an account');
  }

  // Self-transfer with calldata
  const hash = await walletClient.sendTransaction({
    account,
    chain: walletClient.chain,
    to: account.address,
    value: 0n,
    data: hexData as `0x${string}`,
  });

  return hash;
}

/**
 * Send all chunks as transactions
 */
export async function sendChunks(
  walletClient: WalletClient,
  chunks: Chunk[],
  options: SendOptions = {}
): Promise<SendResult[]> {
  const { onProgress, encrypted = false } = options;
  const results: SendResult[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const hash = await sendChunk(walletClient, chunk, encrypted);

    results.push({
      hash,
      part: chunk.part,
      total: chunk.total,
    });

    if (onProgress) {
      onProgress(i + 1, chunks.length);
    }
  }

  return results;
}

/**
 * Send chunks in parallel (faster but may cause nonce issues)
 */
export async function sendChunksParallel(
  walletClient: WalletClient,
  chunks: Chunk[],
  options: SendOptions = {}
): Promise<SendResult[]> {
  const { onProgress, encrypted = false } = options;
  let completed = 0;

  const promises = chunks.map(async (chunk) => {
    const hash = await sendChunk(walletClient, chunk, encrypted);

    completed++;
    if (onProgress) {
      onProgress(completed, chunks.length);
    }

    return {
      hash,
      part: chunk.part,
      total: chunk.total,
    };
  });

  return Promise.all(promises);
}

// ============================================================================
// Utilities
// ============================================================================

function stringToHex(str: string): `0x${string}` {
  const bytes = new TextEncoder().encode(str);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `0x${hex}`;
}
