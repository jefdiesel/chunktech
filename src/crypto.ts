/**
 * ChunkTech - Optional Encryption (X3DH + AES-256-GCM)
 *
 * Uses Web Crypto API for browser compatibility.
 * Requires @noble/curves and @noble/hashes as optional dependencies.
 */

import type {
  KeyPair,
  KeyBundle,
  EncryptionKeys,
  Recipient,
  EncryptedPayload,
  WrappedKey,
} from './types.js';

// ============================================================================
// Dynamic Imports (optional dependencies)
// ============================================================================

let x25519: any;
let hkdf: any;
let sha256: any;

async function loadCryptoDeps(): Promise<void> {
  if (x25519) return; // Already loaded

  try {
    const curves = await import('@noble/curves/ed25519');
    const hashes = await import('@noble/hashes/hkdf');
    const sha = await import('@noble/hashes/sha256');

    x25519 = curves.x25519;
    hkdf = hashes.hkdf;
    sha256 = sha.sha256;
  } catch {
    throw new Error(
      'Encryption requires @noble/curves and @noble/hashes. ' +
      'Install them with: npm install @noble/curves @noble/hashes'
    );
  }
}

// ============================================================================
// Utilities
// ============================================================================

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
  }
  return bytes;
}

export function bundleToHex(bundle: KeyBundle): { identityKey: string; signedPreKey: string } {
  return {
    identityKey: toHex(bundle.identityKey),
    signedPreKey: toHex(bundle.signedPreKey),
  };
}

export function bundleFromHex(hex: { identityKey: string; signedPreKey: string }): KeyBundle {
  return {
    identityKey: fromHex(hex.identityKey),
    signedPreKey: fromHex(hex.signedPreKey),
  };
}

// ============================================================================
// Key Generation
// ============================================================================

/**
 * Generate a new X25519 key pair
 */
export async function generateKeyPair(): Promise<KeyPair> {
  await loadCryptoDeps();

  const privateKey = new Uint8Array(32);
  crypto.getRandomValues(privateKey);
  const publicKey = x25519.getPublicKey(privateKey);

  return { privateKey, publicKey };
}

/**
 * Generate full encryption keys (identity + signedPreKey)
 */
export async function generateEncryptionKeys(): Promise<EncryptionKeys> {
  const identity = await generateKeyPair();
  const signedPreKey = await generateKeyPair();

  return {
    identity,
    signedPreKey,
    bundle: {
      identityKey: identity.publicKey,
      signedPreKey: signedPreKey.publicKey,
    },
  };
}

/**
 * Derive encryption keys from a wallet signature
 */
export async function deriveKeysFromSignature(signature: string): Promise<EncryptionKeys> {
  await loadCryptoDeps();

  const sigBytes = new TextEncoder().encode(signature);
  const seed = sha256(sigBytes);

  const identitySalt = new TextEncoder().encode('chunk-identity');
  const signedPreKeySalt = new TextEncoder().encode('chunk-signed-prekey');
  const info = new TextEncoder().encode('chunktech-v1');

  const identityPrivate = hkdf(sha256, seed, identitySalt, info, 32);
  const signedPreKeyPrivate = hkdf(sha256, seed, signedPreKeySalt, info, 32);

  const identity: KeyPair = {
    privateKey: identityPrivate,
    publicKey: x25519.getPublicKey(identityPrivate),
  };

  const signedPreKey: KeyPair = {
    privateKey: signedPreKeyPrivate,
    publicKey: x25519.getPublicKey(signedPreKeyPrivate),
  };

  return {
    identity,
    signedPreKey,
    bundle: {
      identityKey: identity.publicKey,
      signedPreKey: signedPreKey.publicKey,
    },
  };
}

// ============================================================================
// Crypto Primitives (Web Crypto API)
// ============================================================================

function dh(privateKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  return x25519.getSharedSecret(privateKey, publicKey);
}

function deriveKey(ikm: Uint8Array, salt: Uint8Array | string, info: string, length = 32): Uint8Array {
  const saltBytes = typeof salt === 'string' ? new TextEncoder().encode(salt) : salt;
  const infoBytes = new TextEncoder().encode(info);
  return hkdf(sha256, ikm, saltBytes, infoBytes, length);
}

async function encrypt(
  key: Uint8Array,
  plaintext: Uint8Array
): Promise<{ iv: Uint8Array; ciphertext: Uint8Array; authTag: Uint8Array }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    cryptoKey,
    plaintext
  );

  // Web Crypto appends auth tag to ciphertext
  const encryptedBytes = new Uint8Array(encrypted);
  const ciphertext = encryptedBytes.slice(0, -16);
  const authTag = encryptedBytes.slice(-16);

  return { iv, ciphertext, authTag };
}

