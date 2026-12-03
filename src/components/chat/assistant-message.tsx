import * as React from "react"
import {
  AlertCircleIcon,
  BotIcon,
  BrainIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  FileEditIcon,
  FilePlus2Icon,
  TerminalSquareIcon,
  WrenchIcon,
} from "lucide-react"
import { cn } from "cn"
import type {
  PiContentBlock,
  PiImageBlock,
  PiModelMessage,
  PiToolCallBlock,
  PiToolSlot,
} from "../../../shared/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import { CodeBlock } from "@/components/ai-elements/code-block"
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message"
import {
  Terminal,
  TerminalActions,
  TerminalContent,
  TerminalCopyButton,
  TerminalHeader,
  TerminalStatus,
  TerminalTitle,
} from "@/components/ai-elements/terminal"

export interface ResolvedToolResult {
  text: string
  images: PiImageBlock[]
  isError: boolean
}

export const EMPTY_TOOL_SLOTS = new Map<string, PiToolSlot>()

export function extractTextAndImages(
  content: string | PiContentBlock[] | undefined
): { text: string; images: PiImageBlock[] } {
  if (!content) return { text: "", images: [] }
  if (typeof content === "string") return { text: content, images: [] }
  const texts: string[] = []
  const images: PiImageBlock[] = []
  for (const block of content) {
    if (block.type === "text" && typeof block.text === "string") {
      texts.push(block.text)
    } else if (
      block.type === "image" &&
      typeof block.data === "string" &&
      typeof block.mimeType === "string"
    ) {
      images.push(block as PiImageBlock)
    }
  }
  return { text: texts.join("\n"), images }
}

export function hasActiveToolCall(
  message: PiModelMessage,
  liveSlots: Map<string, PiToolSlot>
): boolean {
  if (liveSlots.size === 0 || !Array.isArray(message.content)) return false
  for (const block of message.content) {
    if (
      block.type === "toolCall" &&
      typeof block.id === "string" &&
      liveSlots.has(block.id)
    ) {
      return true
    }
  }
  return false
}

function getToolFilePath(
  name: string,
  args: Record<string, unknown> | undefined
): string | null {
  if (!args) return null
  if (
    (name === "read" || name === "write" || name === "edit") &&
    typeof args.path === "string" &&
    args.path.trim()
  ) {
    return args.path.trim()
  }
  return null
}

function getToolIcon(name: string) {
  switch (name) {
    case "bash":
      return <TerminalSquareIcon />
    case "read":
      return <FileCode2Icon />
    case "edit":
      return <FileEditIcon />
    case "write":
      return <FilePlus2Icon />
    default:
      return <WrenchIcon />
  }
}

function getToolDisplayTitle(
  name: string,
  args: Record<string, unknown> | undefined
): string {
  if (!args) return name
  if (name === "bash" && typeof args.command === "string") {
    const firstLine = args.command.split("\n")[0]?.trim() ?? ""
    const clipped =
      firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine
    return clipped ? `bash · ${clipped}` : "bash"
  }
  const filePath = getToolFilePath(name, args)
  if (filePath) {
    return `${name} · ${filePath}`
  }
  return name
}

function getToolTraceMeta(
  slot: PiToolSlot | undefined,
  result: ResolvedToolResult | undefined
): { status?: "running" | "error" | "pending"; label: string } {
  if (result) {
    return result.isError
      ? { status: "error", label: "失败" }
      : { status: undefined, label: "完成" }
  }
  if (!slot) return { status: "pending", label: "准备中" }
  switch (slot.status) {
    case "pending":
      return { status: "pending", label: "等待中" }
    case "running":
      return { status: "running", label: "运行中" }
    case "sleeping":
    case "waiting":
      return { status: "pending", label: "挂起" }
    case "done":
      return { status: undefined, label: "完成" }
  }
}

type BlockSegment =
  | { kind: "trace"; items: Array<{ block: PiContentBlock; index: number }> }
  | { kind: "text"; text: string; index: number }

function groupAssistantBlocks(blocks: PiContentBlock[]): BlockSegment[] {
  const segments: BlockSegment[] = []
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]
    if (block.type === "thinking" || block.type === "toolCall") {
      const prev = segments[segments.length - 1]
      if (prev && prev.kind === "trace") {
        prev.items.push({ block, index })
      } else {
        segments.push({ kind: "trace", items: [{ block, index }] })
      }
    } else if (
      block.type === "text" &&
      typeof block.text === "string" &&
      block.text.trim()
    ) {
      segments.push({ kind: "text", text: block.text, index })
    }
  }
  return segments
}

