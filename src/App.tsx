import React, { useEffect, useState, useRef } from 'react';
import { WakuChat } from './sdk/WakuChat';
import { ChatMessage, Conversation, MessageType } from './sdk/types';
import { Copy, Trash2, RotateCcw, Send, Plus, Users, User as UserIcon } from 'lucide-react';

// UI Helper
function formatTime(ts: number) {
  return new Date(ts).toLocaleTimeString();
}

function App() {
  const [chatSdk, setChatSdk] = useState<WakuChat | null>(null);
  const [status, setStatus] = useState("Initializing Waku...");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({});
  const [input, setInput] = useState("");
  const [showNewConv, setShowNewConv] = useState(false);
  const [newConvKey, setNewConvKey] = useState("");
  const [revokedIds, setRevokedIds] = useState<Set<string>>(new Set());
  const [localDeletedIds, setLocalDeletedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const init = async () => {
      // Load saved identity (Session only for dev/testing ease)
      const savedUser = sessionStorage.getItem('waku_user');
      const user = savedUser ? JSON.parse(savedUser) : undefined;

      const sdk = new WakuChat(user);

      // Save identity if new
      if (!savedUser) {
        sessionStorage.setItem('waku_user', JSON.stringify(sdk.getUser()));
      }

      try {
        await sdk.init();
        setChatSdk(sdk);
        setStatus("Online");

        // Auto-join Lobby
        const lobby = await sdk.joinLobby();
        setConversations(prev => {
            if (prev.find(c => c.id === lobby.id)) return prev;
            return [lobby, ...prev];
        });
        // Default to Lobby
        setActiveConvId(lobby.id);

        // Load persisted conversations (mock/todo)
        
        // Subscribe to Lobby
        sdk.subscribe(lobby.id, (msg) => {
             handleIncomingMessage(lobby.id, msg);
        });
      } catch (e) {
        setStatus("Error connecting to Waku");
        console.error(e);
      }
    };
    init();
  }, []);

  const handleIncomingMessage = (convId: string, msg: ChatMessage) => {
        if (msg.type === MessageType.REVOKE && msg.referenceId) {
            setRevokedIds(prev => new Set(prev).add(msg.referenceId!));
        } else {
            setMessages(prev => {
                const current = prev[convId] || [];
                if (current.some(m => m.id === msg.id)) return prev;
                return {
                    ...prev,
                    [convId]: [...current, msg]
                };
            });
        }
  };

  const handleCreateConv = async () => {
    if (!chatSdk || !newConvKey) return;
    try {
      let conv;
      const inputTrimmed = newConvKey.trim();

      // Case 1: Join via Invite Code (JSON)
      if (inputTrimmed.startsWith('{')) {
          try {
              const invite = JSON.parse(inputTrimmed);
              if (invite.id && invite.key && invite.isGroup) {
                  conv = invite;
                  chatSdk.joinConversation(conv);
              } else {
                  throw new Error("Invalid invite code");
              }
          } catch (e) {
              alert("Invalid JSON invite code");
              return;
          }
      } 
      // Case 2: Create Group (Comma separated)
      else if (inputTrimmed.includes(',')) {
         const members = inputTrimmed.split(',').map(s => s.trim()).filter(s => s);
         conv = await chatSdk.createGroupConversation("Group Chat", members);
      } 
      // Case 3: 1:1 Chat
      else {
         conv = await chatSdk.createDirectConversation(inputTrimmed);
      }
      
      // Check if already exists
      const exists = conversations.find(c => c.id === conv.id);
      if (exists) {
          setActiveConvId(exists.id);
          setShowNewConv(false);
          setNewConvKey("");
          return; // Already subscribed
      }

      setConversations(prev => [...prev, conv]);
      setActiveConvId(conv.id);
      setShowNewConv(false);
      setNewConvKey("");
      
      // Subscribe
      chatSdk.subscribe(conv.id, (msg) => {
        handleIncomingMessage(conv.id, msg);
      });
      
    } catch (e) {
      alert("Error creating conversation: " + e);
    }
  };

  const getInviteCode = (conv: Conversation) => {
      return JSON.stringify({
          id: conv.id,
          name: conv.name,
          isGroup: conv.isGroup,
          members: conv.members,
          admins: conv.admins ?? [],
          key: conv.key
      });
  };

  const copyInvite = (conv: Conversation) => {
      navigator.clipboard.writeText(getInviteCode(conv));
      alert("Invite code copied! Share this with others to join.");
  };


  const handleSend = async () => {
    if (!chatSdk || !activeConvId || !input.trim()) return;
    try {
      const msgId = await chatSdk.sendMessage(activeConvId, input);
      // Optimistic update
      const conv = conversations.find(c => c.id === activeConvId);
      if (conv) {
          const msg: ChatMessage = {
              id: msgId,
              timestamp: Date.now(),
              senderId: chatSdk.getUser().id,
              type: MessageType.TEXT,
              content: input,
              conversationId: activeConvId
          };
          setMessages(prev => {
            const current = prev[activeConvId] || [];
            // Dedup check in case it arrived via Waku first
            if (current.some(m => m.id === msg.id)) return prev;
            return {
                ...prev,
                [activeConvId]: [...current, msg]
            };
          });
      }
      setInput("");
    } catch (e) {
      console.error(e);
      alert("Send failed");
    }
  };

  const handleRevoke = async (msg: ChatMessage) => {
    if (!chatSdk || !activeConvId) return;
    if (confirm("Revoke this message for everyone?")) {
        await chatSdk.revokeMessage(activeConvId, msg.id);
        setRevokedIds(prev => new Set(prev).add(msg.id));
    }
  };

  const handleDeleteLocal = (msgId: string) => {
      setLocalDeletedIds(prev => new Set(prev).add(msgId));
  };

  const copyId = () => {
      if (chatSdk) {
          navigator.clipboard.writeText(chatSdk.getUser().id);
          alert("ID copied!");
      }
  };

  const activeMessages = activeConvId ? (messages[activeConvId] || []) : [];
  // Filter locally deleted
  const displayMessages = activeMessages.filter(m => !localDeletedIds.has(m.id));

  return (
    <div className="flex h-screen bg-gray-100 font-sans text-sm">
      {/* Sidebar */}
      <div className="w-80 bg-white border-r flex flex-col">
        <div className="p-4 border-b bg-gray-50">
          <h1 className="font-bold text-lg mb-1">Waku Mini Chat</h1>
          <div className="text-xs text-gray-500 flex items-center gap-2">
            Status: <span className={status === "Online" ? "text-green-600" : "text-red-600"}>{status}</span>
          </div>
          {chatSdk && (
              <button onClick={copyId} className="mt-2 text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded flex items-center gap-1 hover:bg-blue-200">
                  <Copy size={12}/> Copy My ID
              </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {conversations.map(c => (
            <div 
                key={c.id} 
                onClick={() => setActiveConvId(c.id)}
                className={`p-3 border-b cursor-pointer hover:bg-gray-50 ${activeConvId === c.id ? 'bg-blue-50' : ''}`}
            >
              <div className="font-medium flex items-center gap-2">
                  {c.isGroup ? <Users size={16}/> : <UserIcon size={16}/>}
                  {c.name}
              </div>
              <div className="text-xs text-gray-400 truncate">{c.id}</div>
            </div>
          ))}
        </div>

        <div className="p-4 border-t">
          <button 
            onClick={() => setShowNewConv(true)}
            className="w-full bg-blue-600 text-white py-2 rounded flex items-center justify-center gap-2 hover:bg-blue-700"
          >
            <Plus size={16}/> New Chat
          </button>
        </div>
      </div>

      {/* Main Chat */}
      <div className="flex-1 flex flex-col">
        {activeConvId ? (
            <>
                {/* Header */}
                <div className="p-4 bg-white border-b font-medium shadow-sm flex justify-between items-center">
                    <span>{conversations.find(c => c.id === activeConvId)?.name}</span>
                    {conversations.find(c => c.id === activeConvId)?.isGroup && (
                         <button onClick={() => copyInvite(conversations.find(c => c.id === activeConvId)!)} className="text-xs bg-gray-100 p-2 rounded hover:bg-gray-200 flex items-center gap-1">
                             <Users size={12}/> Copy Invite Code
                         </button>
                    )}
                </div>

                {/* Messages */}
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {displayMessages.map(msg => {
                        const isMe = msg.senderId === chatSdk?.getUser().id;
                        const isRevoked = revokedIds.has(msg.id);
                        
                        return (
                            <div key={msg.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                                <div className={`max-w-[70%] rounded-lg p-3 ${isMe ? 'bg-blue-500 text-white' : 'bg-white border'}`}>
                                    {/* Meta */}
                                    <div className={`text-xs mb-1 opacity-70 flex justify-between gap-4 ${isMe ? 'text-blue-100' : 'text-gray-400'}`}>
                                        <span>{msg.senderId.slice(0, 8)}...</span>
                                        <span>{formatTime(msg.timestamp)}</span>
                                    </div>

                                    {/* Content */}
                                    <div className="break-words">
                                        {isRevoked ? (
                                            <span className="italic opacity-60 flex items-center gap-1">
                                                <RotateCcw size={14}/> Message revoked
                                            </span>
                                        ) : (
                                            msg.content
                                        )}
                                    </div>

                                    {/* Actions */}
                                    {!isRevoked && (
                                        <div className={`mt-2 flex gap-2 justify-end opacity-0 hover:opacity-100 transition-opacity`}>
                                            <button onClick={() => handleDeleteLocal(msg.id)} title="Local Delete" className="hover:text-red-300">
                                                <Trash2 size={14}/>
                                            </button>
                                            {isMe && (
                                                <button onClick={() => handleRevoke(msg)} title="Revoke (Everyone)" className="hover:text-yellow-300">
                                                    <RotateCcw size={14}/>
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Input */}
                <div className="p-4 bg-white border-t flex gap-2">
                    <input 
                        className="flex-1 border rounded px-3 py-2 outline-none focus:border-blue-500"
                        placeholder="Type a message..."
                        value={input}
                        onChange={e => setInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleSend()}
                    />
                    <button onClick={handleSend} className="bg-blue-600 text-white p-2 rounded hover:bg-blue-700">
                        <Send size={20}/>
                    </button>
                </div>
            </>
        ) : (
            <div className="flex-1 flex items-center justify-center text-gray-400">
                Select a conversation to start chatting
            </div>
        )}
      </div>

      {/* Modal */}
      {showNewConv && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center">
              <div className="bg-white p-6 rounded shadow-lg w-96">
                  <h3 className="font-bold mb-4">Start Conversation</h3>
                  <p className="text-xs text-gray-500 mb-2">
                      Enter a User ID (Public Key) for 1:1, or comma-separated IDs for Group.
                  </p>
                  <input 
                    className="w-full border p-2 rounded mb-4 text-sm"
                    placeholder="User ID(s)..."
                    value={newConvKey}
                    onChange={e => setNewConvKey(e.target.value)}
                  />
                  <div className="flex justify-end gap-2">
                      <button onClick={() => setShowNewConv(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded">Cancel</button>
                      <button onClick={handleCreateConv} className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700">Create</button>
                  </div>
              </div>
          </div>
      )}
    </div>
  );
}

export default App;
