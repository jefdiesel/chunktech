/**
 * ChunkTech - Extension Uploader
 * Upload Chrome + Firefox builds to Base, create inscription on Ethereum
 */

import { createPublicClient, http } from 'viem';
import type { WalletClient, Hash } from 'viem';
import { mainnet, base, sepolia, baseSepolia } from 'viem/chains';

import type { ExtensionManifest, ExtensionBuild, ExtensionLoaderOptions } from './extension-loader.js';
import { generateExtensionLoader } from './extension-loader.js';
import { chunkData } from './chunker.js';
import { sendChunks } from './sender.js';
import { waitForTransactions } from './tracker.js';
import { SUPPORTED_CHAINS, type ChainName } from './types.js';

// ============================================================================
// Types
// ============================================================================

export interface ExtensionUploaderConfig {
  /** Wallet for the inscription (mainnet/sepolia) */
  keyWalletClient: WalletClient;
  /** Wallet for data storage (base/baseSepolia) */
  dataWalletClient: WalletClient;
  /** Chain for inscription */
  keyChain: 'ethereum' | 'sepolia';
  /** Chain for data */
  dataChain: 'base' | 'baseSepolia';
  /** Custom RPC URLs */
  keyRpcUrl?: string;
  dataRpcUrl?: string;
}

export interface ExtensionUploadInput {
  /** Extension name */
  name: string;
  /** Extension version (e.g., "1.2.0") */
  version: string;
  /** Developer address or ENS */
  developer: string;
  /** Description */
  description?: string;
  /** Homepage URL */
  homepage?: string;
  /** Chrome build (zipped extension folder) */
  chrome?: Uint8Array | ArrayBuffer;
  /** Firefox build (.xpi file) */
  firefox?: Uint8Array | ArrayBuffer;
}

export interface ExtensionUploadResult {
  /** Inscription transaction hash (the "installer") */
  inscriptionTxHash: Hash;
  /** Chain ID for inscription */
  inscriptionChainId: number;
  /** Chrome build tx hashes (if uploaded) */
  chromeTxHashes?: Hash[];
  /** Firefox build tx hashes (if uploaded) */
  firefoxTxHashes?: Hash[];
  /** Data chain ID */
  dataChainId: number;
  /** Full manifest */
  manifest: ExtensionManifest;
}

export type UploadProgressPhase = 'chrome' | 'firefox' | 'inscription';

// ============================================================================
// Uploader Class
// ============================================================================

const CHAINS = {
  ethereum: mainnet,
  base: base,
  sepolia: sepolia,
  baseSepolia: baseSepolia,
};

export class ExtensionUploader {
  private keyWalletClient: WalletClient;
  private dataWalletClient: WalletClient;
  private keyPublicClient: any;
  private dataPublicClient: any;
  private keyChain: 'ethereum' | 'sepolia';
  private dataChain: 'base' | 'baseSepolia';

  constructor(config: ExtensionUploaderConfig) {
    this.keyChain = config.keyChain;
    this.dataChain = config.dataChain;
    this.keyWalletClient = config.keyWalletClient;
    this.dataWalletClient = config.dataWalletClient;

    this.keyPublicClient = createPublicClient({
      chain: CHAINS[config.keyChain],
      transport: http(config.keyRpcUrl),
    });

    this.dataPublicClient = createPublicClient({
      chain: CHAINS[config.dataChain],
      transport: http(config.dataRpcUrl),
    });
  }

  /**
   * Upload extension builds and create inscription
   */
  async upload(
    input: ExtensionUploadInput,
    options: {
      onProgress?: (phase: UploadProgressPhase, sent: number, total: number) => void;
      confirmations?: number;
    } = {}
  ): Promise<ExtensionUploadResult> {
    const { onProgress, confirmations = 1 } = options;

    if (!input.chrome && !input.firefox) {
      throw new Error('At least one build (chrome or firefox) is required');
    }

    const manifest: ExtensionManifest = {
      version: 1,
      name: input.name,
      extVersion: input.version,
      developer: input.developer,
      description: input.description,
      homepage: input.homepage,
      dataChainId: SUPPORTED_CHAINS[this.dataChain].id,
      dataChain: this.dataChain,
      timestamp: Date.now(),
    };

    let chromeTxHashes: Hash[] | undefined;
    let firefoxTxHashes: Hash[] | undefined;

    // Upload Chrome build
    if (input.chrome) {
      const bytes = toUint8Array(input.chrome);
      const build = await this.uploadBuild(bytes, 'chrome', onProgress, confirmations);
      manifest.chrome = build.meta;
      chromeTxHashes = build.txHashes;
    }

    // Upload Firefox build
    if (input.firefox) {
      const bytes = toUint8Array(input.firefox);
      const build = await this.uploadBuild(bytes, 'firefox', onProgress, confirmations);
      manifest.firefox = build.meta;
      firefoxTxHashes = build.txHashes;
    }

    // Generate and upload inscription
    const inscriptionCalldata = generateExtensionLoader(manifest);
    const inscriptionTxHash = await this.sendInscription(inscriptionCalldata);

    if (onProgress) {
      onProgress('inscription', 1, 1);
    }

    // Wait for inscription confirmation
    if (confirmations > 0) {
      await this.keyPublicClient.waitForTransactionReceipt({
        hash: inscriptionTxHash,
        confirmations,
      });
    }

    return {
      inscriptionTxHash,
      inscriptionChainId: SUPPORTED_CHAINS[this.keyChain].id,
      chromeTxHashes,
      firefoxTxHashes,
      dataChainId: SUPPORTED_CHAINS[this.dataChain].id,
      manifest,
    };
  }

  private async uploadBuild(
    data: Uint8Array,
    phase: 'chrome' | 'firefox',
    onProgress?: (phase: UploadProgressPhase, sent: number, total: number) => void,
    confirmations: number = 1
  ): Promise<{ meta: ExtensionBuild; txHashes: Hash[] }> {
    const sha256 = await computeSha256(data);
    const chunked = chunkData(data);

    const results = await sendChunks(this.dataWalletClient, chunked.chunks, {
      onProgress: onProgress
        ? (sent, total) => onProgress(phase, sent, total)
        : undefined,
    });

    const txHashes = results.map((r) => r.hash);

    if (confirmations > 0) {
      await waitForTransactions(this.dataPublicClient, results, { confirmations });
    }

    return {
      meta: {
        txHashes,
        sha256,
        size: data.length,
        chunks: chunked.total,
      },
      txHashes,
    };
  }

  private async sendInscription(calldata: string): Promise<Hash> {
    const account = this.keyWalletClient.account;
    if (!account) {
      throw new Error('WalletClient must have an account');
    }

    const hexData = stringToHex(calldata);

    return this.keyWalletClient.sendTransaction({
      account,
      chain: this.keyWalletClient.chain,
      to: account.address,
      value: 0n,
      data: hexData as `0x${string}`,
    });
  }
}

// ============================================================================
// Utilities
// ============================================================================

function toUint8Array(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof ArrayBuffer ? new Uint8Array(data) : data;
}

async function computeSha256(data: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function stringToHex(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return '0x' + Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
