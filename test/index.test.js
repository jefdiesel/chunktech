/**
 * ChunkTech Tests
 */

import assert from 'assert';

// Build first: npm run build
import {
  chunkData,
  encodeChunk,
  decodeChunk,
  reassembleChunks,
  isChunk,
  estimateChunks,
  ChunkTracker,
  MAX_CHUNK_SIZE,
  SUPPORTED_CHAINS,
  CHAINS_BY_NAME,
  CHAINS_BY_ID,
  getChainName,
  generateHtmlLoader,
  generateExtensionLoader,
} from '../dist/index.js';

// ============================================================================
// Test Helpers
// ============================================================================

function generateTestData(size) {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    data[i] = i % 256;
  }
  return data;
}

function runTest(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(`  ${error.message}`);
    process.exitCode = 1;
  }
}

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(`  ${error.message}`);
    process.exitCode = 1;
  }
}

// ============================================================================
// Tests
// ============================================================================

console.log('\n=== ChunkTech Tests ===\n');

// Chunking Tests
console.log('--- Chunking ---');

runTest('chunkData splits small data into single chunk', () => {
  const data = generateTestData(1000);
  const result = chunkData(data);

  assert.strictEqual(result.total, 1);
  assert.strictEqual(result.chunks.length, 1);
  assert.strictEqual(result.chunks[0].part, 1);
  assert.strictEqual(result.chunks[0].total, 1);
  assert.deepStrictEqual(result.chunks[0].data, data);
});

runTest('chunkData splits large data into multiple chunks', () => {
  const size = MAX_CHUNK_SIZE * 3 + 1000; // 3+ chunks
  const data = generateTestData(size);
  const result = chunkData(data);

  assert.strictEqual(result.total, 4);
  assert.strictEqual(result.chunks.length, 4);

  // Verify parts are numbered correctly
  for (let i = 0; i < result.chunks.length; i++) {
    assert.strictEqual(result.chunks[i].part, i + 1);
    assert.strictEqual(result.chunks[i].total, 4);
  }
});

runTest('chunkData generates unique IDs', () => {
  const data = generateTestData(100);
  const result1 = chunkData(data);
  const result2 = chunkData(data);

  assert.notStrictEqual(result1.id, result2.id);
});

runTest('chunkData uses provided ID', () => {
  const data = generateTestData(100);
  const customId = 'my-custom-id-12345';
  const result = chunkData(data, customId);

  assert.strictEqual(result.id, customId);
});

// Encoding Tests
console.log('\n--- Encoding ---');

runTest('encodeChunk creates valid calldata', () => {
  const data = generateTestData(100);
  const chunked = chunkData(data);
  const calldata = encodeChunk(chunked.chunks[0]);

  assert(calldata.startsWith('data:chunk,'));
  assert(isChunk(calldata));
});

runTest('decodeChunk reverses encodeChunk', () => {
  const data = generateTestData(100);
  const chunked = chunkData(data);
  const original = chunked.chunks[0];
  const calldata = encodeChunk(original);
  const decoded = decodeChunk(calldata);

  assert.strictEqual(decoded.id, original.id);
  assert.strictEqual(decoded.part, original.part);
  assert.strictEqual(decoded.total, original.total);
  assert.deepStrictEqual(decoded.data, original.data);
});

runTest('decodeChunk returns null for invalid calldata', () => {
  assert.strictEqual(decodeChunk('invalid data'), null);
  assert.strictEqual(decodeChunk('data:wrap,xyz'), null);
});

// Reassembly Tests
console.log('\n--- Reassembly ---');

runTest('reassembleChunks reconstructs original data', () => {
  const original = generateTestData(MAX_CHUNK_SIZE * 2 + 5000);
  const chunked = chunkData(original);
  const reassembled = reassembleChunks(chunked.chunks);

  assert.deepStrictEqual(reassembled, original);
});

runTest('reassembleChunks works with out-of-order chunks', () => {
  const original = generateTestData(MAX_CHUNK_SIZE * 3);
  const chunked = chunkData(original);

  // Shuffle chunks
  const shuffled = [...chunked.chunks].sort(() => Math.random() - 0.5);
  const reassembled = reassembleChunks(shuffled);

  assert.deepStrictEqual(reassembled, original);
});

runTest('reassembleChunks returns null for incomplete set', () => {
  const original = generateTestData(MAX_CHUNK_SIZE * 3);
  const chunked = chunkData(original);

  // Remove one chunk
  const incomplete = chunked.chunks.slice(0, -1);
  const result = reassembleChunks(incomplete);

  assert.strictEqual(result, null);
});

// ChunkTracker Tests
console.log('\n--- ChunkTracker ---');

