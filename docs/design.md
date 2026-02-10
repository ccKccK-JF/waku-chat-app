# Waku Mini Chat 设计文档

## 1. 系统架构 (Architecture)

### 1.1 概览
本系统是一个基于 Waku 协议的去中心化即时通讯应用 (DApp)。它不需要任何中心化服务器来存储或转发消息，消息在 Waku 的 P2P 网络中进行路由。
- **通信底层**: Waku Protocol (通过 `@waku/sdk`)
- **应用层**: React + TypeScript
- **安全层**: 端到端加密 (E2EE) + 数字签名
- **数据层**: Protocol Buffers (序列化)

### 1.2 Waku 协议选择与节点模式 (Light Node)
由于在浏览器环境中运行，资源受限且无法保持长连接，我们采用了 **Light Node** 模式，而不是全节点 (Relay Node)。
- **Light Push**: 用于发送消息。客户端不直接参与 Gossip 网络，而是将消息推送给一个 Relay 节点代为广播。
- **Filter**: 用于接收消息。客户端订阅特定的 Content Topic，只有匹配的消息才会被转发给客户端，节省带宽。
- **Store**: 用于拉取历史消息。当客户端上线或切换会话时，向 Store 节点查询过去一段时间内的消息，解决离线消息问题。

---

## 2. Topic 规划与路由

Waku 使用两级 Topic 机制，我们需要明确区分：

### 2.1 PubSub Topic (路由层)
这是 Waku 网络的路由标识，用于将庞大的节点网络切分成逻辑分片。我们使用 Waku v2 的默认推荐分片：
- **Topic**: `/waku/2/rs/1/0`
- **Cluster ID**: 1
- **Shard ID**: 0

应用层所有的消息都通过这一个 PubSub Topic 传输，确保应用能连接到最广泛的 Waku 节点网络。

### 2.2 Content Topic (应用层标识)
这是应用逻辑上的标识，用于区分不同的会话 (Conversation)。只有订阅了特定 Content Topic 的客户端才会收到消息。

**格式规范**: `/waku-mini-chat/1/chat-{conversationId}/proto`

| 类型 | Conversation ID 生成规则 | 示例 Content Topic |
|------|------------------------|-------------------|
| **1:1 单聊** | `SHA256(Sort(UserA_PubKey, UserB_PubKey)).slice(0, 10)` <br> *注：通过双方公钥排序后哈希，保证双方生成的 ID 一致* | `/waku-mini-chat/1/chat-a1b2c3d4e5/proto` |
| **群聊** | UUID 或 固定字符串标识 (如 `lobby-001`) | `/waku-mini-chat/1/chat-lobby-001/proto` |

---

## 3. 消息格式与序列化

使用 **Protocol Buffers (Protobuf)** 进行序列化，以保证消息体积最小化和强类型安全性。

### 3.1 Protobuf 定义
```protobuf
syntax = "proto3";

message ChatMessage {
  string id = 1;            // 应用层唯一消息 ID (UUIDv4)
  uint64 timestamp = 2;     // 发送时间戳 (Unix ms)
  string senderId = 3;      // 发送者公钥 (用于验签)
  enum MessageType {
    TEXT = 0;
    REVOKE = 1;
  }
  MessageType type = 4;     // 消息类型
  string content = 5;       // 消息内容 (加密后的密文 或 撤回指令)
  string referenceId = 6;   // 引用 ID (仅在撤回时使用，指向被撤回的消息ID)
  string conversationId = 7; // 所属会话 ID
  bytes signature = 8;      // 核心字段的 ECDSA 签名
}
```

---

## 4. 安全方案与加密 (Security)

我们实现了应用层的端到端加密 (E2EE)，确保即使 Waku 节点也无法查看消息内容。

### 4.1 加密策略 (FR5)
- **1:1 单聊 (ECDH + AES)**:
  1. **密钥协商**: 使用 **ECDH (Elliptic Curve Diffie-Hellman)** 算法。
     - `SharedSecret = ECDH(MyPrivateKey, PeerPublicKey)`
  2. **密钥派生**: `SessionKey = SHA256(SharedSecret)`
  3. **加密算法**: **AES-256-GCM**
     - 输入: `SessionKey`, `Plaintext`, `Random IV`
     - 输出: `Ciphertext` (包含 IV 和 AuthTag)
  
- **群聊 (Pre-shared Key)**:
  - 当前 Demo 使用预共享的对称密钥 (Symmetric Key) 进行演示。
  - *未来扩展建议：使用 MLS (Messaging Layer Security) 协议管理群组密钥。*

### 4.2 身份验证与完整性 (Integrity)
每条消息都包含发送者的 **ECDSA 签名**：
- **签名内容**: `hash(id + timestamp + conversationId + type + content + referenceId)`
- **验证流程**:
  1. 接收方收到消息。
  2. 从 `signature` 恢复出签名者的公钥地址。
  3. 验证恢复的地址是否与消息中的 `senderId` 一致。
  4. 只有签名通过的消息才会被显示，防止消息篡改或伪造。

---

## 5. 撤回与删除机制 (FR4)

### 5.1 去中心化环境下的挑战
在 P2P 网络中，消息一旦广播，就会存储在各个节点的缓冲区或数据库中。因此，**无法物理上删除**已经扩散到全网的数据。

### 5.2 墓碑机制 (Tombstone) 方案
我们采用“逻辑撤回”策略：

1. **发起撤回**: 用户 A 想要撤回消息 `M1`。
2. **发送指令**: 客户端构造一个新消息 `M2`：
   - `type`: `REVOKE`
   - `referenceId`: `M1.id`
   - `signature`: `Sign(A)`
3. **接收处理**: 客户端收到 `M2` 后：
   - 验证 `M2` 的签名是否合法。
   - **鉴权**: 检查 `M2.senderId` 是否等于 `M1.senderId`（只有原发送者能撤回）。
   - 如果验证通过，在界面上找到 `M1`，将其内容替换为 "Message revoked" 或直接隐藏。
4. **一致性**: 新上线或通过 Store 拉取历史的客户端也会收到 `M2`，从而达到最终一致的撤回状态。

### 5.3 本地删除 (FR4)
本地删除仅影响当前设备。客户端在本地数据库/内存中移除该消息 ID 的记录，不发送任何网络消息。

---

## 6. 历史消息与 Store 协议 (FR3)

### 6.1 为什么需要 Store？
Waku 是基于 PubSub 的实时协议。如果用户离线，他们将错过离线期间的所有消息。

### 6.2 实现细节
- **查询节点**: 客户端启动时，连接到支持 `Waku Store` 的节点 (如本地 Docker 节点或公共节点)。
- **按需拉取**:
  1. 客户端发送 `StoreQuery`，指定 `Content Topic` 和时间范围。
  2. Store 节点返回匹配的历史消息。
  3. 客户端接收并解密，与本地实时消息合并去重 (基于 Message ID)。
- **取舍**: 
  - **优点**: 实现真正的离线消息支持，提升用户体验。
  - **缺点**: 依赖 Store 节点的在线率和存储容量。在高度去中心化的场景下，可能需要多个 Store 节点提供冗余。

---

## 7. 身份管理 (FR1)

- **持久化**: 用户身份 (公私钥对) 存储在 `sessionStorage` 中，确保刷新页面不丢失身份，但不同标签页可以模拟不同用户。
- **PeerID vs AppID**: 
  - `PeerID` 是 Waku 节点在 P2P 网络中的身份，用于连接发现。
  - `senderId` (公钥) 是应用层的用户身份，用于加密和签名。两者解耦，保护隐私。
