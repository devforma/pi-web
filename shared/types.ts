export type LlmApiType =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high"

export interface LlmConfigInput {
  endpoint: string
  apiKey?: string
  keepExistingApiKey?: boolean
  modelName: string
  apiType: LlmApiType
  thinkingLevel: ThinkingLevel
  reasoning: boolean
  contextWindow: number
  maxTokens: number
  systemPrompt: string
}

export interface LlmConfigPublic {
  endpoint: string
  hasApiKey: boolean
  apiKeyPreview: string
  modelName: string
  apiType: LlmApiType
  thinkingLevel: ThinkingLevel
  reasoning: boolean
  contextWindow: number
  maxTokens: number
  systemPrompt: string
  configured: boolean
}

export interface SessionSummary {
  id: number
  title: string
  createdAt: number
  updatedAt: number
  isRunning: boolean
}

export interface ServerInfo {
  workspaceDir: string
  workspaceName: string
  dataDir: string
  config: LlmConfigPublic
  sessions: SessionSummary[]
  defaultSessionId: number
}

export type FilePreviewKind = "text" | "markdown" | "image" | "binary"

export interface FileTreeEntry {
  name: string
  path: string
  type: "file" | "directory"
  size: number
  mtime: number
  extension: string
  previewKind?: FilePreviewKind
}

export interface FileContentResponse {
  path: string
  name: string
  size: number
  mtime: number
  previewKind: FilePreviewKind
  mimeType: string
  language: string
  content?: string
  truncated?: boolean
  lineCount?: number
}

// Lightweight structural mirrors of @earendil-works/pi-durable serialized view
export interface PiTextBlock {
  type: "text"
  text: string
}

export interface PiThinkingBlock {
  type: "thinking"
  thinking: string
}

export interface PiImageBlock {
  type: "image"
  data: string
  mimeType: string
}

export interface PiToolCallBlock {
  type: "toolCall"
  id: string
  name: string
  arguments: Record<string, unknown>
}

export type PiContentBlock =
  | PiTextBlock
  | PiThinkingBlock
  | PiImageBlock
  | PiToolCallBlock
  | { type: string; [key: string]: unknown }

export interface PiUsage {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
  totalTokens?: number
  cost?: {
    input?: number
    output?: number
    cacheRead?: number
    cacheWrite?: number
    total?: number
  }
}

export interface PiModelMessage {
  role: "user" | "assistant" | "toolResult" | "system" | string
  content?: string | PiContentBlock[]
  toolCallId?: string
  toolName?: string
  isError?: boolean
  stopReason?: string
  errorMessage?: string
  model?: string
  provider?: string
  usage?: PiUsage
  timestamp?: number
}

export interface PiEntryRecord {
  id: number
  kind: string
  createdAt?: number
  head?: number | string
  data?: unknown
  model?: PiModelMessage[]
}

export interface PiToolSlot {
  callId: string
  name: string
  status: "pending" | "running" | "sleeping" | "waiting" | "done"
  output?: string
  droppedBytes?: number
  droppedLines?: number
  details?: unknown
  diagnostics?: Array<{ level?: string; code?: string; message?: string }>
  taskId?: number
  entry?: number
}

export interface PiLiveState {
  run?: {
    taskId: number
    inputs: number[]
    turns: number
    first?: number
  }
  generation?: {
    attempt: number
    message?: PiModelMessage
    retry?: {
      at: number
      error: string
    }
    deferred?: {
      pollAt: number
    }
  }
  tools?: PiToolSlot[]
  compactions?: Array<{
    taskId: number
    trigger: string
    blocking: boolean
    attempt: number
    retry?: { at: number; error: string }
  }>
  compactionFailure?: {
    taskId: number
    trigger: string
    error: string
  }
  runFailure?: {
    taskId: number
    inputs: number[]
    reason: string
    detail?: string
  }
}

export interface PiInboxItem {
  id: number
  type: "input" | "write" | string
  whenBusy?: string
  content?: string | PiContentBlock[]
}

export interface PiConversationView {
  conversation: {
    id: number | string
    createdAt?: number
  }
  entries: PiEntryRecord[]
  before?: number
  docs: {
    "pi.live"?: PiLiveState
    "pi.inbox"?: {
      items?: PiInboxItem[]
      steers?: PiInboxItem[]
      followUps?: PiInboxItem[]
    }
    "pi.usage"?: {
      models?: Record<string, PiUsage>
      tools?: Record<string, PiUsage>
    }
    "pi.agent"?: {
      model?: { provider: string; modelId: string }
      thinkingLevel?: ThinkingLevel
      cwd?: string
      instructions?: string
    }
    [key: string]: unknown
  }
}