runTest('ChunkTracker assembles chunks progressively', () => {
  const original = generateTestData(MAX_CHUNK_SIZE * 3);
  const chunked = chunkData(original);
  const tracker = new ChunkTracker();

  // Add chunks one by one
  let result = null;
  for (const chunk of chunked.chunks) {
    result = tracker.add(chunk);
    if (result) break;
  }

  assert.deepStrictEqual(result, original);
});

runTest('ChunkTracker ignores duplicate chunks', () => {
  // Use multi-chunk data so it doesn't complete on first add
  const original = generateTestData(MAX_CHUNK_SIZE * 2);
  const chunked = chunkData(original);
  const tracker = new ChunkTracker();

  // Add same chunk twice
  tracker.add(chunked.chunks[0]);
  tracker.add(chunked.chunks[0]);

  const incomplete = tracker.getIncomplete();
  assert.strictEqual(incomplete.length, 1);
  assert.strictEqual(incomplete[0].have, 1);
});

runTest('ChunkTracker tracks incomplete sets', () => {
  const original = generateTestData(MAX_CHUNK_SIZE * 3);
  const chunked = chunkData(original);
  const tracker = new ChunkTracker();

  // Add only first chunk
  tracker.add(chunked.chunks[0]);

  const incomplete = tracker.getIncomplete();
  assert.strictEqual(incomplete.length, 1);
  assert.strictEqual(incomplete[0].have, 1);
  assert.strictEqual(incomplete[0].need, 3);
});

// Estimation Tests
console.log('\n--- Estimation ---');

runTest('estimateChunks returns correct count', () => {
  assert.strictEqual(estimateChunks(1000), 1);
  assert.strictEqual(estimateChunks(MAX_CHUNK_SIZE), 1);
  assert.strictEqual(estimateChunks(MAX_CHUNK_SIZE + 1), 2);
  assert.strictEqual(estimateChunks(MAX_CHUNK_SIZE * 5), 5);
});


// Chain registry tests
console.log('\n--- Chains ---');

runTest('Robinhood Chain mainnet and testnet are registered', () => {
  assert.strictEqual(SUPPORTED_CHAINS.robinhood.id, 4663);
  assert.strictEqual(SUPPORTED_CHAINS.robinhoodTestnet.id, 46630);
  assert.strictEqual(CHAINS_BY_NAME.robinhood.id, 4663);
  assert.strictEqual(CHAINS_BY_ID[46630].name, 'Robinhood Chain Testnet');
  assert.strictEqual(getChainName(4663), 'Robinhood Chain');
});

runTest('every SUPPORTED_CHAINS entry has a viem chain with the same id', () => {
  for (const [name, cfg] of Object.entries(SUPPORTED_CHAINS)) {
    assert.ok(CHAINS_BY_NAME[name], `missing viem chain for ${name}`);
    assert.strictEqual(CHAINS_BY_NAME[name].id, cfg.id, name);
  }
});

function loaderScript(dataUri) {
  const html = Buffer.from(dataUri.replace(/^data:text\/html;base64,/, ''), 'base64').toString();
  return html;
}

runTest('cross-chain HTML loader carries a Robinhood RPC fallback', () => {
  const uri = generateHtmlLoader(
    {
      version: 1, chunkId: 'ab'.repeat(16), sha256: '00'.repeat(32), size: 1,
      mimeType: 'text/plain', dataChainId: 4663, dataChain: 'robinhood',
      totalChunks: 1, dataTxHashes: ['0x' + '11'.repeat(32)], timestamp: 0,
    },
    { title: 't', description: '' }
  );
  const html = loaderScript(uri);
  assert.ok(html.includes('"4663":["https://rpc.mainnet.chain.robinhood.com"]'));
  assert.ok(html.includes('"46630":["https://rpc.testnet.chain.robinhood.com"]'));
  assert.ok(html.includes('Robinhood Chain'));
});

runTest('extension loader carries a Robinhood RPC fallback', () => {
  const html = loaderScript(generateExtensionLoader({
    version: 1, name: 'x', extVersion: '1.0.0', description: '', developer: '',
    dataChainId: 4663, dataChain: 'robinhood', timestamp: 0,
  }));
  assert.ok(html.includes('FALLBACK_RPC={"4663":["https://rpc.mainnet.chain.robinhood.com"]}'));
});

// Round-trip test
console.log('\n--- Round-trip ---');

runTest('full encode/decode round-trip works', () => {
  const original = generateTestData(MAX_CHUNK_SIZE * 2 + 12345);
  const chunked = chunkData(original);

  // Encode all chunks
  const calldatas = chunked.chunks.map((c) => encodeChunk(c));

  // Decode all chunks
  const decoded = calldatas.map((c) => decodeChunk(c));

  // Reassemble
  const reassembled = reassembleChunks(decoded);

  assert.deepStrictEqual(reassembled, original);
});

console.log('\n=== All tests completed ===\n');
