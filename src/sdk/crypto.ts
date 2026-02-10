import { ethers } from 'ethers';

const getCrypto = () => {
  if (globalThis.crypto && globalThis.crypto.subtle) return globalThis.crypto;
  throw new Error('WebCrypto not available');
};

// Web Crypto API wrapper for AES-GCM
export const CryptoUtils = {
  // Generate a random 256-bit key for groups
  generateSymmetricKey: async (): Promise<string> => {
    const crypto = getCrypto();
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
    const exported = await crypto.subtle.exportKey('raw', key);
    return ethers.hexlify(new Uint8Array(exported));
  },

  // Import a hex key
  importKey: async (hexKey: string): Promise<CryptoKey> => {
    const raw = ethers.getBytes(hexKey);
    const crypto = getCrypto();
    return crypto.subtle.importKey(
      'raw',
      raw as any, // Cast to any to avoid TS lib mismatch (Uint8Array vs BufferSource)
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
  },

  // Encrypt plaintext (string) -> hex ciphertext (iv + ciphertext + tag)
  encrypt: async (keyHex: string, plaintext: string): Promise<string> => {
    const key = await CryptoUtils.importKey(keyHex);
    const crypto = getCrypto();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encoded
    );

    const combined = new Uint8Array(iv.length + encrypted.byteLength);
    combined.set(iv);
    combined.set(new Uint8Array(encrypted), iv.length);
    
    return ethers.hexlify(combined);
  },

  // Decrypt hex ciphertext -> plaintext string
  decrypt: async (keyHex: string, ciphertextHex: string): Promise<string> => {
    const key = await CryptoUtils.importKey(keyHex);
    const data = ethers.getBytes(ciphertextHex);
    
    const iv = data.slice(0, 12);
    const ciphertext = data.slice(12);

    const crypto = getCrypto();
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );

    return new TextDecoder().decode(decrypted);
  },

  // SHA-256 helper
  sha256: async (text: string): Promise<string> => {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const crypto = getCrypto();
    const hash = await crypto.subtle.digest('SHA-256', data);
    return ethers.hexlify(new Uint8Array(hash));
  },

  // ECDSA Sign
  sign: async (privateKey: string, data: Uint8Array): Promise<string> => {
    const wallet = new ethers.Wallet(privateKey);
    return wallet.signMessage(data);
  },

  // ECDSA Verify (Recovers address, checking if matches sender)
  verify: (senderId: string, data: Uint8Array, signature: string): boolean => {
    try {
        if (!senderId) return false;
        const recoveredAddress = ethers.verifyMessage(data, signature);
        // Ensure senderId has 0x prefix
        const pubKey = senderId.startsWith('0x') ? senderId : '0x' + senderId;
        const addressFromPubKey = ethers.computeAddress(pubKey);
        
        if (recoveredAddress !== addressFromPubKey) {
            console.error(`Sig mismatch: Rec=${recoveredAddress}, Exp=${addressFromPubKey}`);
            console.error(`Data signed (hex): ${ethers.hexlify(data)}`);
            console.error(`Data signed (utf8): ${new TextDecoder().decode(data)}`);
            console.error(`Sender PubKey: ${pubKey}`);
        }
        return recoveredAddress === addressFromPubKey;
    } catch (e) {
        console.error("Verify failed", e);
        return false;
    }
  },

  // Derive shared secret for 1:1 (ECDH)
  deriveSharedSecret: async (privateKey: string, otherPublicKey: string): Promise<string> => {
    const signingKey = new ethers.SigningKey(privateKey);
    const shared = signingKey.computeSharedSecret(otherPublicKey);
    const crypto = getCrypto();
    const sharedBytes = ethers.getBytes(shared);
    const hash = await crypto.subtle.digest('SHA-256', sharedBytes as unknown as BufferSource);
    return ethers.hexlify(new Uint8Array(hash));
  }
};
