import * as React from "react"
import type { ChatStatus } from "ai"
import {
  AlertCircleIcon,
  ArrowUpIcon,
  BotIcon,
  HistoryIcon,
  Minimize2Icon,
  PlayIcon,
  RotateCcwIcon,
  Settings2Icon,
  SparklesIcon,
  SquareIcon,
  ZapIcon,
} from "lucide-react"
import { cn } from "cn"
import type { LlmConfigPublic, SessionSummary } from "../../../shared/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Trace,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation"
import { Message, MessageContent } from "@/components/ai-elements/message"
import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input"
import {
  AssistantMessageView,
  EMPTY_TOOL_SLOTS,
  extractTextAndImages,
  hasActiveToolCall,
} from "@/components/chat/assistant-message"
import { useAgentSession } from "@/components/chat/use-agent-session"

interface ChatPanelProps {
  sessionId: number | null
  sessionTitle?: string
  config: LlmConfigPublic | null
  workspaceName: string
  onOpenConfig: () => void
  onOpenFile: (path: string) => void
  onSessionsChange?: (sessions: SessionSummary[]) => void
  onWorkspaceMutated?: () => void
  className?: string
}

const QUICK_PROMPTS = [
  "列出当前工作目录的文件结构并做简要说明",
  "分析工作目录中的数据文件，总结关键信息",
  "检查当前目录的 README 或主要文档",
]

