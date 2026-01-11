/**
 * ChunkTech - Assembler
 * Fetch and reassemble chunks from on-chain transactions
 */

import type { PublicClient, Hash } from 'viem';
import type { Chunk, DownloadOptions } from './types.js';
import { decodeChunk, reassembleChunks, isEncryptedChunk, ChunkTracker } from './chunker.js';
import { decryptForRecipient } from './crypto.js';

// ============================================================================
// Types
// ============================================================================

export interface FetchResult {
  chunk: Chunk | null;
  hash: Hash;
  encrypted: boolean;
}

// ============================================================================
// Fetching
// ============================================================================

/**
 * Fetch calldata from a transaction
 */
export async function fetchTransaction(
  publicClient: PublicClient,
  hash: Hash
): Promise<string | null> {
  try {
    const tx = await publicClient.getTransaction({ hash });

    if (!tx || !tx.input) {
      return null;
    }

    // Convert hex to string
    return hexToString(tx.input);
  } catch {
    return null;
  }
}

/**
 * Fetch and decode a chunk from a transaction
 */
export async function fetchChunk(
  publicClient: PublicClient,
  hash: Hash
): Promise<FetchResult> {
  const calldata = await fetchTransaction(publicClient, hash);

  if (!calldata) {
    return { chunk: null, hash, encrypted: false };
  }

  const chunk = decodeChunk(calldata);
  const encrypted = isEncryptedChunk(calldata);

  return { chunk, hash, encrypted };
}

/**
 * Fetch multiple chunks from transactions
 */
export async function fetchChunks(
  publicClient: PublicClient,
  hashes: Hash[]
): Promise<FetchResult[]> {
  const results: FetchResult[] = [];

  for (const hash of hashes) {
    const result = await fetchChunk(publicClient, hash);
    results.push(result);
  }

  return results;
}

/**
 * Fetch chunks in parallel
 */
export async function fetchChunksParallel(
  publicClient: PublicClient,
  hashes: Hash[]
): Promise<FetchResult[]> {
  return Promise.all(hashes.map((hash) => fetchChunk(publicClient, hash)));
}

// ============================================================================
// Assembler
// ============================================================================

/**
 * Fetch and reassemble data from transaction hashes
 */
export async function assembleFromHashes(
  publicClient: PublicClient,
  hashes: Hash[],
  options: DownloadOptions = {}
): Promise<Uint8Array | null> {
  const results = await fetchChunksParallel(publicClient, hashes);

  // Extract valid chunks
  const chunks: Chunk[] = [];
  let encrypted = false;

  for (const result of results) {
    if (result.chunk) {
      chunks.push(result.chunk);
      if (result.encrypted) {
        encrypted = true;
      }
    }
  }

  if (chunks.length === 0) {
    return null;
  }

  // Reassemble
  const data = reassembleChunks(chunks);

  if (!data) {
    return null;
  }

  // Decrypt if needed
  if (encrypted && options.keys && options.recipientId) {
    const payload = JSON.parse(new TextDecoder().decode(data));
    return decryptForRecipient(options.recipientId, options.keys, payload);
  }

  return data;
}

// ============================================================================
// Streaming Assembler
// ============================================================================

export class StreamingAssembler {
  private publicClient: PublicClient;
  private tracker = new ChunkTracker();
  private options: DownloadOptions;

  constructor(publicClient: PublicClient, options: DownloadOptions = {}) {
    this.publicClient = publicClient;
    this.options = options;
  }

  /**
   * Add a transaction hash and check for completion
   */
  async addHash(hash: Hash): Promise<Uint8Array | null> {
    const result = await fetchChunk(this.publicClient, hash);

    if (!result.chunk) {
      return null;
    }

    const data = this.tracker.add(result.chunk);

    if (!data) {
      return null;
    }

    // Decrypt if needed
    if (result.encrypted && this.options.keys && this.options.recipientId) {
      const payload = JSON.parse(new TextDecoder().decode(data));
      return decryptForRecipient(this.options.recipientId, this.options.keys, payload);
    }

    return data;
  }

  /**
   * Add multiple transaction hashes
   */
  async addHashes(hashes: Hash[]): Promise<Uint8Array | null> {
    for (const hash of hashes) {
      const result = await this.addHash(hash);
      if (result) {
        return result;
      }
    }
    return null;
  }

  /**
   * Get incomplete chunk sets
   */
  getIncomplete(): Array<{ id: string; have: number; need: number }> {
    return this.tracker.getIncomplete();
  }

  /**
   * Clear all tracked data
   */
  clear(): void {
    this.tracker.clear();
  }
}

// ============================================================================
// Utilities
// ============================================================================

function hexToString(hex: string): string {
  // Remove 0x prefix if present
  const cleanHex = hex.startsWith('0x') ? hex.slice(2) : hex;

  // Convert hex to bytes
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes[i / 2] = parseInt(cleanHex.substr(i, 2), 16);
  }

  // Decode as UTF-8
  return new TextDecoder().decode(bytes);
}