function ToolOutputBlock({
  output,
  isError,
}: {
  output: string
  isError?: boolean
}) {
  const trimmed = output.trim()
  const looksLikeJson =
    !isError &&
    ((trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]")))

  if (looksLikeJson) {
    return <CodeBlock code={output} language="json" />
  }

  return (
    <pre
      className={cn(
        "max-h-64 overflow-auto border border-border bg-muted/35 p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words",
        isError
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "text-foreground"
      )}
    >
      {output}
    </pre>
  )
}

export const AssistantMessageView = React.memo(function AssistantMessageView({
  message,
  isStreaming,
  toolResultsByCallId,
  liveToolSlotsByCallId,
  onOpenFile,
}: {
  message: PiModelMessage
  isStreaming: boolean
  toolResultsByCallId: Map<string, ResolvedToolResult>
  liveToolSlotsByCallId: Map<string, PiToolSlot>
  onOpenFile: (path: string) => void
}) {
  const blocks = React.useMemo<PiContentBlock[]>(
    () =>
      Array.isArray(message.content)
        ? message.content
        : typeof message.content === "string" && message.content
          ? [{ type: "text", text: message.content }]
          : [],
    [message.content]
  )

  const segments = React.useMemo(() => groupAssistantBlocks(blocks), [blocks])

  const markdownComponents = React.useMemo(
    () => ({
      a({
        href,
        children,
        ...props
      }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
        const isExternal = Boolean(href && /^https?:\/\//i.test(href))
        if (href && !isExternal && !href.startsWith("#")) {
          const cleaned = href.replace(/^file:\/\//i, "").replace(/^\.\//, "")
          return (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault()
                onOpenFile(cleaned)
              }}
              className="inline font-mono text-primary underline underline-offset-3 hover:opacity-80"
            >
              {children}
            </button>
          )
        }
        return (
          <a
            href={href}
            target={isExternal ? "_blank" : undefined}
            rel={isExternal ? "noreferrer" : undefined}
            className="text-primary underline underline-offset-3 hover:opacity-80"
            {...props}
          >
            {children}
          </a>
        )
      },
    }),
    [onOpenFile]
  )

  if (segments.length === 0 && !message.errorMessage) {
    if (!isStreaming) return null
    return (
      <Message from="assistant" className="max-w-full">
        <MessageContent className="w-full">
          <Trace>
            <TraceLine status="running">
              <TraceIcon>
                <BotIcon />
              </TraceIcon>
              <TraceTitle>正在思考与响应...</TraceTitle>
            </TraceLine>
          </Trace>
        </MessageContent>
      </Message>
    )
  }

  return (
    <Message from="assistant" className="max-w-full">
      <MessageContent className="w-full gap-3">
        {segments.map((segment, segIdx) => {
          if (segment.kind === "text") {
            return (
              <MessageResponse
                key={`text-${segment.index}`}
                isAnimating={isStreaming && segment.index === blocks.length - 1}
                components={markdownComponents}
              >
                {segment.text}
              </MessageResponse>
            )
          }

          return (
            <Trace key={`trace-group-${segIdx}`}>
              {segment.items.map(({ block, index }) => {
                if (
                  block.type === "thinking" &&
                  typeof block.thinking === "string"
                ) {
                  const isThinkingStreaming =
                    isStreaming && index === blocks.length - 1
                  return (
                    <TraceCollapsible
                      key={`thinking-${index}`}
                      defaultOpen={false}
                    >
                      <TraceCollapsibleTrigger type="button">
                        <TraceLine
                          status={isThinkingStreaming ? "running" : undefined}
                        >
                          <TraceIcon>
                            <BrainIcon />
                          </TraceIcon>
                          <TraceTitle>
                            {isThinkingStreaming ? "正在思考..." : "思考过程"}
                          </TraceTitle>
                          <TraceDescription>
                            {block.thinking.length} 字
                          </TraceDescription>
                        </TraceLine>
                      </TraceCollapsibleTrigger>
                      <TraceCollapsibleContent>
                        <MessageResponse className="text-xs leading-relaxed text-muted-foreground">
                          {block.thinking}
                        </MessageResponse>
                      </TraceCollapsibleContent>
                    </TraceCollapsible>
                  )
                }

                if (block.type === "toolCall") {
                  const call = block as PiToolCallBlock
                  const result = toolResultsByCallId.get(call.id)
                  const liveSlot = liveToolSlotsByCallId.get(call.id)
                  const { status, label } = getToolTraceMeta(liveSlot, result)
                  const isToolRunning =
                    !result &&
                    (liveSlot?.status === "running" ||
                      liveSlot?.status === "pending")
                  const outputText = result
                    ? result.text
                    : (liveSlot?.output ?? "")
                  const filePath = getToolFilePath(call.name, call.arguments)
                  const title = getToolDisplayTitle(call.name, call.arguments)

                  return (
                    <TraceCollapsible
                      key={`tool-${call.id || index}`}
                      defaultOpen={false}
                    >
                      <TraceCollapsibleTrigger type="button">
                        <TraceLine status={status}>
                          <TraceIcon>{getToolIcon(call.name)}</TraceIcon>
                          <TraceTitle>{title}</TraceTitle>
                          <TraceDescription>{label}</TraceDescription>
                        </TraceLine>
                      </TraceCollapsibleTrigger>
                      <TraceCollapsibleContent>
                        <div className="space-y-2.5 text-xs">
                          {filePath && (
                            <div className="flex items-center justify-between gap-2 border border-border/70 bg-muted/30 px-2.5 py-1.5">
                              <span className="truncate font-mono text-muted-foreground">
                                {filePath}
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onOpenFile(filePath)
                                }}
                              >
                                <ExternalLinkIcon className="size-3" />
                                预览文件
                              </Button>
                            </div>
                          )}

                          {call.arguments &&
                            Object.keys(call.arguments).length > 0 && (
                              <div className="space-y-1">
                                <div className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
                                  Parameters
                                </div>
                                <CodeBlock
                                  code={JSON.stringify(call.arguments, null, 2)}
                                  language="json"
                                />
                              </div>
                            )}

                          {call.name === "bash" &&
                          (outputText || isToolRunning) ? (
                            <div className="space-y-1">
                              <div className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
                                {result?.isError ? "Error" : "Output"}
                              </div>
                              <Terminal
                                output={
                                  outputText ||
                                  (isToolRunning ? "" : "(no output)")
                                }
                                isStreaming={isToolRunning}
                              >
                                <TerminalHeader className="px-2.5 py-1">
                                  <TerminalTitle className="text-xs">
                                    bash
                                  </TerminalTitle>
                                  <div className="flex items-center gap-1">
                                    <TerminalStatus className="text-[11px]">
                                      Running
                                    </TerminalStatus>
                                    <TerminalActions>
                                      <TerminalCopyButton />
                                    </TerminalActions>
                                  </div>
                                </TerminalHeader>
                                <TerminalContent className="max-h-60 p-2.5 text-xs" />
                              </Terminal>
                            </div>
                          ) : (
                            <>
                              {(outputText || result?.isError) && (
                                <div className="space-y-1">
                                  <div className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
                                    {result?.isError ? "Error" : "Result"}
                                  </div>
                                  <ToolOutputBlock
                                    output={
                                      outputText || "Tool execution failed"
                                    }
                                    isError={result?.isError}
                                  />
                                </div>
                              )}
                              {result?.images && result.images.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {result.images.map((img, i) => (
                                    <img
                                      key={i}
                                      src={`data:${img.mimeType};base64,${img.data}`}
                                      alt="Tool image output"
                                      className="max-h-48 border border-border object-contain"
                                    />
                                  ))}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </TraceCollapsibleContent>
                    </TraceCollapsible>
                  )
                }

                return null
              })}
            </Trace>
          )
        })}

        {message.stopReason === "error" && message.errorMessage && (
          <Alert variant="destructive" className="py-2">
            <AlertCircleIcon className="size-3.5" />
            <AlertTitle className="text-xs">模型响应错误</AlertTitle>
            <AlertDescription className="text-xs">
              {message.errorMessage}
            </AlertDescription>
          </Alert>
        )}
      </MessageContent>
    </Message>
  )
})
