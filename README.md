# 基于 Waku 的“迷你加密聊天”封装 (Waku Mini Chat)

[![Waku](https://img.shields.io/badge/Waku-v2-green)](https://waku.org/)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

这是一个基于 [Waku Protocol](https://waku.org/) 的去中心化、端到端加密的即时通讯应用。支持 1:1 单聊、群聊、消息撤回与本地删除功能。

---

## ✨ 核心特性

- **🌐 去中心化通信**：不依赖中心化服务器，使用 Waku P2P 网络进行消息路由。
- **🔒 端到端加密 (E2EE)**：
  - **单聊**：基于 ECDH (secp256k1) + AES-256-GCM 加密，确保只有对话双方能解密。
  - **群聊**：支持对称密钥加密的群组会话。
- **✍️ 消息完整性**：每条消息均由发送方私钥签名，防止篡改。
- **🔄 消息撤回 (Revocation)**：采用 Tombstone (墓碑) 机制实现的逻辑撤回，支持权限验证（仅发送者可撤回）。
- **🗑️ 本地删除**：支持仅在本地设备移除消息记录。
- **🚀 双模连接支持**：
  - **优先本地**：自动检测并连接本地 Docker Waku 节点（低延迟、隐私性强）。
  - **自动回退**：若本地节点不可用，自动切换至 Waku 全球公共节点（高可用性）。
- **📜 历史消息**：集成 Waku Store 协议，支持从历史节点拉取离线期间的消息。

---

## 🚀 快速开始

### 前置要求
- **Node.js** (v16+)
- **Docker** (可选，推荐用于运行本地私有节点)

### 1. 启动本地 Waku 节点 (推荐)
为了获得最佳的连接速度和稳定性，建议运行本地节点：

```bash
# 启动 nwaku 节点
docker-compose up -d

# 查看运行状态
docker ps
# 应该看到 waku-chat-app-nwaku-1 正在运行，端口 8000/9000/60000
```

> **注意**：如果不运行 Docker，应用会自动连接到 Waku 的公共测试节点，但可能会受到网络波动影响。

### 2. 启动前端应用

```bash
# 安装依赖
npm install

# 启动开发服务器
npm run dev
```

访问浏览器 [http://localhost:5173](http://localhost:5173)。

---

## 📖 演示脚本 (Demo Script)

为了验证功能，建议开启 **两个不同的浏览器窗口** (如 Chrome 和 Edge，或一个普通窗口一个无痕窗口) 来模拟不同的用户。

### 场景一：1:1 加密单聊
1. **用户 A**：打开应用，点击左下角图标复制自己的 ID。
2. **用户 B**：打开应用，点击侧边栏 **`+`** 号 -> 选择 **"Start Direct Chat"**。
3. **用户 B**：粘贴用户 A 的 ID 并开始聊天。
4. **发送消息**：
   - A 发送 "Hello B"。
   - B 收到消息并自动解密显示。
   - B 回复 "Hi A"。
5. **验证加密**：所有消息在网络传输中均为密文，只有持有对应私钥的 A 和 B 能解密。

### 场景二：公共群聊 (Public Lobby)
1. **用户 A & B**：默认都会加入 "Global Lobby" 群组。
2. **广播消息**：
   - A 在 Global Lobby 发送 "大家好"。
   - B（以及其他所有在线用户）都能实时接收到该消息。

### 场景三：消息撤回 (Revoke)
1. **用户 A**：在 1:1 或群聊中发送一条消息 "这条信息发错了"。
2. **用户 B**：看到该消息。
3. **用户 A**：鼠标悬停在该消息上，点击 **撤回图标 (RotateCcw)** -> 确认。
4. **验证**：
   - A 的界面显示 "🚫 Message revoked"。
   - B 的界面也实时更新为 "🚫 Message revoked"。
   - **权限验证**：B 尝试点击撤回 A 的消息，系统将不予处理（签名不匹配）。

### 场景四：本地删除 (Local Delete)
1. **用户 A**：点击某条消息旁的 **删除图标 (Trash2)**。
2. **验证**：
   - 该消息从 A 的界面消失。
   - B 的界面**不受影响**，仍可见该消息。

---

## 🛠️ 技术架构简述

详细设计文档请参考 [docs/design.md](docs/design.md)。

### 关键技术栈
- **协议栈**：`@waku/sdk` (Light Push, Filter, Store)
- **前端框架**：React + TypeScript + Vite
- **UI 组件**：Tailwind CSS + Lucide Icons
- **加密库**：Web Crypto API + ethers.js (处理 secp256k1 签名/密钥派生)
- **序列化**：Protocol Buffers (protobufjs)

### Waku Topic 规划
- **PubSub Topic (路由层)**: `/waku/2/rs/1/0` (Waku v2 默认分片)
- **Content Topic (应用层)**:
  - 格式：`/waku-mini-chat/1/chat-{conversationId}/proto`
  - 1:1 会话 ID 生成：`SHA256(Sort(UserA_PubKey, UserB_PubKey))`
  - 群聊会话 ID：UUID 或固定标识

---

## 📂 项目结构

```
waku-chat-app/
├── src/
│   ├── sdk/
│   │   ├── WakuChat.ts       # 核心 SDK 封装 (Init, Send, Subscribe, Store)
│   │   ├── crypto.ts         # 加密签名逻辑 (ECDH, AES-GCM, ECDSA)
│   │   ├── proto.ts          # Protobuf 消息定义与编解码
│   │   └── types.ts          # 类型定义
│   ├── components/           # React UI 组件
│   ├── App.tsx               # 应用主逻辑
│   └── main.tsx              # 入口文件
├── docs/
│   └── design.md             # 详细设计文档
├── docker-compose.yml        # 本地 Waku 节点配置
└── package.json
```

---

## 🧪 测试

项目包含自动化的单元测试，覆盖了核心 SDK 逻辑：

```bash
npm test
```

测试内容包括：
- Waku 节点初始化与连接切换
- 1:1 对话加密解密流
- 消息签名与完整性验证
- 消息撤回权限验证
- 消息 ID 去重逻辑
