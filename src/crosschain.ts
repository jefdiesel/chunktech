/**
 * ChunkTech - Cross-Chain Upload
 * Key transaction on mainnet, bulk data on L2
 */

import { createPublicClient, http } from 'viem';
import type { WalletClient, Hash } from 'viem';
import { mainnet, base, arbitrum, sepolia, baseSepolia, arbitrumSepolia } from 'viem/chains';

import type {
  ChainName,
  CrossChainConfig,
  CrossChainUploadOptions,
  CrossChainUploadResult,
  CrossChainManifest,
  Chunk,
} from './types.js';
import { SUPPORTED_CHAINS } from './types.js';
import { chunkData, encodeChunk } from './chunker.js';
import { sendChunks } from './sender.js';
import { waitForTransactions } from './tracker.js';

// ============================================================================
// Chain Registry
// ============================================================================

const CHAINS = {
  ethereum: mainnet,
  base: base,
  arbitrum: arbitrum,
  sepolia: sepolia,
  baseSepolia: baseSepolia,
  arbitrumSepolia: arbitrumSepolia,
};

// ============================================================================
// Cross-Chain Uploader
// ============================================================================

export class CrossChainUploader {
  private keyWalletClient: WalletClient;
  private dataWalletClient: WalletClient;
  // Using any to avoid viem's complex generic type issues
  private keyPublicClient: any;
  private dataPublicClient: any;
  private keyChain: ChainName;
  private dataChain: ChainName;

  constructor(config: CrossChainConfig) {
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
   * Upload data across chains - key on mainnet, chunks on L2
   */
  async upload(
    data: Uint8Array | ArrayBuffer | string,
    options: CrossChainUploadOptions = {}
  ): Promise<CrossChainUploadResult> {
    const {
      format = 'html',
      title = 'ChunkTech File',
      description = '',
      mimeType = 'application/octet-stream',
      onProgress,
      confirmations = 1,
    } = options;

    // Convert input to Uint8Array
    let bytes: Uint8Array;
    if (typeof data === 'string') {
      bytes = new TextEncoder().encode(data);
    } else if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data);
    } else {
      bytes = data;
    }

    // Calculate SHA256
    const sha256 = await computeSha256(bytes);

    // Chunk the data
    const chunked = chunkData(bytes);

    // Phase 1: Upload ALL chunks to L2
    const results = await sendChunks(this.dataWalletClient, chunked.chunks, {
      onProgress: onProgress
        ? (sent, total) => onProgress('data', sent, total)
        : undefined,
    });

    const dataTxHashes = results.map((r) => r.hash);

    // Wait for confirmations on data chain
    if (confirmations > 0) {
      await waitForTransactions(this.dataPublicClient, results, { confirmations });
    }

    // Phase 2: Create key transaction (the "unchunker") for mainnet
    const manifest: CrossChainManifest = {
      version: 1,
      chunkId: chunked.id,
      sha256,
      size: bytes.length,
      mimeType,
      dataChainId: SUPPORTED_CHAINS[this.dataChain].id,
      dataChain: this.dataChain,
      totalChunks: chunked.total,
      dataTxHashes,
      timestamp: Date.now(),
    };

    // Generate key transaction calldata
    let keyCalldata: string;
    if (format === 'html') {
      keyCalldata = generateHtmlLoader(manifest, { title, description });
    } else {
      keyCalldata = `data:application/json;base64,${btoa(JSON.stringify(manifest))}`;
    }

    // Send key transaction
    const keyTxHash = await sendKeyTransaction(this.keyWalletClient, keyCalldata);

    if (onProgress) {
      onProgress('key', 1, 1);
    }

    // Wait for confirmation on key chain
    if (confirmations > 0) {
      await this.keyPublicClient.waitForTransactionReceipt({
        hash: keyTxHash,
        confirmations,
      });
    }

    return {
      keyTxHash,
      keyChainId: SUPPORTED_CHAINS[this.keyChain].id,
      dataTxHashes,
      dataChainId: SUPPORTED_CHAINS[this.dataChain].id,
      chunkId: chunked.id,
      totalChunks: chunked.total,
      totalBytes: bytes.length,
      sha256,
    };
  }
}

