/**
 * ChunkTech - Transaction Tracker
 * Monitor transaction confirmations
 */

import type { PublicClient, Hash } from 'viem';
import type { TxStatus, TrackerOptions } from './types.js';
import type { SendResult } from './sender.js';

// ============================================================================
// Tracker
// ============================================================================

/**
 * Wait for a single transaction to be confirmed
 */
export async function waitForTransaction(
  publicClient: PublicClient,
  hash: Hash,
  confirmations = 1
): Promise<TxStatus> {
  const receipt = await publicClient.waitForTransactionReceipt({
    hash,
    confirmations,
  });

  return {
    hash,
    part: 0, // Will be set by caller if needed
    status: receipt.status === 'success' ? 'confirmed' : 'failed',
    blockNumber: receipt.blockNumber,
    confirmations,
  };
}

/**
 * Wait for multiple transactions to be confirmed
 */
export async function waitForTransactions(
  publicClient: PublicClient,
  results: SendResult[],
  options: TrackerOptions = {}
): Promise<TxStatus[]> {
  const {
    confirmations = 1,
    onStatus,
    timeout = 300000,
  } = options;

  const startTime = Date.now();
  const statuses: TxStatus[] = [];

  for (const result of results) {
    // Check timeout
    if (Date.now() - startTime > timeout) {
      throw new Error('Transaction confirmation timeout');
    }

    try {
      const receipt = await publicClient.waitForTransactionReceipt({
        hash: result.hash,
        confirmations,
        timeout,
      });

      const status: TxStatus = {
        hash: result.hash,
        part: result.part,
        status: receipt.status === 'success' ? 'confirmed' : 'failed',
        blockNumber: receipt.blockNumber,
        confirmations,
      };

      statuses.push(status);

      if (onStatus) {
        onStatus(status);
      }
    } catch (error) {
      const status: TxStatus = {
        hash: result.hash,
        part: result.part,
        status: 'failed',
      };

      statuses.push(status);

      if (onStatus) {
        onStatus(status);
      }
    }
  }

  return statuses;
}

/**
 * Poll transaction status without blocking
 */
export async function checkTransactionStatus(
  publicClient: PublicClient,
  hash: Hash
): Promise<TxStatus> {
  try {
    const receipt = await publicClient.getTransactionReceipt({ hash });

    if (receipt) {
      const currentBlock = await publicClient.getBlockNumber();
      const confirmations = Number(currentBlock - receipt.blockNumber);

      return {
        hash,
        part: 0,
        status: receipt.status === 'success' ? 'confirmed' : 'failed',
        blockNumber: receipt.blockNumber,
        confirmations,
      };
    }

    return {
      hash,
      part: 0,
      status: 'pending',
    };
  } catch {
    return {
      hash,
      part: 0,
      status: 'pending',
    };
  }
}

// ============================================================================
// Transaction Monitor
// ============================================================================

export class TransactionMonitor {
  private publicClient: PublicClient;
  private pending = new Map<Hash, SendResult>();
  private confirmed = new Map<Hash, TxStatus>();
  private pollInterval: number;
  private requiredConfirmations: number;

  constructor(
    publicClient: PublicClient,
    options: { pollInterval?: number; confirmations?: number } = {}
  ) {
    this.publicClient = publicClient;
    this.pollInterval = options.pollInterval || 2000;
    this.requiredConfirmations = options.confirmations || 1;
  }

  /**
   * Add transactions to monitor
   */
  add(results: SendResult[]): void {
    for (const result of results) {
      this.pending.set(result.hash, result);
    }
  }

  /**
   * Check all pending transactions once
   */
  async poll(): Promise<{
    pending: SendResult[];
    confirmed: TxStatus[];
    failed: TxStatus[];
  }> {
    const pending: SendResult[] = [];
    const confirmed: TxStatus[] = [];
    const failed: TxStatus[] = [];

    for (const [hash, result] of this.pending) {
      const status = await checkTransactionStatus(this.publicClient, hash);
      status.part = result.part;

      if (status.status === 'confirmed' && (status.confirmations || 0) >= this.requiredConfirmations) {
        this.pending.delete(hash);
        this.confirmed.set(hash, status);
        confirmed.push(status);
      } else if (status.status === 'failed') {
        this.pending.delete(hash);
        failed.push(status);
      } else {
        pending.push(result);
      }
    }

    return { pending, confirmed, failed };
  }

  /**
   * Wait for all transactions to confirm
   */
  async waitForAll(
    onStatus?: (status: TxStatus) => void,
    timeout = 300000
  ): Promise<TxStatus[]> {
    const startTime = Date.now();
    const results: TxStatus[] = [];

    while (this.pending.size > 0) {
      if (Date.now() - startTime > timeout) {
        throw new Error('Transaction confirmation timeout');
      }

      const { confirmed, failed } = await this.poll();

      for (const status of [...confirmed, ...failed]) {
        results.push(status);
        if (onStatus) {
          onStatus(status);
        }
      }

      if (this.pending.size > 0) {
        await sleep(this.pollInterval);
      }
    }

    return results;
  }

  /**
   * Get current status
   */
  getStatus(): {
    pending: number;
    confirmed: number;
    total: number;
  } {
    return {
      pending: this.pending.size,
      confirmed: this.confirmed.size,
      total: this.pending.size + this.confirmed.size,
    };
  }

  /**
   * Get all confirmed transactions
   */
  getConfirmed(): TxStatus[] {
    return Array.from(this.confirmed.values());
  }

  /**
   * Clear all tracking
   */
  clear(): void {
    this.pending.clear();
    this.confirmed.clear();
  }
}

// ============================================================================
// Utilities
// ============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
