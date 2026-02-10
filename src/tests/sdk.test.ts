/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WakuChat } from '../sdk/WakuChat';
import { MessageType } from '../sdk/types';

// Mock Network
const subscribers: { topic: string, callback: Function }[] = [];
const publish = (topic: string, payload: Uint8Array) => {
  subscribers.forEach(sub => {
    if (sub.topic === topic) {
      // Simulate async network delay
      setTimeout(() => sub.callback({ payload }), 10);
    }
  });
};

vi.mock('@waku/sdk', () => ({
  createLightNode: vi.fn(async () => ({
    start: vi.fn(),
    stop: vi.fn(),
    dial: vi.fn(),
    lightPush: {
      send: vi.fn(async (encoder: any, { payload }: any) => {
        publish(encoder.contentTopic, payload);
      })
    },
    filter: {
      subscribe: vi.fn(async (decoders: any[], callback: any) => {
        const topic = decoders[0].contentTopic;
        subscribers.push({ topic, callback });
      })
    },
    store: {
      queryWithOrderedCallback: vi.fn(async () => {})
    },
    libp2p: {
      getPeers: vi.fn(() => []),
      peerStore: {
        get: vi.fn(async () => ({ protocols: [], addresses: [] }))
      }
    }
  })),
  waitForRemotePeer: vi.fn(async () => {}),
  createEncoder: vi.fn(({ contentTopic }: any) => ({ contentTopic })),
  createDecoder: vi.fn((contentTopic: string) => ({ contentTopic })),
  Protocols: {
    LightPush: 'LightPush',
    Filter: 'Filter',
    Store: 'Store'
  }
}));

describe('WakuChat SDK', () => {
  let chatA: WakuChat;
  let chatB: WakuChat;
  let chatC: WakuChat;

  beforeEach(async () => {
    // Clear network
    subscribers.length = 0;

    // Ensure distinct identities by clearing storage between inits
    if (window.localStorage) window.localStorage.clear();
    chatA = new WakuChat();
    
    if (window.localStorage) window.localStorage.clear();
    chatB = new WakuChat();
    
    if (window.localStorage) window.localStorage.clear();
    chatC = new WakuChat();

    await chatA.init();
    await chatB.init();
    await chatC.init();
  });

  it('should support 1:1 chat between A and B', async () => {
    const userA = chatA.getUser();
    const userB = chatB.getUser();

    // A creates conversation with B
    const convA = await chatA.createDirectConversation(userB.id);
    // B creates conversation with A (same logic)
    const convB = await chatB.createDirectConversation(userA.id);

    // B subscribes
    const receivedMsgs: any[] = [];
    await chatB.subscribe(convB.id, (msg) => receivedMsgs.push(msg));

    // A sends message
    await chatA.sendMessage(convA.id, "Hello B!");

    // Wait for network
    await new Promise(r => setTimeout(r, 100));

    expect(receivedMsgs.length).toBe(1);
    expect(receivedMsgs[0].content).toBe("Hello B!");
    expect(receivedMsgs[0].senderId).toBe(userA.id);
  });

  it('should support Group chat (A, B, C)', async () => {
    const userA = chatA.getUser();
    const userB = chatB.getUser();
    const userC = chatC.getUser();

    // A creates group
    const convA = await chatA.createGroupConversation("Group 1", [userB.id, userC.id]);
    
    // Share Invite Code (Simulated)
    const inviteCode = JSON.parse(JSON.stringify({
        id: convA.id,
        name: convA.name,
        isGroup: convA.isGroup,
        members: convA.members,
        key: convA.key
    }));

    // B and C join
    chatB.joinConversation(inviteCode);
    chatC.joinConversation(inviteCode);

    // Subscribe
    const msgsB: any[] = [];
    const msgsC: any[] = [];
    await chatB.subscribe(convA.id, (m) => msgsB.push(m));
    await chatC.subscribe(convA.id, (m) => msgsC.push(m));

    // A sends
    await chatA.sendMessage(convA.id, "Hello Group!");

    await new Promise(r => setTimeout(r, 100));

    expect(msgsB.length).toBe(1);
    expect(msgsB[0].content).toBe("Hello Group!");
    expect(msgsC.length).toBe(1);
    expect(msgsC[0].content).toBe("Hello Group!");
  });

  it('should handle Message Revocation', async () => {
    const userB = chatB.getUser();
    const convA = await chatA.createDirectConversation(userB.id);
    const convB = await chatB.createDirectConversation(chatA.getUser().id);

    const msgsB: any[] = [];
    await chatB.subscribe(convB.id, (m) => msgsB.push(m));

    // 1. Send Message
    const msgId = await chatA.sendMessage(convA.id, "Mistake");
    await new Promise(r => setTimeout(r, 50));
    expect(msgsB[0].content).toBe("Mistake");

    // 2. Revoke Message
    await chatA.revokeMessage(convA.id, msgId);
    await new Promise(r => setTimeout(r, 50));

    // B should receive a REVOKE message
    const revokeMsg = msgsB.find(m => m.type === MessageType.REVOKE);
    expect(revokeMsg).toBeDefined();
    expect(revokeMsg.referenceId).toBe(msgId);
  });

  it('should reject revoke from non-sender in 1:1 chat', async () => {
    const userA = chatA.getUser();
    const userB = chatB.getUser();
    const convA = await chatA.createDirectConversation(userB.id);
    const convB = await chatB.createDirectConversation(userA.id);

    const msgsA: any[] = [];
    await chatA.subscribe(convA.id, (m) => msgsA.push(m));
    await chatB.subscribe(convB.id, (m) => msgsA.push(m));

    const msgId = await chatA.sendMessage(convA.id, "Secret");
    await new Promise(r => setTimeout(r, 50));

    await chatB.revokeMessage(convB.id, msgId);
    await new Promise(r => setTimeout(r, 50));

    const revokeMsg = msgsA.find(m => m.type === MessageType.REVOKE);
    expect(revokeMsg).toBeUndefined();
  });
});
