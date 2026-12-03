import path from "node:path"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import {
  createModels,
  createProvider,
  type Api,
  type Model,
  type MutableModels,
} from "@earendil-works/pi-ai"
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy"
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy"
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy"
import {
  createRegistry,
  defineDoc,
  defineExtension,
  Harness,
  LiveDoc,
  section,
  type AgentChange,
  type Conversation,
  type ConversationId,
  type ConversationView,
  type ConversationWatch,
  type EntryId,
} from "@earendil-works/pi-durable"
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node"
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"
import { CodingTools, createCodingTools } from "@earendil-works/pi-durable/tools"
import type { ConfigStore, StoredLlmConfig } from "./config.js"
import type {
  LlmConfigInput,
  LlmConfigPublic,
  SessionSummary,
} from "../shared/types.js"

const CUSTOM_PROVIDER_ID = "custom"

type SessionMetaItem = {
  id: number
  title: string
  createdAt: number
  updatedAt: number
  archived?: boolean
}

type SessionListDocState = {
  items: SessionMetaItem[]
}

const SessionListDoc = defineDoc<SessionListDocState>({
  kind: "app.sessions",
  version: 1,
  scope: "session",
  initial: () => ({ items: [] }),
  checkpointWhen: () => false,
})

const IDLE_WATCH_TTL_MS = 60_000

interface WatchedSession {
  conversation: Conversation
  watch: ConversationWatch
  latestView: ConversationView
  listeners: Set<(view: ConversationView) => void>
  idleTimer: ReturnType<typeof setTimeout> | null
}

