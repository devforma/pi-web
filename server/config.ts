import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import type {
  LlmApiType,
  LlmConfigInput,
  LlmConfigPublic,
  ThinkingLevel,
} from "../shared/types.js"

export interface StoredLlmConfig {
  endpoint: string
  apiKey: string
  modelName: string
  apiType: LlmApiType
  thinkingLevel: ThinkingLevel
  reasoning: boolean
  contextWindow: number
  maxTokens: number
  systemPrompt: string
}

const VALID_API_TYPES: readonly LlmApiType[] = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
]

const VALID_THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
]

function normalizeApiType(value: unknown): LlmApiType {
  if (typeof value === "string" && VALID_API_TYPES.includes(value as LlmApiType)) {
    return value as LlmApiType
  }
  return "openai-completions"
}

function normalizeThinkingLevel(value: unknown): ThinkingLevel {
  if (
    typeof value === "string" &&
    VALID_THINKING_LEVELS.includes(value as ThinkingLevel)
  ) {
    return value as ThinkingLevel
  }
  return "high"
}

export function normalizeEndpoint(endpoint: string, apiType: LlmApiType): string {
  let clean = endpoint.trim().replace(/\/+$/, "")
  if (!clean) return ""
  if (apiType === "openai-completions") {
    clean = clean.replace(/\/chat\/completions$/i, "")
  } else if (apiType === "openai-responses") {
    clean = clean.replace(/\/responses$/i, "")
  } else if (apiType === "anthropic-messages") {
    clean = clean.replace(/\/v1\/messages$/i, "").replace(/\/messages$/i, "")
  }
  return clean
}

function parsePositiveInt(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.floor(num)
}

function envDefaultConfig(): StoredLlmConfig {
  const apiType = normalizeApiType(process.env.LLM_API_TYPE)
  const rawEndpoint =
    process.env.LLM_ENDPOINT ??
    process.env.LLM_BASE_URL ??
    process.env.OPENAI_BASE_URL ??
    ""
  const apiKey =
    process.env.LLM_API_KEY ??
    process.env.OPENAI_API_KEY ??
    process.env.ANTHROPIC_API_KEY ??
    ""
  const modelName = process.env.LLM_MODEL ?? process.env.LLM_MODEL_NAME ?? ""
  const thinkingLevel = normalizeThinkingLevel(process.env.LLM_THINKING_LEVEL)
  const reasoning =
    process.env.LLM_REASONING === "false"
      ? false
      : process.env.LLM_REASONING === "true"
        ? true
        : thinkingLevel !== "off"

  return {
    endpoint: normalizeEndpoint(rawEndpoint, apiType),
    apiKey: apiKey.trim(),
    modelName: modelName.trim(),
    apiType,
    thinkingLevel,
    reasoning,
    contextWindow: parsePositiveInt(process.env.LLM_CONTEXT_WINDOW, 1_000_000),
    maxTokens: parsePositiveInt(process.env.LLM_MAX_TOKENS, 16_384),
    systemPrompt: (process.env.LLM_SYSTEM_PROMPT ?? "").trim(),
  }
}

function maskApiKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return ""
  if (trimmed.length <= 8) return "••••••••"
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}

export function toPublicConfig(config: StoredLlmConfig): LlmConfigPublic {
  return {
    endpoint: config.endpoint,
    hasApiKey: config.apiKey.trim().length > 0,
    apiKeyPreview: maskApiKey(config.apiKey),
    modelName: config.modelName,
    apiType: config.apiType,
    thinkingLevel: config.thinkingLevel,
    reasoning: config.reasoning,
    contextWindow: config.contextWindow,
    maxTokens: config.maxTokens,
    systemPrompt: config.systemPrompt,
    configured:
      config.endpoint.trim().length > 0 && config.modelName.trim().length > 0,
  }
}

export class ConfigStore {
  private readonly filePath: string
  private current: StoredLlmConfig

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "config.json")
    this.current = envDefaultConfig()
  }

  async init(): Promise<StoredLlmConfig> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    try {
      const raw = await fs.readFile(this.filePath, "utf-8")
      const parsed = JSON.parse(raw) as Partial<StoredLlmConfig>
      const defaults = envDefaultConfig()
      const apiType = normalizeApiType(parsed.apiType ?? defaults.apiType)
      this.current = {
        endpoint: normalizeEndpoint(
          typeof parsed.endpoint === "string" ? parsed.endpoint : defaults.endpoint,
          apiType
        ),
        apiKey:
          typeof parsed.apiKey === "string" ? parsed.apiKey : defaults.apiKey,
        modelName:
          typeof parsed.modelName === "string"
            ? parsed.modelName.trim()
            : defaults.modelName,
        apiType,
        thinkingLevel: normalizeThinkingLevel(
          parsed.thinkingLevel ?? defaults.thinkingLevel
        ),
        reasoning:
          typeof parsed.reasoning === "boolean"
            ? parsed.reasoning
            : defaults.reasoning,
        contextWindow: parsePositiveInt(
          parsed.contextWindow,
          defaults.contextWindow
        ),
        maxTokens: parsePositiveInt(parsed.maxTokens, defaults.maxTokens),
        systemPrompt:
          typeof parsed.systemPrompt === "string"
            ? parsed.systemPrompt
            : defaults.systemPrompt,
      }
    } catch {
      this.current = envDefaultConfig()
      if (this.current.endpoint || this.current.modelName || this.current.apiKey) {
        await this.persist()
      }
    }
    return this.current
  }

  get(): StoredLlmConfig {
    return this.current
  }

  getPublic(): LlmConfigPublic {
    return toPublicConfig(this.current)
  }

  async update(input: LlmConfigInput): Promise<StoredLlmConfig> {
    const apiType = normalizeApiType(input.apiType)
    const nextApiKey =
      input.keepExistingApiKey && (!input.apiKey || input.apiKey.trim() === "")
        ? this.current.apiKey
        : (input.apiKey ?? "").trim()

    const rawThinkingLevel = normalizeThinkingLevel(input.thinkingLevel)
    const reasoning = Boolean(input.reasoning)
    const thinkingLevel: ThinkingLevel = reasoning ? rawThinkingLevel : "off"
    this.current = {
      endpoint: normalizeEndpoint(input.endpoint ?? "", apiType),
      apiKey: nextApiKey,
      modelName: (input.modelName ?? "").trim(),
      apiType,
      thinkingLevel,
      reasoning: reasoning && thinkingLevel !== "off",
      contextWindow: parsePositiveInt(input.contextWindow, 1_000_000),
      maxTokens: parsePositiveInt(input.maxTokens, 16_384),
      systemPrompt: (input.systemPrompt ?? "").trim(),
    }

    await this.persist()
    return this.current
  }

  private async persist(): Promise<void> {
    const tmpPath = `${this.filePath}.tmp.${crypto.randomUUID()}`
    await fs.writeFile(
      tmpPath,
      JSON.stringify(this.current, null, 2),
      { mode: 0o600 }
    )
    await fs.rename(tmpPath, this.filePath)
  }
}
