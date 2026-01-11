#!/usr/bin/env node
/**
 * Inscribe story.md gzipped onto Base
 *
 * Usage: node inscribe-story.js
 * Requires: PRIVATE_KEY in .env
 */

import { createWalletClient, createPublicClient, http, toHex } from 'viem';
import { base } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { readFileSync } from 'fs';
import { gzipSync } from 'zlib';

// Load env
const envFile = readFileSync('.env', 'utf8');
const env = Object.fromEntries(
  envFile.split('\n')
    .filter(line => line && !line.startsWith('#'))
    .map(line => line.split('=').map(s => s.trim()))
);

const PRIVATE_KEY = env.PRIVATE_KEY;
if (!PRIVATE_KEY) {
  console.error('Missing PRIVATE_KEY in .env');
  process.exit(1);
}

async function main() {
  // Read and gzip the story
  const story = readFileSync('story.md', 'utf8');
  const gzipped = gzipSync(Buffer.from(story));

  console.log(`Story size: ${story.length} bytes`);
  console.log(`Gzipped size: ${gzipped.length} bytes`);

  // Create wallet
  const account = privateKeyToAccount(PRIVATE_KEY);
  console.log(`Wallet: ${account.address}`);

  const walletClient = createWalletClient({
    account,
    chain: base,
    transport: http(),
  });

  const publicClient = createPublicClient({
    chain: base,
    transport: http(),
  });

  // Check balance
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Balance: ${Number(balance) / 1e18} ETH`);

  // Estimate gas
  const gasPrice = await publicClient.getGasPrice();
  const estimatedGas = 21000n + BigInt(gzipped.length) * 16n; // Base + calldata cost
  const estimatedCost = gasPrice * estimatedGas;
  console.log(`Estimated cost: ${Number(estimatedCost) / 1e18} ETH`);

  if (balance < estimatedCost) {
    console.error('Insufficient balance');
    process.exit(1);
  }

  // Send inscription tx (send to self with gzipped data as calldata)
  console.log('\nSending inscription transaction...');

  const hash = await walletClient.sendTransaction({
    to: account.address, // self-inscription
    data: toHex(gzipped),
    value: 0n,
  });

  console.log(`Transaction hash: ${hash}`);
  console.log(`BaseScan: https://basescan.org/tx/${hash}`);

  // Wait for confirmation
  console.log('\nWaiting for confirmation...');
  const receipt = await publicClient.waitForTransactionReceipt({ hash });

  console.log(`Confirmed in block ${receipt.blockNumber}`);
  console.log(`Gas used: ${receipt.gasUsed}`);
  console.log(`\nView the story at:`);
  console.log(`story.html?tx=${hash}`);
}

main().catch(console.error);
