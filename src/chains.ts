/**
 * ChunkTech - Chain Registry
 * One place for every chain ChunkTech can read from and write to.
 */

import { defineChain } from 'viem';
import type { Chain } from 'viem';
import { mainnet, base, arbitrum, sepolia, baseSepolia, arbitrumSepolia } from 'viem/chains';

import type { ChainName } from './types.js';

// ============================================================================
// Robinhood Chain (Arbitrum Orbit L2, ETH gas)
// viem has no built-in definition yet, so we define it here.
// ============================================================================

export const robinhood = defineChain({
  id: 4663,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.mainnet.chain.robinhood.com'] },
  },
  blockExplorers: {
    default: { name: 'Blockscout', url: 'https://robinhoodchain.blockscout.com' },
  },
});

export const robinhoodTestnet = defineChain({
  id: 46630,
  name: 'Robinhood Chain Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://rpc.testnet.chain.robinhood.com'] },
  },
  testnet: true,
});

// ============================================================================
// Lookups
// ============================================================================

export const CHAINS_BY_NAME: Record<ChainName, Chain> = {
  ethereum: mainnet,
  base,
  arbitrum,
  robinhood,
  sepolia,
  baseSepolia,
  arbitrumSepolia,
  robinhoodTestnet,
};

export const CHAINS_BY_ID: Record<number, Chain> = Object.fromEntries(
  Object.values(CHAINS_BY_NAME).map((c) => [c.id, c])
);

/**
 * Public RPCs that the self-loading HTML pages use when calldata-rpc
 * (https://github.com/chopperdaddy/calldata-rpc) has no entry for a chain.
 * Every URL here must allow browser CORS requests.
 */
export const FALLBACK_RPCS: Record<number, string[]> = {
  [robinhood.id]: ['https://rpc.mainnet.chain.robinhood.com'],
};

/**
 * Testnet RPCs: the HTML loaders use these directly and skip discovery.
 */
export const TESTNET_RPCS: Record<number, string[]> = {
  [sepolia.id]: ['https://rpc.sepolia.org'],
  [baseSepolia.id]: ['https://sepolia.base.org'],
  [arbitrumSepolia.id]: ['https://sepolia-rollup.arbitrum.io/rpc'],
  [robinhoodTestnet.id]: ['https://rpc.testnet.chain.robinhood.com'],
};

export function getChainName(chainId: number): string {
  return CHAINS_BY_ID[chainId]?.name ?? `Chain ${chainId}`;
}
