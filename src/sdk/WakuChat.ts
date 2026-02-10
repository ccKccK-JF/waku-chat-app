import { 
  createLightNode, 
  waitForRemotePeer, 
  createEncoder, 
  createDecoder,
  LightNode,
  DecodedMessage,
  Protocols
} from '@waku/sdk';
import { webSockets } from '@libp2p/websockets';
import { all } from '@libp2p/websockets/filters';
import { v4 as uuidv4 } from 'uuid';
import { ethers } from 'ethers';
import { Buffer } from 'buffer';

import { ChatMessage, MessageType, User, Conversation } from './types';
import { ChatMessageProto } from './proto';
import { CryptoUtils } from './crypto';

// Polyfill Buffer for browser if needed (Vite usually handles this with plugins, but good to be safe)
// if (typeof window !== 'undefined' && !window.Buffer) {
//   window.Buffer = Buffer;
// }

const CONTENT_TOPIC_PREFIX = '/waku-mini-chat/1/chat-';
const PUBSUB_TOPIC = '/waku/2/rs/1/0';

const routingInfo = {
    clusterId: 1,
    shardId: 0,
    pubsubTopic: PUBSUB_TOPIC
};

export class WakuChat {
  private node: LightNode | null = null;
  private user: User;
  private conversations: Map<string, Conversation> = new Map();
  private callbacks: Map<string, (msg: ChatMessage) => void> = new Map();
  private processedMessages: Set<string> = new Set(); // Dedup
  private messageIndex: Map<string, { senderId: string; conversationId: string }> = new Map();
  private pendingRevokes: Map<string, { senderId: string; conversationId: string; timestamp: number }> = new Map();

