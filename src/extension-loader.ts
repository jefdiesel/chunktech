/**
 * ChunkTech - Extension Loader Generator
 * Creates a self-contained inscription that downloads Chrome/Firefox extensions from Base
 */

import type { Hash } from 'viem';
import { FALLBACK_RPCS, TESTNET_RPCS } from './chains.js';

// ============================================================================
// Types
// ============================================================================

export interface ExtensionBuild {
  txHashes: Hash[];
  sha256: string;
  size: number;
  chunks: number;
}

export interface ExtensionManifest {
  version: number;
  name: string;
  extVersion: string;
  developer: string;
  description?: string;
  homepage?: string;
  dataChainId: number;
  dataChain: string;
  chrome?: ExtensionBuild;
  firefox?: ExtensionBuild;
  timestamp: number;
}

export interface ExtensionLoaderOptions {
  name: string;
  extVersion: string;
  developer: string;
  description?: string;
  homepage?: string;
}

// ============================================================================
// HTML Generator
// ============================================================================

export function generateExtensionLoader(
  manifest: ExtensionManifest,
): string {
  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(manifest.name)} - On-Chain Extension</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#0a0a0f;color:#fff;font-family:system-ui,-apple-system,sans-serif;min-height:100vh;padding:40px 20px}
.container{max-width:600px;margin:0 auto}
h1{font-size:2rem;margin-bottom:8px;background:linear-gradient(135deg,#f7931a,#ff6b35);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.version{color:#888;font-size:.9rem;margin-bottom:4px}
.developer{color:#667eea;font-size:.85rem;margin-bottom:16px;font-family:monospace}
.desc{color:#aaa;font-size:.95rem;margin-bottom:32px;line-height:1.5}
.builds{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:16px;margin-bottom:32px}
.build{background:#12121a;border-radius:12px;padding:24px;border:2px solid transparent;transition:border-color .2s}
.build:hover{border-color:#333}
.build.detected{border-color:#667eea}
.build-header{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.build-icon{width:40px;height:40px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:1.5rem}
.build-icon.chrome{background:linear-gradient(135deg,#4285f4,#34a853,#fbbc05,#ea4335);background-size:200% 200%}
.build-icon.firefox{background:linear-gradient(135deg,#ff6611,#ff3366)}
.build-title{font-size:1.1rem;font-weight:600}
.build-subtitle{font-size:.75rem;color:#666}
.build-meta{font-size:.8rem;color:#888;margin-bottom:16px}
.build-btn{width:100%;padding:12px;border:none;border-radius:8px;font-size:.95rem;font-weight:500;cursor:pointer;transition:opacity .2s}
.build-btn:hover{opacity:.9}
.build-btn:disabled{opacity:.5;cursor:not-allowed}
.build-btn.chrome{background:linear-gradient(135deg,#4285f4,#357abd);color:#fff}
.build-btn.firefox{background:linear-gradient(135deg,#ff6611,#e55200);color:#fff}
.progress{background:#1a1a2e;border-radius:4px;height:6px;overflow:hidden;margin-top:12px;display:none}
.progress.show{display:block}
.progress-bar{background:linear-gradient(90deg,#667eea,#764ba2);height:100%;width:0;transition:width .3s}
.status{font-size:.8rem;color:#888;margin-top:8px;min-height:1.2em}
.instructions{background:#12121a;border-radius:12px;padding:24px;margin-bottom:24px}
.instructions h3{font-size:1rem;margin-bottom:16px;color:#667eea}
.instructions ol{padding-left:20px;color:#aaa;font-size:.9rem;line-height:1.8}
.instructions code{background:#1a1a2e;padding:2px 6px;border-radius:4px;font-size:.85rem;color:#fff}
.tabs{display:flex;gap:8px;margin-bottom:16px}
.tab{padding:8px 16px;border-radius:6px;background:#1a1a2e;color:#888;cursor:pointer;font-size:.85rem;border:none}
.tab.active{background:#667eea;color:#fff}
.tab-content{display:none}
.tab-content.active{display:block}
.meta{background:#12121a;border-radius:12px;padding:20px;font-size:.8rem}
.meta-row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #1a1a2e}
.meta-row:last-child{border:none}
.meta-label{color:#667eea}
.meta-value{color:#888;font-family:monospace}
.badge{display:inline-block;background:#1a1a2e;color:#667eea;padding:4px 8px;border-radius:4px;font-size:.7rem;margin-left:8px}
.error{color:#ff6b6b;background:#2a1a1a;padding:12px;border-radius:8px;margin-top:12px;font-size:.85rem;display:none}
.detected-badge{background:#667eea;color:#fff;font-size:.7rem;padding:2px 8px;border-radius:4px;margin-left:8px}
a{color:#667eea}
</style>
</head>
<body>
<div class="container">
<h1>${esc(manifest.name)}</h1>
<div class="version">v${esc(manifest.extVersion)}</div>
<div class="developer">${esc(manifest.developer)}${manifest.homepage ? ` · <a href="${esc(manifest.homepage)}" target="_blank">homepage</a>` : ''}</div>
<p class="desc">${esc(manifest.description || 'A censorship-resistant browser extension stored permanently on-chain.')}</p>

<div class="builds">
${manifest.chrome ? `
<div class="build" id="chrome-build">
<div class="build-header">
<div class="build-icon chrome">🌐</div>
<div>
<div class="build-title">Chrome / Brave / Edge<span class="detected-badge" id="chrome-detected" style="display:none">Detected</span></div>
<div class="build-subtitle">Chromium-based browsers</div>
</div>
</div>
<div class="build-meta">${formatBytes(manifest.chrome.size)} · ${manifest.chrome.chunks} chunks · SHA256: ${manifest.chrome.sha256.slice(0,8)}...</div>
<button class="build-btn chrome" id="chrome-btn" onclick="download('chrome')">Download for Chrome</button>
<div class="progress" id="chrome-progress"><div class="progress-bar" id="chrome-progress-bar"></div></div>
<div class="status" id="chrome-status"></div>
<div class="error" id="chrome-error"></div>
</div>
` : ''}
${manifest.firefox ? `
<div class="build" id="firefox-build">
<div class="build-header">
<div class="build-icon firefox">🦊</div>
<div>
<div class="build-title">Firefox<span class="detected-badge" id="firefox-detected" style="display:none">Detected</span></div>
<div class="build-subtitle">Mozilla Firefox</div>
</div>
</div>
<div class="build-meta">${formatBytes(manifest.firefox.size)} · ${manifest.firefox.chunks} chunks · SHA256: ${manifest.firefox.sha256.slice(0,8)}...</div>
<button class="build-btn firefox" id="firefox-btn" onclick="download('firefox')">Download for Firefox</button>
<div class="progress" id="firefox-progress"><div class="progress-bar" id="firefox-progress-bar"></div></div>
<div class="status" id="firefox-status"></div>
<div class="error" id="firefox-error"></div>
</div>
` : ''}
</div>

<div class="instructions">
<h3>Installation Instructions</h3>
<div class="tabs">
<button class="tab active" onclick="showTab('chrome-inst')">Chrome / Brave</button>
<button class="tab" onclick="showTab('firefox-inst')">Firefox</button>
</div>
<div class="tab-content active" id="chrome-inst">
<ol>
<li>Download the extension above</li>
<li>Unzip the downloaded file</li>
<li>Open <code>chrome://extensions</code> in your browser</li>
<li>Enable <strong>"Developer mode"</strong> (toggle in top right)</li>
<li>Click <strong>"Load unpacked"</strong></li>
<li>Select the unzipped folder</li>
</ol>
</div>
<div class="tab-content" id="firefox-inst">
<ol>
<li>Download the extension above</li>
<li>Open <code>about:addons</code> in Firefox</li>
<li>Click the gear icon ⚙️</li>
<li>Select <strong>"Install Add-on From File..."</strong></li>
<li>Choose the downloaded .xpi file</li>
<li>Click <strong>"Add"</strong> when prompted</li>
</ol>
</div>
</div>

<div class="meta">
<div class="meta-row"><span class="meta-label">Data Chain</span><span class="meta-value">${manifest.dataChain} (${manifest.dataChainId})</span></div>
<div class="meta-row"><span class="meta-label">Stored</span><span class="meta-value">${new Date(manifest.timestamp).toISOString().split('T')[0]}</span></div>
<div class="meta-row"><span class="meta-label">Format</span><span class="meta-value">ChunkTech v${manifest.version}</span></div>
</div>
</div>

<script>
const M=${JSON.stringify(manifest)};
// RPC discovery via calldata-rpc (https://github.com/chopperdaddy/calldata-rpc)
// Decentralized RPC endpoints hosted on IPFS via ENS
// Chains calldata-rpc doesn't list yet (e.g. Robinhood Chain) use FALLBACK_RPC
const TESTNET_RPC=${JSON.stringify(TESTNET_RPCS)};
const FALLBACK_RPC=${JSON.stringify(FALLBACK_RPCS)};
const rpcCache={};

async function getRPCs(chainId){
  if(rpcCache[chainId])return rpcCache[chainId];
  if(TESTNET_RPC[chainId]){rpcCache[chainId]=TESTNET_RPC[chainId];return TESTNET_RPC[chainId];}
  const urls=["https://rpcs.calldata.eth.limo","https://rpcs.calldata.eth.link"];
  for(const url of urls){
    try{
      const r=await fetch(url);
      if(r.ok){const d=await r.json();if(d[chainId]&&Array.isArray(d[chainId])&&d[chainId].length){rpcCache[chainId]=d[chainId];return d[chainId];}}
    }catch(e){}
  }
  if(FALLBACK_RPC[chainId]){rpcCache[chainId]=FALLBACK_RPC[chainId];return FALLBACK_RPC[chainId];}
  return[];
}

// Detect browser
const isFirefox=/Firefox/.test(navigator.userAgent);
const isChrome=/Chrome/.test(navigator.userAgent)&&!/Edg/.test(navigator.userAgent);
const isBrave=navigator.brave!==undefined;
const isEdge=/Edg/.test(navigator.userAgent);

if((isChrome||isBrave||isEdge)&&document.getElementById('chrome-detected')){
  document.getElementById('chrome-detected').style.display='inline';
  document.getElementById('chrome-build').classList.add('detected');
}
if(isFirefox&&document.getElementById('firefox-detected')){
  document.getElementById('firefox-detected').style.display='inline';
  document.getElementById('firefox-build').classList.add('detected');
}

function showTab(id){
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(t=>t.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  event.target.classList.add('active');
}

async function fetchChunkFromRpc(rpc,hash){
  const r=await fetch(rpc,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",method:"eth_getTransactionByHash",params:[hash],id:1})});
  const j=await r.json();
  if(!j.result||!j.result.input)throw new Error("TX not found");
  const hex=j.result.input.slice(2);
  const bytes=new Uint8Array(hex.length/2);
  for(let i=0;i<hex.length;i+=2)bytes[i/2]=parseInt(hex.substr(i,2),16);
  const str=new TextDecoder().decode(bytes);
  const prefix="data:chunk,";
  if(!str.startsWith(prefix))throw new Error("Invalid chunk format");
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
  throw new Error("All RPCs failed for "+hash.slice(0,10)+"...: "+(lastErr?.message||"unknown"));
}

async function download(browser){
  const build=M[browser];
  if(!build)return;

  const btn=document.getElementById(browser+'-btn');
  const progress=document.getElementById(browser+'-progress');
  const progressBar=document.getElementById(browser+'-progress-bar');
  const status=document.getElementById(browser+'-status');
  const error=document.getElementById(browser+'-error');

  btn.disabled=true;
  progress.classList.add('show');
  error.style.display='none';

  try{
    status.textContent="Discovering RPC endpoints...";
    const rpcs=await getRPCs(M.dataChainId);
    if(!rpcs.length){throw new Error("No RPC endpoints for chain "+M.dataChainId);}

    const chunks=[];
    for(let i=0;i<build.txHashes.length;i++){
      status.textContent="Fetching chunk "+(i+1)+"/"+build.chunks+" from "+M.dataChain+"...";
      const chunk=await fetchChunk(rpcs,build.txHashes[i]);
      chunks.push(chunk);
      progressBar.style.width=((i+1)/build.chunks*90)+"%";
    }

    status.textContent="Reassembling...";
    chunks.sort((a,b)=>a.part-b.part);
    const total=chunks.reduce((s,c)=>s+c.data.length,0);
    const result=new Uint8Array(total);
    let offset=0;
    for(const c of chunks){result.set(c.data,offset);offset+=c.data.length;}

    status.textContent="Verifying SHA256...";
    const hashBuf=await crypto.subtle.digest("SHA-256",result);
    const hash=Array.from(new Uint8Array(hashBuf)).map(b=>b.toString(16).padStart(2,"0")).join("");

    if(hash!==build.sha256){
      throw new Error("Hash mismatch! File may be corrupted.");
    }

    progressBar.style.width="100%";
    status.textContent="Verified! Starting download...";

    const ext=browser==='firefox'?'xpi':'zip';
    const mime=browser==='firefox'?'application/x-xpinstall':'application/zip';
    const filename=M.name.toLowerCase().replace(/[^a-z0-9]/g,'-')+'-v'+M.extVersion+'.'+ext;

    const blob=new Blob([result],{type:mime});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=filename;
    a.click();
    URL.revokeObjectURL(url);

    status.textContent="Download complete! ✓";
    btn.textContent="Download Again";
    btn.disabled=false;

  }catch(e){
    error.textContent="Error: "+e.message;
    error.style.display="block";
    status.textContent="Failed";
    btn.disabled=false;
  }
}

function formatBytes(b){if(b<1024)return b+" B";if(b<1048576)return(b/1024).toFixed(1)+" KB";return(b/1048576).toFixed(2)+" MB";}
</script>
</body>
</html>`;

  return `data:text/html;base64,${btoa(unescape(encodeURIComponent(html)))}`;
}

// ============================================================================
// Utilities
// ============================================================================

function esc(str: string): string {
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