function buildCustomModel(config: StoredLlmConfig): Model<Api> {
  const base = {
    id: config.modelName,
    name: config.modelName,
    provider: CUSTOM_PROVIDER_ID,
    baseUrl: config.endpoint,
    reasoning: config.reasoning,
    input: ["text", "image"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: config.contextWindow,
    maxTokens: config.maxTokens,
  }

  if (config.apiType === "anthropic-messages") {
    return { ...base, api: "anthropic-messages" }
  }
  if (config.apiType === "openai-responses") {
    return { ...base, api: "openai-responses" }
  }
  return { ...base, api: "openai-completions" }
}

function deriveTitle(content: string): string {
  const singleLine = content.replace(/\s+/g, " ").trim()
  if (!singleLine) return "新会话"
  return singleLine.length > 36 ? `${singleLine.slice(0, 36)}…` : singleLine
}

export class AgentService {
  private readonly workspaceDir: string
  private readonly dataDir: string
  private readonly configStore: ConfigStore
  private models: MutableModels
  private harness!: Harness
  private rootId!: number
  private watched = new Map<number, WatchedSession>()
  private watchingPromises = new Map<number, Promise<WatchedSession>>()
  private sessionListListeners = new Set<(sessions: SessionSummary[]) => void>()

  constructor(options: {
    workspaceDir: string
    dataDir: string
    configStore: ConfigStore
  }) {
    this.workspaceDir = options.workspaceDir
    this.dataDir = options.dataDir
    this.configStore = options.configStore
    this.models = createModels()
  }

  async init(): Promise<void> {
    const config = this.configStore.get()
    this.registerProviderFromConfig(config)

    const registry = createRegistry()
    try {
      const images = await createNodePhotonImages()
      registry.install(createCodingTools({ images }))
    } catch (err) {
      console.warn(
        "[agent] Photon image processor unavailable, falling back to CodingTools without resize:",
        err instanceof Error ? err.message : String(err)
      )
      registry.install(CodingTools)
    }

    const workspaceExtension = defineExtension({
      name: "workspace-agent",
      sections: [
        section(
          "workspace",
          (input) => {
            const cwd = input.env?.cwd ?? this.workspaceDir
            return [
              "You are a capable, concise workspace AI agent running inside an isolated container environment.",
              `Your working directory is: ${cwd}`,
              "User files and mounted datasets live in this workspace. Use your read, write, edit, and bash tools to inspect, analyze, and work with files directly rather than guessing.",
              "When referencing files you created or inspected, mention their relative paths clearly so the user can open and preview them.",
            ].join("\n")
          },
          { tag: false }
        ),
      ],
    })
    registry.install(workspaceExtension)

    const sqlitePath = path.join(this.dataDir, "session.sqlite")
    const storage = await openNodeSqliteStorage(sqlitePath)

    this.harness = await Harness.open(
      storage,
      {
        models: this.models,
        registry,
        env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? this.workspaceDir }),
        settings: {
          progress: {
            partialIntervalMs: 80,
            outputIntervalMs: 100,
            persistWithinMs: 1000,
          },
          retry: { maxRetries: 2 },
          toolExecution: "parallel",
        },
        onReport: (report) => {
          console.warn("[pi-durable report]", report.kind, report.error)
        },
      },
      BACKGROUND_CONTEXT
    )

    const root = await this.harness.root(BACKGROUND_CONTEXT)
    this.rootId = Number(root.id)
    await root.configure(this.buildAgentChange(config), BACKGROUND_CONTEXT)

    // Ensure root conversation is recorded in SessionListDoc
    const now = Date.now()
    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionListDoc)
      const exists = doc.items.some((item) => item.id === this.rootId)
      if (!exists && doc.items.every((item) => item.archived)) {
        doc.items.push({
          id: this.rootId,
          title: "默认会话",
          createdAt: now,
          updatedAt: now,
        })
      }
    }, BACKGROUND_CONTEXT)

    this.harness.resume()
    await this.ensureWatched(this.rootId)
  }

  private buildAgentChange(config: StoredLlmConfig): AgentChange {
    const model =
      config.endpoint && config.modelName
        ? { provider: CUSTOM_PROVIDER_ID, modelId: config.modelName }
        : null

    return {
      model,
      thinkingLevel: config.thinkingLevel,
      cwd: this.workspaceDir,
      instructions: config.systemPrompt ? config.systemPrompt : null,
    }
  }

  private registerProviderFromConfig(config: StoredLlmConfig): void {
    if (!config.endpoint || !config.modelName) {
      return
    }

    const model = buildCustomModel(config)
    const provider = createProvider({
      id: CUSTOM_PROVIDER_ID,
      name: "Custom LLM",
      baseUrl: config.endpoint,
      auth: {
        apiKey: {
          name: "Configured API Key",
          resolve: async () => ({
            auth: config.apiKey ? { apiKey: config.apiKey } : {},
          }),
        },
      },
      models: [model],
      api: {
        "openai-completions": openAICompletionsApi(),
        "openai-responses": openAIResponsesApi(),
        "anthropic-messages": anthropicMessagesApi(),
      },
    })

    this.models.setProvider(provider)
  }

  private async resolveConversation(sessionId?: number): Promise<Conversation> {
    const targetId = sessionId ?? (await this.getDefaultSessionId())
    const conv = await this.harness.conversation(
      targetId as ConversationId,
      BACKGROUND_CONTEXT
    )
    if (!conv) {
      throw new Error(`Session ${targetId} not found`)
    }
    return conv
  }

  private async ensureWatched(sessionId: number): Promise<WatchedSession> {
    const existing = this.watched.get(sessionId)
    if (existing) return existing

    const inflight = this.watchingPromises.get(sessionId)
    if (inflight) return inflight

    const promise = (async () => {
      const conversation = await this.resolveConversation(sessionId)
      const watch = await conversation.watch(BACKGROUND_CONTEXT, {
        min: 100,
        max: 200,
      })

      const entry: WatchedSession = {
        conversation,
        watch,
        latestView: watch.value,
        listeners: new Set(),
        idleTimer: null,
      }
      this.watched.set(sessionId, entry)

      let prevRunning = Boolean(
        (watch.value.docs["pi.live"] as { run?: unknown } | undefined)?.run
      )

      watch.start(async (call) => {
        if (call.kind !== "value") return
        entry.latestView = call.value
        for (const listener of entry.listeners) {
          try {
            listener(call.value)
          } catch {
            // ignore
          }
        }

        const nowRunning = Boolean(
          (call.value.docs["pi.live"] as { run?: unknown } | undefined)?.run
        )
        if (nowRunning !== prevRunning) {
          prevRunning = nowRunning
          void this.notifySessionListListeners()
        }

        if (nowRunning) {
          this.cancelIdleCleanup(entry)
        } else {
          this.scheduleIdleCleanup(sessionId, entry)
        }
      })

      this.scheduleIdleCleanup(sessionId, entry)
      return entry
    })()

    this.watchingPromises.set(sessionId, promise)
    try {
      return await promise
    } finally {
      this.watchingPromises.delete(sessionId)
    }
  }

  private cancelIdleCleanup(entry: WatchedSession): void {
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }

  private scheduleIdleCleanup(sessionId: number, entry: WatchedSession): void {
    if (entry.listeners.size > 0) return
    const isRunning = Boolean(
      (entry.latestView.docs["pi.live"] as { run?: unknown } | undefined)?.run
    )
    if (isRunning || entry.idleTimer !== null) return

    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null
      const current = this.watched.get(sessionId)
      if (!current || current !== entry || current.listeners.size > 0) return
      const stillRunning = Boolean(
        (current.latestView.docs["pi.live"] as { run?: unknown } | undefined)?.run
      )
      if (stillRunning) return
      this.watched.delete(sessionId)
      void current.watch.stop().catch(() => undefined)
    }, IDLE_WATCH_TTL_MS)
  }

  private async notifySessionListListeners(): Promise<void> {
    if (this.sessionListListeners.size === 0) return
    const list = await this.listSessions()
    for (const listener of this.sessionListListeners) {
      try {
        listener(list)
      } catch {
        // ignore
      }
    }
  }

  async getDefaultSessionId(): Promise<number> {
    const sessions = await this.listSessions()
    return sessions[0]?.id ?? this.rootId
  }

  async listSessions(): Promise<SessionSummary[]> {
    const doc = await this.harness.snapshot(SessionListDoc, BACKGROUND_CONTEXT)
    const activeItems = (doc?.items ?? []).filter((item) => !item.archived)

    const summaries = await Promise.all(
      activeItems.map(async (item): Promise<SessionSummary> => {
        const watched = this.watched.get(item.id)
        let isRunning: boolean
        if (watched) {
          isRunning = Boolean(
            (watched.latestView.docs["pi.live"] as { run?: unknown } | undefined)
              ?.run
          )
        } else {
          const live = await this.harness.snapshot(
            LiveDoc,
            item.id as ConversationId,
            BACKGROUND_CONTEXT
          )
          isRunning = Boolean(live?.run)
        }

        return {
          id: item.id,
          title: item.title,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          isRunning,
        }
      })
    )

    summaries.sort((a, b) => b.updatedAt - a.updatedAt)
    return summaries
  }

  async createSession(title?: string): Promise<SessionSummary> {
    const config = this.configStore.get()
    const conv = await this.harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: this.buildAgentChange(config),
      },
      BACKGROUND_CONTEXT
    )

    const id = Number(conv.id)
    const now = Date.now()
    const sessionTitle = title?.trim() || "新会话"

    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionListDoc)
      doc.items.push({
        id,
        title: sessionTitle,
        createdAt: now,
        updatedAt: now,
      })
    }, BACKGROUND_CONTEXT)

    await this.ensureWatched(id)
    void this.notifySessionListListeners()

    return {
      id,
      title: sessionTitle,
      createdAt: now,
      updatedAt: now,
      isRunning: false,
    }
  }

  async renameSession(sessionId: number, title: string): Promise<void> {
    const cleaned = title.trim()
    if (!cleaned) return
    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionListDoc)
      const item = doc.items.find((i) => i.id === sessionId)
      if (item) {
        item.title = cleaned
        item.updatedAt = Date.now()
      }
    }, BACKGROUND_CONTEXT)
    void this.notifySessionListListeners()
  }

  async archiveSession(sessionId: number): Promise<{ nextSessionId: number }> {
    const conv = await this.harness.conversation(
      sessionId as ConversationId,
      BACKGROUND_CONTEXT
    )
    if (conv) {
      await conv.abort(BACKGROUND_CONTEXT).catch(() => undefined)
    }

    const watched = this.watched.get(sessionId)
    if (watched) {
      this.cancelIdleCleanup(watched)
      await watched.watch.stop().catch(() => undefined)
      this.watched.delete(sessionId)
    }

    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionListDoc)
      const item = doc.items.find((i) => i.id === sessionId)
      if (item) {
        item.archived = true
      }
    }, BACKGROUND_CONTEXT)

    const remaining = await this.listSessions()
    if (remaining.length === 0) {
      const created = await this.createSession("新会话")
      return { nextSessionId: created.id }
    }

    void this.notifySessionListListeners()
    return { nextSessionId: remaining[0].id }
  }

  subscribeSessionList(
    listener: (sessions: SessionSummary[]) => void
  ): () => void {
    this.sessionListListeners.add(listener)
    return () => {
      this.sessionListListeners.delete(listener)
    }
  }

  async updateConfig(input: LlmConfigInput): Promise<LlmConfigPublic> {
    const saved = await this.configStore.update(input)
    this.registerProviderFromConfig(saved)
    const change = this.buildAgentChange(saved)

    // Apply updated model/config to all active sessions
    const sessions = await this.listSessions()
    for (const s of sessions) {
      const conv = await this.harness.conversation(
        s.id as ConversationId,
        BACKGROUND_CONTEXT
      )
      if (conv) {
        await conv.configure(change, BACKGROUND_CONTEXT)
      }
    }

    return this.configStore.getPublic()
  }

  async getView(sessionId?: number): Promise<ConversationView> {
    const targetId = sessionId ?? (await this.getDefaultSessionId())
    const watched = await this.ensureWatched(targetId)
    return watched.latestView
  }

  async subscribe(
    sessionId: number,
    listener: (view: ConversationView) => void
  ): Promise<{ initialView: ConversationView; unsubscribe: () => void }> {
    const watched = await this.ensureWatched(sessionId)
    this.cancelIdleCleanup(watched)
    watched.listeners.add(listener)
    return {
      initialView: watched.latestView,
      unsubscribe: () => {
        watched.listeners.delete(listener)
        this.scheduleIdleCleanup(sessionId, watched)
      },
    }
  }

  async submitInput(
    sessionId: number | undefined,
    content: string,
    whenBusy: "followUp" | "steer" = "followUp"
  ): Promise<{ submissionId: number; sessionId: number }> {
    const config = this.configStore.get()
    if (!config.endpoint || !config.modelName) {
      throw new Error("请先点击输入框左下角「配置模型」设置大模型 Endpoint 与 Model Name")
    }
    const conv = await this.resolveConversation(sessionId)
    const resolvedId = Number(conv.id)
    await this.ensureWatched(resolvedId)

    // Update session title on first user prompt & bump updatedAt
    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionListDoc)
      const item = doc.items.find((i) => i.id === resolvedId)
      if (item) {
        if (item.title === "新会话" || item.title === "默认会话") {
          item.title = deriveTitle(content)
        }
        item.updatedAt = Date.now()
      }
    }, BACKGROUND_CONTEXT)

    const submission = await conv.submit(
      {
        type: "input",
        content,
        whenBusy,
      },
      BACKGROUND_CONTEXT
    )

    void this.notifySessionListListeners()
    return { submissionId: Number(submission.id), sessionId: resolvedId }
  }

  async continueRun(sessionId?: number): Promise<{ submissionId: number }> {
    const conv = await this.resolveConversation(sessionId)
    const submission = await conv.submit(
      { type: "continue" },
      BACKGROUND_CONTEXT
    )
    return { submissionId: Number(submission.id) }
  }

  async abort(sessionId?: number): Promise<void> {
    const conv = await this.resolveConversation(sessionId)
    await conv.abort(BACKGROUND_CONTEXT)
  }

  async reset(sessionId?: number, handoff?: string): Promise<void> {
    const conv = await this.resolveConversation(sessionId)
    await conv.reset(handoff?.trim() || undefined, BACKGROUND_CONTEXT)
  }

  async compact(
    sessionId?: number,
    instructions?: string
  ): Promise<{ taskId: number }> {
    const conv = await this.resolveConversation(sessionId)
    const taskId = await conv.compact(
      instructions?.trim() || undefined,
      BACKGROUND_CONTEXT
    )
    return { taskId: Number(taskId) }
  }

  async loadEarlierEntries(
    sessionId: number | undefined,
    beforeEntryId: number,
    limit = 50
  ) {
    const conv = await this.resolveConversation(sessionId)
    const targetId = beforeEntryId as EntryId
    const page = await conv.entries(
      {
        maxEntryId: targetId,
        order: "descending",
      },
      limit + 1,
      undefined,
      BACKGROUND_CONTEXT
    )
    const filtered = page.items.filter((item) => item.id !== targetId).reverse()
    return {
      entries: filtered,
      hasMore: Boolean(page.next),
    }
  }

  async close(): Promise<void> {
    for (const watched of this.watched.values()) {
      this.cancelIdleCleanup(watched)
      await watched.watch.stop().catch(() => undefined)
    }
    this.watched.clear()
    if (this.harness) {
      await this.harness.close(BACKGROUND_CONTEXT).catch(() => undefined)
    }
  }
}