function formatTokens(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}k`
  }
  return String(count)
}

export function ChatPanel({
  sessionId,
  sessionTitle,
  config,
  workspaceName,
  onOpenConfig,
  onOpenFile,
  onSessionsChange,
  onWorkspaceMutated,
  className,
}: ChatPanelProps) {
  const [whenBusy, setWhenBusy] = React.useState<"followUp" | "steer">(
    "followUp"
  )

  const {
    live,
    usage,
    isRunning,
    isCompacting,
    allEntries,
    toolResultsByCallId,
    liveToolSlotsByCallId,
    connected,
    hasMoreEarlier,
    loadingEarlier,
    submitting,
    actionError,
    setActionError,
    loadEarlier,
    submitMessage,
    abort,
    continueRun,
    reset,
    compact,
  } = useAgentSession({
    sessionId,
    onSessionsChange,
    onWorkspaceMutated,
  })

  const chatStatus: ChatStatus = submitting
    ? "submitted"
    : isRunning
      ? "streaming"
      : live?.runFailure
        ? "error"
        : "ready"

  const handleSubmit = async (message: { text: string }) => {
    if (sessionId === null) return
    const text = message.text.trim()
    if (!text) return
    setActionError(null)
    if (!config?.configured) {
      onOpenConfig()
      setActionError("请先配置大模型 Endpoint 与 Model Name")
      return
    }
    await submitMessage(text, whenBusy)
  }

  return (
    <div
      className={cn(
        "relative flex h-full min-h-0 flex-col bg-background",
        className
      )}
    >
      {/* Chat panel header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2">
          <BotIcon className="size-3.5 shrink-0 text-primary" />
          <span className="truncate text-xs font-medium">
            {sessionTitle || "Chat"}
          </span>
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              connected ? "bg-emerald-500" : "bg-amber-500 animate-pulse"
            )}
            title={connected ? "已连接实时流" : "正在重连..."}
          />
          {isRunning && (
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
              运行中
            </Badge>
          )}
          {isCompacting && (
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              压缩上下文中...
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1">
          {usage.total > 0 && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <div className="mr-1.5 flex items-center gap-1.5 border border-border/70 bg-muted/40 px-2 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums" />
                }
              >
                <span>In {formatTokens(usage.input)}</span>
                <span className="text-border">/</span>
                <span>Out {formatTokens(usage.output)}</span>
              </TooltipTrigger>
              <TooltipContent>
                输入 {usage.input.toLocaleString()} tokens / 输出{" "}
                {usage.output.toLocaleString()} tokens
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void compact()}
                  disabled={
                    sessionId === null || isCompacting || allEntries.length === 0
                  }
                />
              }
            >
              <Minimize2Icon className="size-3" />
            </TooltipTrigger>
            <TooltipContent>压缩上下文 (Compact)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void reset()}
                  disabled={sessionId === null || allEntries.length === 0}
                />
              }
            >
              <RotateCcwIcon className="size-3" />
            </TooltipTrigger>
            <TooltipContent>重置当前会话上下文 (Reset)</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Unconfigured model notice */}
      {config && !config.configured && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
          <span className="truncate">
            尚未配置大模型服务（Endpoint / Model Name）
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={onOpenConfig}
          >
            <Settings2Icon className="size-3" />
            立即配置
          </Button>
        </div>
      )}

      {/* Main chat scroll area + floating composer overlay */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <Conversation className="min-h-0 flex-1">
          <ConversationContent className="mx-auto w-full max-w-3xl gap-6 px-4 pt-5 pb-36 md:px-6">
            {hasMoreEarlier && (
              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void loadEarlier()}
                  disabled={loadingEarlier}
                >
                  <HistoryIcon className="size-3" />
                  {loadingEarlier ? "加载中..." : "加载更早的对话"}
                </Button>
              </div>
            )}

            {allEntries.length === 0 && !live?.generation?.message && !isRunning ? (
              <ConversationEmptyState
                icon={<SparklesIcon className="size-6" />}
                title={`已连接工作区：${workspaceName}`}
                description="内置 read / write / edit / bash 工具，可直接探索和分析挂载到工作目录中的数据。"
                className="py-12"
              >
                <div className="mt-4 flex w-full max-w-md flex-col gap-2">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSubmit({ text: prompt })}
                      className="rounded-none border border-border bg-card px-3.5 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted/50 hover:text-foreground"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </ConversationEmptyState>
            ) : (
              <>
                {allEntries.map((entry) => {
                  if (
                    entry.kind === "pi.system" ||
                    entry.kind === "pi.tool-result"
                  ) {
                    return null
                  }

                  if (entry.kind === "pi.reset") {
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center gap-2 py-1 text-[11px] text-muted-foreground"
                      >
                        <div className="h-px flex-1 bg-border" />
                        <span>已重置上下文</span>
                        <div className="h-px flex-1 bg-border" />
                      </div>
                    )
                  }

                  if (entry.kind === "pi.compaction") {
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center gap-2 py-1 text-[11px] text-muted-foreground"
                      >
                        <div className="h-px flex-1 bg-border" />
                        <span>上下文已自动/手动压缩</span>
                        <div className="h-px flex-1 bg-border" />
                      </div>
                    )
                  }

                  const msg = entry.model?.[0]
                  if (!msg) return null

                  if (entry.kind === "pi.user" || msg.role === "user") {
                    const { text, images } = extractTextAndImages(msg.content)
                    return (
                      <Message key={entry.id} from="user">
                        <MessageContent>
                          {text && (
                            <p className="whitespace-pre-wrap break-words leading-relaxed">
                              {text}
                            </p>
                          )}
                          {images.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-2">
                              {images.map((img, i) => (
                                <img
                                  key={i}
                                  src={`data:${img.mimeType};base64,${img.data}`}
                                  alt="User attachment"
                                  className="max-h-40 rounded-none border border-border object-contain"
                                />
                              ))}
                            </div>
                          )}
                        </MessageContent>
                      </Message>
                    )
                  }

                  if (
                    entry.kind === "pi.assistant" ||
                    msg.role === "assistant"
                  ) {
                    const entryLiveSlots = hasActiveToolCall(
                      msg,
                      liveToolSlotsByCallId
                    )
                      ? liveToolSlotsByCallId
                      : EMPTY_TOOL_SLOTS
                    return (
                      <AssistantMessageView
                        key={entry.id}
                        message={msg}
                        isStreaming={false}
                        toolResultsByCallId={toolResultsByCallId}
                        liveToolSlotsByCallId={entryLiveSlots}
                        onOpenFile={onOpenFile}
                      />
                    )
                  }

                  return null
                })}

                {live?.generation?.message && (
                  <AssistantMessageView
                    message={live.generation.message}
                    isStreaming={isRunning}
                    toolResultsByCallId={toolResultsByCallId}
                    liveToolSlotsByCallId={liveToolSlotsByCallId}
                    onOpenFile={onOpenFile}
                  />
                )}

                {live?.generation?.retry && (
                  <Alert className="py-2">
                    <AlertCircleIcon className="size-3.5" />
                    <AlertTitle className="text-xs">正在重试模型请求</AlertTitle>
                    <AlertDescription className="text-xs">
                      {live.generation.retry.error}
                    </AlertDescription>
                  </Alert>
                )}

                {isRunning &&
                  !live?.generation?.message &&
                  (!live?.tools || live.tools.length === 0) && (
                    <Trace>
                      <TraceLine status="running">
                        <TraceIcon>
                          <BotIcon />
                        </TraceIcon>
                        <TraceTitle>Agent 正在处理...</TraceTitle>
                      </TraceLine>
                    </Trace>
                  )}

                {!isRunning && live?.runFailure && (
                  <Alert variant="destructive" className="py-2.5">
                    <AlertCircleIcon className="size-3.5" />
                    <AlertTitle className="text-xs">
                      执行中断 ({live.runFailure.reason})
                    </AlertTitle>
                    <AlertDescription className="mt-1 space-y-2 text-xs">
                      {live.runFailure.detail && (
                        <p className="break-words">{live.runFailure.detail}</p>
                      )}
                      <div className="flex items-center gap-2">
                        {live.runFailure.reason === "no_model" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={onOpenConfig}
                          >
                            <Settings2Icon className="size-3" />
                            配置模型
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => void continueRun()}
                          >
                            <PlayIcon className="size-3" />
                            继续执行
                          </Button>
                        )}
                      </div>
                    </AlertDescription>
                  </Alert>
                )}
              </>
            )}
          </ConversationContent>
          <ConversationScrollButton className="bottom-36" />
        </Conversation>

        {/* Floating composer without harsh full-width divider line */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-background via-background/95 to-transparent px-4 pt-8 pb-4 md:px-6">
          <div className="pointer-events-auto mx-auto w-full max-w-3xl space-y-2">
            {actionError && (
              <div className="flex items-center justify-between gap-2 border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive backdrop-blur-xs">
                <span className="truncate">{actionError}</span>
                <button
                  type="button"
                  className="shrink-0 underline"
                  onClick={() => setActionError(null)}
                >
                  关闭
                </button>
              </div>
            )}

            <PromptInput
              onSubmit={handleSubmit}
              className="[&>[data-slot=input-group]]:border-border/80 [&>[data-slot=input-group]]:bg-muted/70 [&>[data-slot=input-group]]:shadow-sm [&>[data-slot=input-group]]:backdrop-blur-xs [&>[data-slot=input-group]]:transition-colors [&>[data-slot=input-group]]:focus-within:border-foreground/30 [&>[data-slot=input-group]]:focus-within:bg-background dark:[&>[data-slot=input-group]]:bg-muted/45 dark:[&>[data-slot=input-group]]:focus-within:bg-card"
            >
              <PromptInputBody>
                <PromptInputTextarea
                  placeholder="输入指令，让 Agent 查看、分析或处理工作目录中的文件..."
                  className="min-h-14 px-3.5 pt-3 pb-1 text-sm"
                />
              </PromptInputBody>
              <PromptInputFooter className="px-2.5 pt-1 pb-2.5">
                <PromptInputTools>
                  <PromptInputButton
                    onClick={onOpenConfig}
                    tooltip="点击修改大模型配置"
                    className="h-7 max-w-48 truncate border border-border/70 bg-background/80 px-2 font-mono text-xs hover:bg-background"
                  >
                    <Settings2Icon className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {config?.configured ? config.modelName : "配置模型"}
                    </span>
                  </PromptInputButton>
                  {isRunning && (
                    <PromptInputButton
                      onClick={() =>
                        setWhenBusy((prev) =>
                          prev === "followUp" ? "steer" : "followUp"
                        )
                      }
                      tooltip={
                        whenBusy === "steer"
                          ? "Steer：当前工具执行完毕后立即插队引导"
                          : "Follow-up：本轮回答结束后自动继续"
                      }
                      className="h-7 border border-border/70 bg-background/80 px-2 text-xs hover:bg-background"
                    >
                      <ZapIcon className="size-3.5" />
                      <span>
                        {whenBusy === "steer" ? "插队引导" : "排队追问"}
                      </span>
                    </PromptInputButton>
                  )}
                </PromptInputTools>
                <PromptInputSubmit
                  status={chatStatus}
                  onStop={() => void abort()}
                  size="icon-sm"
                  className="size-7"
                >
                  {chatStatus === "submitted" ? (
                    <Spinner className="size-3.5" />
                  ) : chatStatus === "streaming" ? (
                    <SquareIcon className="size-3 fill-current" />
                  ) : (
                    <ArrowUpIcon className="size-4" />
                  )}
                </PromptInputSubmit>
              </PromptInputFooter>
            </PromptInput>
          </div>
        </div>
      </div>
    </div>
  )
}