// ============================================================================
// HTML Loader Generator
// ============================================================================

function generateHtmlLoader(
  manifest: CrossChainManifest,
  options: { title: string; description: string }
): string {
  const { title, description } = options;

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#0a0a0f;color:#fff;font-family:system-ui,-apple-system,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
.container{background:#12121a;border-radius:16px;padding:32px;max-width:480px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.5)}
h1{font-size:1.5rem;margin-bottom:8px;background:linear-gradient(135deg,#667eea,#764ba2);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.desc{color:#888;font-size:.9rem;margin-bottom:24px}
.progress{background:#1a1a2e;border-radius:8px;height:8px;overflow:hidden;margin:16px 0}
.progress-bar{background:linear-gradient(90deg,#667eea,#764ba2);height:100%;width:0;transition:width .3s}
.status{color:#888;font-size:.85rem;text-align:center}
.meta{background:#1a1a2e;border-radius:8px;padding:16px;margin-top:24px;font-size:.8rem}
.meta-row{display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #252535}
.meta-row:last-child{border:none}
.label{color:#667eea}
.value{color:#aaa;font-family:monospace;font-size:.75rem;max-width:200px;overflow:hidden;text-overflow:ellipsis}
.badge{display:inline-block;background:#667eea;color:#fff;padding:2px 8px;border-radius:4px;font-size:.7rem;margin-right:4px}
.badge.l2{background:#0052ff}
.error{color:#ff6b6b;background:#2a1a1a;padding:12px;border-radius:8px;margin-top:16px;font-size:.85rem}
.download{display:none;background:linear-gradient(135deg,#667eea,#764ba2);color:#fff;border:none;padding:12px 24px;border-radius:8px;font-size:1rem;cursor:pointer;width:100%;margin-top:16px}
.download:hover{opacity:.9}
.download.show{display:block}
</style>
</head>
<body>
<div class="container">
<h1>${escapeHtml(title)}</h1>
<p class="desc">${escapeHtml(description) || 'Cross-chain file stored via ChunkTech'}</p>
<div><span class="badge">${getChainName(manifest.dataChainId)}</span><span class="badge l2">L2 Data</span></div>
<div class="progress"><div class="progress-bar" id="progress"></div></div>
<div class="status" id="status">Initializing...</div>
<div class="meta">
<div class="meta-row"><span class="label">Size</span><span class="value">${formatBytes(manifest.size)}</span></div>
<div class="meta-row"><span class="label">Chunks</span><span class="value">${manifest.totalChunks}</span></div>
<div class="meta-row"><span class="label">SHA256</span><span class="value">${manifest.sha256.slice(0, 16)}...</span></div>
<div class="meta-row"><span class="label">Type</span><span class="value">${manifest.mimeType}</span></div>
<div class="meta-row"><span class="label">Chain</span><span class="value">${manifest.dataChain} (${manifest.dataChainId})</span></div>
</div>
<div class="error" id="error" style="display:none"></div>
<button class="download" id="download">Download File</button>
</div>
<script>
const M=${JSON.stringify(manifest)};
// RPC discovery via calldata-rpc (https://github.com/chopperdaddy/calldata-rpc)
// Decentralized RPC endpoints hosted on IPFS via ENS
const TESTNET_RPC={84532:"https://sepolia.base.org",421614:"https://sepolia-rollup.arbitrum.io/rpc"};

async function getRpcUrls(chainId){
  if(TESTNET_RPC[chainId])return[TESTNET_RPC[chainId]];
  const endpoints=["https://rpcs.calldata.eth.limo","https://rpcs.calldata.eth.link"];
  for(const base of endpoints){
    try{
      const r=await fetch(base);
      if(r.ok){const d=await r.json();if(d[chainId]&&Array.isArray(d[chainId]))return d[chainId];}
    }catch(e){}
  }
  return[];
}

async function fetchChunkFromRpc(rpc,hash){
  const r=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",method:"eth_getTransactionByHash",params:[hash],id:1})});
  const j=await r.json();
  if(!j.result||!j.result.input)throw new Error("TX not found: "+hash);
  const hex=j.result.input.slice(2);
  const bytes=new Uint8Array(hex.length/2);
  for(let i=0;i<hex.length;i+=2)bytes[i/2]=parseInt(hex.substr(i,2),16);
  const str=new TextDecoder().decode(bytes);
  const prefix="data:chunk,";
  if(!str.startsWith(prefix))throw new Error("Invalid chunk");
  const payload=JSON.parse(atob(str.slice(prefix.length)));
  const binary=atob(payload.data);
  const data=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)data[i]=binary.charCodeAt(i);
  return{part:payload.part,data};
}

async function fetchChunk(rpcs,hash){
  let lastErr;
  for(const rpc of rpcs){
    try{return await fetchChunkFromRpc(rpc,hash);}catch(e){lastErr=e;}
  }
  throw lastErr||new Error("No RPCs available");
}

async function load(){
  const status=document.getElementById("status");
  const progress=document.getElementById("progress");
  const error=document.getElementById("error");
  const download=document.getElementById("download");
  status.textContent="Discovering RPC endpoints...";
  const rpcs=await getRpcUrls(M.dataChainId);
  if(!rpcs.length){error.textContent="No RPC endpoints for chain: "+M.dataChainId;error.style.display="block";return;}
  const chunks=[];
  try{
    // Fetch ALL chunks from L2
    for(let i=0;i<M.dataTxHashes.length;i++){
      status.textContent="Loading chunk "+(i+1)+"/"+M.totalChunks+" from "+M.dataChain+"...";
      const chunk=await fetchChunk(rpcs,M.dataTxHashes[i]);
      chunks.push(chunk);
      progress.style.width=((i+1)/M.totalChunks*100)+"%";
    }
    // Reassemble
    status.textContent="Reassembling...";
    chunks.sort((a,b)=>a.part-b.part);
    const total=chunks.reduce((s,c)=>s+c.data.length,0);
    const result=new Uint8Array(total);
    let offset=0;
    for(const c of chunks){result.set(c.data,offset);offset+=c.data.length;}
    // Verify hash
    const hashBuf=await crypto.subtle.digest("SHA-256",result);
    const hash=Array.from(new Uint8Array(hashBuf)).map(b=>b.toString(16).padStart(2,"0")).join("");
    if(hash!==M.sha256){error.textContent="Hash mismatch! Expected: "+M.sha256.slice(0,16)+"... Got: "+hash.slice(0,16)+"...";error.style.display="block";return;}
    status.textContent="Complete! "+formatBytes(result.length)+" verified.";
    progress.style.width="100%";
    // Enable download
    download.classList.add("show");
    download.onclick=()=>{
      const blob=new Blob([result],{type:M.mimeType});
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a");
      a.href=url;a.download="file";a.click();
      URL.revokeObjectURL(url);
    };
  }catch(e){
    error.textContent="Error: "+e.message;
    error.style.display="block";
    status.textContent="Failed";
  }
}
function formatBytes(b){if(b<1024)return b+" B";if(b<1048576)return(b/1024).toFixed(1)+" KB";return(b/1048576).toFixed(2)+" MB";}
load();
</script>
</body>
</html>`;

  return `data:text/html;base64,${btoa(html)}`;
}

// ============================================================================
// Utilities
// ============================================================================

async function sendKeyTransaction(walletClient: WalletClient, calldata: string): Promise<Hash> {
  const account = walletClient.account;
  if (!account) {
    throw new Error('WalletClient must have an account');
  }

  const hexData = stringToHex(calldata);

  return walletClient.sendTransaction({
    account,
    chain: walletClient.chain,
    to: account.address,
    value: 0n,
    data: hexData as `0x${string}`,
  });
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

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(2) + ' MB';
}

function getChainName(chainId: number): string {
  const names: Record<number, string> = {
    1: 'Ethereum',
    8453: 'Base',
    42161: 'Arbitrum',
    11155111: 'Sepolia',
    84532: 'Base Sepolia',
    421614: 'Arbitrum Sepolia',
  };
  return names[chainId] || `Chain ${chainId}`;
}

// ============================================================================
// Exports
// ============================================================================

export { generateHtmlLoader };
