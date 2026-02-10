export interface User {
  id: string; // Public Key Hex
  privateKey: string; // Private Key Hex (in real app, stored securely)
}

export enum MessageType {
  TEXT = 0,
  REVOKE = 1,
}

export interface ChatMessage {
  id: string;
  timestamp: number;
  senderId: string;
  type: MessageType;
  content: string;
  referenceId?: string; // For revoke
  conversationId: string;
  signature?: Uint8Array;
}

export interface Conversation {
  id: string;
  name: string;
  isGroup: boolean;
  members: string[]; // User IDs
  admins?: string[];
  key?: string; // Symmetric Key (Hex)
}

export interface WakuChatEvents {
  onMessage: (msg: ChatMessage) => void;
}