async function decrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  authTag: Uint8Array
): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );

  // Web Crypto expects auth tag appended to ciphertext
  const combined = new Uint8Array(ciphertext.length + authTag.length);
  combined.set(ciphertext, 0);
  combined.set(authTag, ciphertext.length);

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    cryptoKey,
    combined
  );

  return new Uint8Array(decrypted);
}

// ============================================================================
// X3DH Key Exchange
// ============================================================================

function x3dhSender(
  senderIdentity: KeyPair,
  recipientBundle: KeyBundle
): { sharedSecret: Uint8Array; ephemeralPublicKey: Uint8Array } {
  const ephemeralPrivate = new Uint8Array(32);
  crypto.getRandomValues(ephemeralPrivate);
  const ephemeralPublic = x25519.getPublicKey(ephemeralPrivate);

  const dh1 = dh(senderIdentity.privateKey, recipientBundle.signedPreKey);
  const dh2 = dh(ephemeralPrivate, recipientBundle.identityKey);
  const dh3 = dh(ephemeralPrivate, recipientBundle.signedPreKey);

  const dhConcat = new Uint8Array(96);
  dhConcat.set(dh1, 0);
  dhConcat.set(dh2, 32);
  dhConcat.set(dh3, 64);

  const sharedSecret = deriveKey(dhConcat, new Uint8Array(32), 'ChunkTechProtocol', 32);
  return { sharedSecret, ephemeralPublicKey: ephemeralPublic };
}

function x3dhRecipient(
  recipientIdentity: KeyPair,
  recipientSignedPreKey: KeyPair,
  senderIdentityKey: Uint8Array,
  ephemeralKey: Uint8Array
): Uint8Array {
  const dh1 = dh(recipientSignedPreKey.privateKey, senderIdentityKey);
  const dh2 = dh(recipientIdentity.privateKey, ephemeralKey);
  const dh3 = dh(recipientSignedPreKey.privateKey, ephemeralKey);

  const dhConcat = new Uint8Array(96);
  dhConcat.set(dh1, 0);
  dhConcat.set(dh2, 32);
  dhConcat.set(dh3, 64);

  return deriveKey(dhConcat, new Uint8Array(32), 'ChunkTechProtocol', 32);
}

// ============================================================================
// Multi-Recipient Encryption
// ============================================================================

/**
 * Encrypt data for multiple recipients
 */
export async function encryptForRecipients(
  senderKeys: EncryptionKeys,
  recipients: Recipient[],
  plaintext: Uint8Array
): Promise<EncryptedPayload> {
  await loadCryptoDeps();

  const symmetricKey = new Uint8Array(32);
  crypto.getRandomValues(symmetricKey);

  const { iv, ciphertext, authTag } = await encrypt(symmetricKey, plaintext);

  // Always include sender so they can decrypt their own data
  const allRecipients: Recipient[] = [
    { id: 'sender', bundle: senderKeys.bundle },
    ...recipients,
  ];

  const keys: WrappedKey[] = [];

  for (const r of allRecipients) {
    const { sharedSecret, ephemeralPublicKey } = x3dhSender(senderKeys.identity, r.bundle);
    const wrapped = await encrypt(sharedSecret, symmetricKey);

    keys.push({
      recipientId: r.id,
      recipientIdentityKey: toHex(r.bundle.identityKey),
      ephemeralKey: toHex(ephemeralPublicKey),
      wrappedKey: toHex(wrapped.ciphertext),
      iv: toHex(wrapped.iv),
      authTag: toHex(wrapped.authTag),
    });
  }

  return {
    version: 1,
    senderIdentityKey: toHex(senderKeys.identity.publicKey),
    iv: toHex(iv),
    ciphertext: uint8ArrayToBase64(ciphertext),
    authTag: toHex(authTag),
    keys,
  };
}

/**
 * Decrypt data for a specific recipient
 */
export async function decryptForRecipient(
  recipientId: string,
  recipientKeys: EncryptionKeys,
  encrypted: EncryptedPayload
): Promise<Uint8Array> {
  await loadCryptoDeps();

  // Find key entry by ID or identity key match
  const keyEntry = encrypted.keys.find(
    (k) =>
      k.recipientId === recipientId ||
      k.recipientIdentityKey === toHex(recipientKeys.identity.publicKey)
  );

  if (!keyEntry) {
    throw new Error(`No key found for recipient: ${recipientId}`);
  }

  const sharedSecret = x3dhRecipient(
    recipientKeys.identity,
    recipientKeys.signedPreKey,
    fromHex(encrypted.senderIdentityKey),
    fromHex(keyEntry.ephemeralKey)
  );

  const symmetricKey = await decrypt(
    sharedSecret,
    fromHex(keyEntry.iv),
    fromHex(keyEntry.wrappedKey),
    fromHex(keyEntry.authTag)
  );

  return decrypt(
    symmetricKey,
    fromHex(encrypted.iv),
    base64ToUint8Array(encrypted.ciphertext),
    fromHex(encrypted.authTag)
  );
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