  constructor(user?: User) {
    if (user) {
      this.user = user;
    } else {
      // Generate new identity
      // Manual random generation to avoid ethers/buffer issues in some environments
      const bytes = new Uint8Array(32);
      if (typeof window !== 'undefined' && window.crypto) {
        window.crypto.getRandomValues(bytes);
      } else {
        // Fallback for node without global crypto (tests)
        // In real app, this should be secure.
        for (let i = 0; i < 32; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      const privateKey = ethers.hexlify(bytes);
      const wallet = new ethers.Wallet(privateKey);
      
      this.user = {
        id: wallet.signingKey.publicKey, 
        privateKey: wallet.privateKey
      };
    }
  }

    async init() {
        console.log("Initializing Waku Node...");
        try {
            // Create node without default bootstrap first to try local
            this.node = await createLightNode({
                defaultBootstrap: false,
                // Explicitly configure libp2p to allow unsecure WebSockets (ws://)
                // This is required for localhost connections in many browser environments
                libp2p: {
                    transports: [
                        webSockets({
                            filter: all
                        })
                    ]
                }
            });
            
            await this.node.start();
            
            let connected = false;
            
            // 1. Try Local Node with Retries
            // Use dns4/localhost which is often more reliable in browsers than ip4/127.0.0.1
            const localMultiaddrs = [
                "/ip4/127.0.0.1/tcp/8000/ws",
                "/dns4/localhost/tcp/8000/ws"
            ];
            
            console.log("? Detecting local Docker node...");
            
            // Increase retries to allow Docker time to start (5 attempts * 1s)
            for (let i = 0; i < 5; i++) {
                for (const addr of localMultiaddrs) {
                    try {
                        console.log(`? Attempting to dial local node (Attempt ${i+1}/5): ${addr}`);
                        await this.node.dial(addr);
                        // Wait up to 2s for peer handshake
                        await Promise.race([
                            waitForRemotePeer(this.node, [Protocols.LightPush, Protocols.Filter, Protocols.Store]),
                            new Promise((_, reject) => setTimeout(() => reject(new Error("Peer handshake timeout")), 2000))
                        ]);
                        
                        console.log(`? SUCCESS: Connected to local Docker node at ${addr}`);
                        connected = true;
                        break;
                    } catch (dialErr) {
                        console.warn(`  Failed to connect to ${addr}:`, dialErr);
                    }
                }
                if (connected) break;
                await new Promise(r => setTimeout(r, 1000));
            }

            // 2. Fallback to Public Nodes if Local Failed
            if (!connected) {
                console.warn("Could not connect to local node after retries. Falling back to public bootstrap nodes...");
                await this.node.stop();
                
                this.node = await createLightNode({
                    defaultBootstrap: true,
                });
                await this.node.start();
                
                try {
                    await waitForRemotePeer(this.node);
                    console.log("Connected to public Waku network");
                } catch (err) {
                    console.error("Failed to connect to public network:", err);
                }
            }

            console.log("Waku Node ready.");
        } catch (e) {
            console.error("Failed to init Waku:", e);
            throw e;
        }
    }

  getUser() {
    return this.user;
  }

  // 1:1 Conversation
  async createDirectConversation(otherPublicKey: string): Promise<Conversation> {
    if (!otherPublicKey) throw new Error("Missing otherPublicKey");
    
    // Normalize IDs to lowercase for consistent topic generation
    const myId = this.user.id.toLowerCase();
    const otherId = otherPublicKey.toLowerCase();
    
    const sorted = [myId, otherId].sort().join('-');
    const hash = await CryptoUtils.sha256(sorted);
    const id = hash.slice(2, 12); // Short hash
    
    // Derive shared key
    let key;
    try {
        key = await CryptoUtils.deriveSharedSecret(this.user.privateKey, otherPublicKey);
    } catch (e) {
        console.error("Derive key failed", e, "PubKey:", otherPublicKey);
        throw e;
    }
    
    const conv: Conversation = {
      id,
      name: `Chat with ${otherPublicKey.slice(0, 6)}...`,
      isGroup: false,
      members: [this.user.id, otherPublicKey],
      admins: [],
      key
    };
    
    this.conversations.set(id, conv);
    return conv;
  }

  // Group Conversation
  async createGroupConversation(name: string, memberIds: string[]): Promise<Conversation> {
    const id = uuidv4();
    const key = await CryptoUtils.generateSymmetricKey();
    
    // In a real app, we would encrypt this key and send it to members via 1:1 channels.
    // For this demo, we assume the key is shared out-of-band or we simulate it.
    // We will just return the conversation details to be shared.
    
    const conv: Conversation = {
      id,
      name,
      isGroup: true,
      members: [this.user.id, ...memberIds],
      admins: [this.user.id],
      key
    };
    
    this.conversations.set(id, conv);
    return conv;
  }

  // Join a group (if we have the details)
  joinConversation(conv: Conversation) {
    const normalized: Conversation = {
      ...conv,
      admins: conv.admins ?? []
    };
    this.conversations.set(conv.id, normalized);
  }

  // Join the public lobby
  async joinLobby(): Promise<Conversation> {
      const lobbyId = "lobby-001";
      // Fixed key for lobby (zero key or derived from id)
      // For demo, we use a fixed hex key
      const key = "0x0000000000000000000000000000000000000000000000000000000000000001";
      
      const conv: Conversation = {
          id: lobbyId,
          name: "Global Lobby",
          isGroup: true,
          members: [],
          admins: [],
          key
      };
      
      this.conversations.set(lobbyId, conv);
      return conv;
  }

  // Get Content Topic for a conversation
  private getContentTopic(convId: string) {
    return `${CONTENT_TOPIC_PREFIX}${convId}/proto`;
  }

  leaveConversation(convId: string) {
    this.conversations.delete(convId);
    this.callbacks.delete(convId);
    for (const [messageId, info] of this.messageIndex.entries()) {
      if (info.conversationId === convId) this.messageIndex.delete(messageId);
    }
    for (const [messageId, info] of this.pendingRevokes.entries()) {
      if (info.conversationId === convId) this.pendingRevokes.delete(messageId);
    }
  }

  private buildSignaturePayload(msg: ChatMessage) {
    const ref = msg.referenceId ?? "";
    return ethers.toUtf8Bytes(`${msg.id}|${msg.timestamp}|${msg.conversationId}|${msg.type}|${msg.content}|${ref}`);
  }

  private isAdmin(conv: Conversation, senderId: string) {
    return (conv.admins ?? []).some(admin => admin.toLowerCase() === senderId.toLowerCase());
  }

  private canRevoke(conv: Conversation, revokeSenderId: string, targetSenderId: string) {
    if (revokeSenderId.toLowerCase() === targetSenderId.toLowerCase()) return true;
    if (conv.isGroup && this.isAdmin(conv, revokeSenderId)) return true;
    return false;
  }

  // Helper to debug peers
    private async logPeers() {
        if (!this.node) return;
        const peers = this.node.libp2p.getPeers();
        console.log(`Debug: Connected to ${peers.length} peers`);
        for (const peer of peers) {
            console.log(`Peer ${peer.toString()}:`);
            // In some libp2p versions, protocols is a property, in others via store
            // We'll try to get it from the peer store if possible, or just log the peer object structure if needed
            // But usually getPeers returns PeerId[], we need to look them up in peerStore
            try {
                const peerInfo = await this.node.libp2p.peerStore.get(peer);
                console.log(`  Protocols:`, peerInfo.protocols);
                console.log(`  Addresses:`, peerInfo.addresses.map(a => a.multiaddr.toString()));
            } catch (e) {
                console.log(`  Could not get details for peer ${peer.toString()}`);
            }
        }
    }

    async subscribe(convId: string, callback: (msg: ChatMessage) => void) {
        if (!this.node) throw new Error("Waku node not initialized");
        
        await this.logPeers();

        const conv = this.conversations.get(convId);
    if (!conv) throw new Error("Conversation not found");

    this.callbacks.set(convId, callback);

    const topic = this.getContentTopic(convId);
    const decoder = createDecoder(topic, routingInfo);

    console.log(`Subscribing to ${topic}`);

    // Define message processor to be used by both Filter (realtime) and Store (history)
    const processMessage = async (wakuMsg: any) => {
      // console.log("Processing Waku Message:", wakuMsg.timestamp); 
      if (!wakuMsg.payload) return;
      
      try {
        if (!conv.key) {
            console.error("Conversation missing key", convId);
            return;
        }

        // Decrypt payload
        const payloadHex = ethers.hexlify(wakuMsg.payload);
        
        let decryptedJsonStr: string;
        try {
            decryptedJsonStr = await CryptoUtils.decrypt(conv.key, payloadHex);
        } catch (e) {
            // console.warn("Failed to decrypt message", e); // Common if not meant for us or bad key
            return;
        }

        const protobufHex = decryptedJsonStr; 
        const protobufBuffer = Buffer.from(protobufHex, 'hex');
        
        const decoded = ChatMessageProto.decode(protobufBuffer);
        // Force longs to Number to match TypeScript type and sendMessage behavior
        const msg = ChatMessageProto.toObject(decoded, { defaults: true, bytes: Array, longs: Number }) as ChatMessage;

        if (msg.conversationId !== conv.id) return;

        // Verify Signature
        if (!msg.signature || msg.signature.length === 0) return;
        const dataToSign = this.buildSignaturePayload(msg);
        const isValid = CryptoUtils.verify(msg.senderId, dataToSign, ethers.hexlify(new Uint8Array(msg.signature)));
        if (!isValid) {
            console.warn(`Invalid signature for msg ${msg.id}`);
            return;
        }

        // Dedup
        if (this.processedMessages.has(msg.id)) {
            return;
        }
        this.processedMessages.add(msg.id);

        if (msg.type === MessageType.REVOKE && msg.referenceId) {
            const target = this.messageIndex.get(msg.referenceId);
            if (!target) {
                this.pendingRevokes.set(msg.referenceId, {
                    senderId: msg.senderId,
                    conversationId: msg.conversationId,
                    timestamp: msg.timestamp
                });
                return;
            }
            if (!this.canRevoke(conv, msg.senderId, target.senderId)) {
                console.warn(`Unauthorized revoke ignored: ${msg.id}`);
                return;
            }
            console.log("Revoke processed:", msg.id);
            callback(msg);
            return;
        }

        this.messageIndex.set(msg.id, { senderId: msg.senderId, conversationId: msg.conversationId });

        const pending = this.pendingRevokes.get(msg.id);
        if (pending && this.canRevoke(conv, pending.senderId, msg.senderId)) {
            const revokeMsg: ChatMessage = {
                id: uuidv4(),
                timestamp: pending.timestamp,
                senderId: pending.senderId,
                type: MessageType.REVOKE,
                content: "",
                referenceId: msg.id,
                conversationId: msg.conversationId,
                signature: new Uint8Array(0)
            };
            this.pendingRevokes.delete(msg.id);
            callback(msg);
            callback(revokeMsg);
            return;
        }

        console.log("Message processed:", msg.id);
        callback(msg);

      } catch (e) {
        console.error("Error processing message", e);
      }
    };

    // 1. Subscribe to Real-time Messages
    await this.node.filter.subscribe([decoder], processMessage);

    const maxStoreAttempts = 3;
    for (let attempt = 1; attempt <= maxStoreAttempts; attempt++) {
        try {
            console.log(`Querying Store for history: ${topic} (attempt ${attempt}/${maxStoreAttempts})`);
            await Promise.race([
                waitForRemotePeer(this.node, [Protocols.Store]),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Store peer wait timeout")), 3000))
            ]);
            await this.node.store.queryWithOrderedCallback(
                [decoder],
                processMessage,
                {
                    paginationForward: true,
                    paginationLimit: 50
                }
            );
            console.log("History retrieval complete");
            break;
        } catch (storeErr) {
            console.warn(`Store query failed (attempt ${attempt}/${maxStoreAttempts})`, storeErr);
            if (attempt < maxStoreAttempts) {
                await new Promise(r => setTimeout(r, 1000 * attempt));
            }
        }
    }
  }

  async sendMessage(convId: string, content: string, type: MessageType = MessageType.TEXT, refId?: string): Promise<string> {
    if (!this.node) throw new Error("Node not started");
    const conv = this.conversations.get(convId);
    if (!conv || !conv.key) throw new Error("Invalid conversation");

    const msgId = uuidv4();
    const timestamp = Date.now();
    
    // Create Message
    const msg: any = {
      id: msgId,
      timestamp,
      senderId: this.user.id,
      type,
      content: content || "",
      referenceId: refId || "",
      conversationId: convId,
      signature: new Uint8Array(0) // Placeholder
    };

    // Sign critical fields
    const dataToSign = this.buildSignaturePayload(msg);
    const signatureHex = await CryptoUtils.sign(this.user.privateKey, dataToSign);
    msg.signature = ethers.getBytes(signatureHex);

    // Encode to Protobuf
    const errMsg = ChatMessageProto.verify(msg);
    if (errMsg) throw Error(errMsg);
    
    const buffer = ChatMessageProto.encode(msg).finish();
    const protobufHex = Buffer.from(buffer).toString('hex');

    // Encrypt
    const ciphertextHex = await CryptoUtils.encrypt(conv.key, protobufHex);
    const payload = Buffer.from(ciphertextHex.slice(2), 'hex'); // remove 0x

    // Send to Waku
    const topic = this.getContentTopic(convId);
    const encoder = createEncoder({ contentTopic: topic, routingInfo });
    
    await this.logPeers();

    console.log(`Sending message to ${topic}, payload len: ${payload.length}`);
    const maxAttempts = 3;
    const timeoutMs = 6000;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const res = await Promise.race([
                this.node.lightPush.send(encoder, { payload }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Send timeout")), timeoutMs))
            ]);
            console.log("Message sent result:", res);
            if ((res as any)?.failures && (res as any).failures.length > 0) {
                console.warn("Send failures:", (res as any).failures.map((f: any) => f.error));
            }
            return msgId;
        } catch (e) {
            lastError = e;
            console.warn(`Send attempt ${attempt} failed`, e);
            await new Promise(r => setTimeout(r, 300 * attempt));
        }
    }
    console.error("Waku Send Failed", lastError);
    throw lastError;
    
    // Also trigger local callback if needed? No, we rely on subscription or optimistic UI.
  }

  async revokeMessage(convId: string, targetMsgId: string) {
    return this.sendMessage(convId, "", MessageType.REVOKE, targetMsgId);
  }
}
