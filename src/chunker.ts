/**
 * ChunkTech - File Chunking
 * Split files into chunks for on-chain storage
 */

import type { Chunk, ChunkedData, ChunkMetadata } from './types.js';
import { MAX_CHUNK_SIZE, CHUNK_PREFIX, CHUNK_ENCRYPTED_PREFIX } from './types.js';

// ============================================================================
// Chunking
// ============================================================================

/**
 * Generate a random chunk set ID
 */
export function generateChunkId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Split data into chunks
 */
export function chunkData(data: Uint8Array, chunkId?: string): ChunkedData {
  const id = chunkId || generateChunkId();
  const totalChunks = Math.ceil(data.length / MAX_CHUNK_SIZE);
  const chunks: Chunk[] = [];

  for (let i = 0; i < totalChunks; i++) {
    const start = i * MAX_CHUNK_SIZE;
    const end = Math.min(start + MAX_CHUNK_SIZE, data.length);
    const chunkData = data.slice(start, end);

    chunks.push({
      id,
      part: i + 1,
      total: totalChunks,
      data: chunkData,
    });
  }

  return { id, total: totalChunks, chunks };
}

/**
 * Encode chunk to calldata string
 */
export function encodeChunk(chunk: Chunk, encrypted = false): string {
  const prefix = encrypted ? CHUNK_ENCRYPTED_PREFIX : CHUNK_PREFIX;
  const metadata: ChunkMetadata = {
    id: chunk.id,
    part: chunk.part,
    total: chunk.total,
  };

  // Format: prefix + base64(JSON({metadata, data: base64(data)}))
  const payload = {
    ...metadata,
    data: uint8ArrayToBase64(chunk.data),
  };

  return prefix + btoa(JSON.stringify(payload));
}

/**
 * Decode calldata string to chunk
 */
export function decodeChunk(calldata: string): Chunk | null {
  const isEncrypted = calldata.startsWith(CHUNK_ENCRYPTED_PREFIX);
  const isPlain = calldata.startsWith(CHUNK_PREFIX);

  if (!isEncrypted && !isPlain) {
    return null;
  }

  try {
    const prefix = isEncrypted ? CHUNK_ENCRYPTED_PREFIX : CHUNK_PREFIX;
    const base64 = calldata.slice(prefix.length);
    const payload = JSON.parse(atob(base64));

    return {
      id: payload.id,
      part: payload.part,
      total: payload.total,
      data: base64ToUint8Array(payload.data),
    };
  } catch {
    return null;
  }
}

/**
 * Check if calldata is a chunk
 */
export function isChunk(calldata: string): boolean {
  return (
    calldata.startsWith(CHUNK_PREFIX) ||
    calldata.startsWith(CHUNK_ENCRYPTED_PREFIX)
  );
}

/**
 * Check if calldata is an encrypted chunk
 */
export function isEncryptedChunk(calldata: string): boolean {
  return calldata.startsWith(CHUNK_ENCRYPTED_PREFIX);
}

// ============================================================================
// Reassembly
// ============================================================================

/**
 * Reassemble chunks back into original data
 */
export function reassembleChunks(chunks: Chunk[]): Uint8Array | null {
  if (chunks.length === 0) return null;

  // Verify all chunks have same ID
  const id = chunks[0].id;
  if (!chunks.every((c) => c.id === id)) {
    throw new Error('Chunks have mismatched IDs');
  }

  // Verify we have all parts
  const total = chunks[0].total;
  if (chunks.length !== total) {
    return null; // Incomplete
  }

  // Sort by part number
  const sorted = [...chunks].sort((a, b) => a.part - b.part);

  // Verify sequential parts
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].part !== i + 1) {
      throw new Error(`Missing chunk part ${i + 1}`);
    }
  }

  // Calculate total size
  const totalSize = sorted.reduce((sum, c) => sum + c.data.length, 0);

  // Concatenate data
  const result = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of sorted) {
    result.set(chunk.data, offset);
    offset += chunk.data.length;
  }

  return result;
}

// ============================================================================
// Chunk Tracker (streaming reassembly)
// ============================================================================

export class ChunkTracker {
  private chunks = new Map<string, Chunk[]>();

  /**
   * Add a chunk, returns assembled data if complete
   */
  add(chunk: Chunk): Uint8Array | null {
    const existing = this.chunks.get(chunk.id) || [];

    // Avoid duplicates
    if (existing.some((c) => c.part === chunk.part)) {
      return null;
    }

    existing.push(chunk);
    this.chunks.set(chunk.id, existing);

    // Check if complete
    if (existing.length === chunk.total) {
      const result = reassembleChunks(existing);
      if (result !== null) {
        this.chunks.delete(chunk.id); // Clean up
        return result;
      }
    }

    return null;
  }

  /**
   * Get incomplete chunk sets
   */
  getIncomplete(): Array<{ id: string; have: number; need: number }> {
    const result: Array<{ id: string; have: number; need: number }> = [];
    for (const [id, chunks] of this.chunks) {
      result.push({
        id,
        have: chunks.length,
        need: chunks[0].total,
      });
    }
    return result;
  }

  /**
   * Get chunks for a specific ID
   */
  getChunks(id: string): Chunk[] {
    return this.chunks.get(id) || [];
  }

  /**
   * Clear all tracked chunks
   */
  clear(): void {
    this.chunks.clear();
  }
}

// ============================================================================
// Estimation
// ============================================================================

/**
 * Estimate number of chunks needed for data
 */
export function estimateChunks(dataSize: number): number {
  return Math.ceil(dataSize / MAX_CHUNK_SIZE);
}

/**
 * Estimate total calldata size (rough approximation)
 */
export function estimateCalldataSize(dataSize: number): number {
  const numChunks = estimateChunks(dataSize);
  // Base64 expansion ~1.37x + ~100 bytes metadata per chunk
  const perChunkOverhead = 100;
  return Math.ceil(dataSize * 1.37 + numChunks * perChunkOverhead);
}

// ============================================================================
// Utilities
// ============================================================================

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
