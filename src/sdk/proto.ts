import { Type, Field } from 'protobufjs';

export const ChatMessageProto = new Type("ChatMessage")
    .add(new Field("id", 1, "string"))
    .add(new Field("timestamp", 2, "uint64"))
    .add(new Field("senderId", 3, "string"))
    .add(new Field("type", 4, "int32")) // Enum: 0=TEXT, 1=REVOKE
    .add(new Field("content", 5, "string"))
    .add(new Field("referenceId", 6, "string"))
    .add(new Field("conversationId", 7, "string"))
    .add(new Field("signature", 8, "bytes"));
