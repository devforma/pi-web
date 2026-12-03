import * as React from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import type { BundledLanguage } from "shiki"
import {
  CodeIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  FileWarningIcon,
  Loader2Icon,
  Maximize2Icon,
  RefreshCwIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import { cn } from "cn"
import type { FileContentResponse } from "../../../shared/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockCopyButton,
  CodeBlockFilename,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ai-elements/code-block"
import { api } from "@/lib/api"

interface FilePreviewProps {
  openFiles: string[]
  activePath: string | null
  refreshToken: number
  onSelectTab: (path: string) => void
  onCloseTab: (path: string) => void
  className?: string
}

const SHIKI_LANGUAGE_MAP: Record<string, BundledLanguage> = {
  typescript: "typescript",
  javascript: "javascript",
  json: "json",
  python: "python",
  bash: "bash",
  yaml: "yaml",
  ini: "ini",
  xml: "xml",
  html: "html",
  css: "css",
  scss: "scss",
  less: "less",
  sql: "sql",
  go: "go",
  rust: "rust",
  java: "java",
  kotlin: "kotlin",
  c: "c",
  cpp: "cpp",
  csharp: "csharp",
  ruby: "ruby",
  php: "php",
  r: "r",
  swift: "swift",
  dockerfile: "dockerfile",
  makefile: "makefile",
  markdown: "markdown",
  graphql: "graphql",
  lua: "lua",
  diff: "diff",
}

function toShikiLang(lang: string): BundledLanguage | null {
  const normalized = lang.toLowerCase()
  return SHIKI_LANGUAGE_MAP[normalized] ?? null
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const REMARK_PLUGINS = [remarkGfm]

function resolveRelativePath(
  baseFilePath: string,
  targetSrc: string,
  cacheBust?: string
): string {
  if (
    /^https?:\/\//i.test(targetSrc) ||
    targetSrc.startsWith("data:") ||
    targetSrc.startsWith("blob:")
  ) {
    return targetSrc
  }
  const cleanTarget = targetSrc.split(/[?#]/)[0] ?? targetSrc
  const baseParts = baseFilePath.split("/")
  baseParts.pop() // remove filename
  const targetParts = cleanTarget.replace(/^\/+/, "").split("/")
  const stack = cleanTarget.startsWith("/") ? [] : [...baseParts]
  for (const part of targetParts) {
    if (!part || part === ".") continue
    if (part === "..") {
      stack.pop()
    } else {
      stack.push(part)
    }
  }
  return api.rawFileUrl(stack.join("/"), false, cacheBust)
}

export function FilePreview({
  openFiles,
  activePath,
  refreshToken,
  onSelectTab,
  onCloseTab,
  className,
}: FilePreviewProps) {
  const [fetchState, setFetchState] = React.useState<{
    path: string | null
    requestKey: string
    data: FileContentResponse | null
    error: string | null
  }>({ path: null, requestKey: "", data: null, error: null })
  const [markdownMode, setMarkdownMode] = React.useState<"preview" | "source">(
    "preview"
  )
  const [zoomState, setZoomState] = React.useState<{
    path: string | null
    zoom: number | "fit"
  }>({ path: null, zoom: "fit" })
  const [reloadNonce, setReloadNonce] = React.useState(0)

  const cacheBust = `${refreshToken}-${reloadNonce}`
  const requestKey = `${activePath ?? ""}:${cacheBust}`

  React.useEffect(() => {
    if (!activePath) return
    const controller = new AbortController()
    api
      .readFileContent(activePath, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setFetchState({ path: activePath, requestKey, data, error: null })
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setFetchState({
          path: activePath,
          requestKey,
          data: null,
          error: err instanceof Error ? err.message : String(err),
        })
      })
    return () => {
      controller.abort()
    }
  }, [activePath, requestKey])

  const imageZoom = zoomState.path === activePath ? zoomState.zoom : "fit"
  const setImageZoom = (
    updater: number | "fit" | ((prev: number | "fit") => number | "fit")
  ) => {
    setZoomState((prev) => {
      const current = prev.path === activePath ? prev.zoom : "fit"
      const next =
        typeof updater === "function" ? updater(current) : updater
      return { path: activePath, zoom: next }
    })
  }

  const fileData = fetchState.path === activePath ? fetchState.data : null
  const error = fetchState.path === activePath ? fetchState.error : null
  const loading = Boolean(activePath) && fetchState.requestKey !== requestKey
  const filePathForMarkdown = fileData?.path ?? ""

  const markdownComponents = React.useMemo<
    React.ComponentProps<typeof ReactMarkdown>["components"]
  >(
    () => ({
      pre({ children }) {
        return <>{children}</>
      },
      code({ className: codeClass, children, ...props }) {
        const raw = String(children ?? "").replace(/\n$/, "")
        const match = /language-([\w-]+)/.exec(codeClass ?? "")
        const lang = match?.[1] ?? ""
        const isBlock = Boolean(codeClass) || raw.includes("\n")
        if (isBlock) {
          const mapped = toShikiLang(lang)
          if (mapped) {
            return (
              <CodeBlock
                code={raw}
                language={mapped}
                className="my-3 rounded-none"
              >
                <CodeBlockHeader className="py-1.5">
                  <CodeBlockTitle>
                    <CodeBlockFilename>{lang}</CodeBlockFilename>
                  </CodeBlockTitle>
                  <CodeBlockActions>
                    <CodeBlockCopyButton />
                  </CodeBlockActions>
                </CodeBlockHeader>
              </CodeBlock>
            )
          }
          return (
            <pre className="my-3 overflow-x-auto border border-border bg-muted/40 p-3 font-mono text-xs">
              <code>{raw}</code>
            </pre>
          )
        }
        return (
          <code
            className="border border-border/70 bg-muted px-1 py-0.5 font-mono text-xs"
            {...props}
          >
            {children}
          </code>
        )
      },
      h1({ children }) {
        return (
          <h1 className="mt-5 mb-3 border-b border-border pb-1.5 text-xl font-semibold first:mt-0">
            {children}
          </h1>
        )
      },
      h2({ children }) {
        return (
          <h2 className="mt-4 mb-2 border-b border-border/60 pb-1 text-base font-semibold first:mt-0">
            {children}
          </h2>
        )
      },
      h3({ children }) {
        return (
          <h3 className="mt-3.5 mb-1.5 text-sm font-semibold">{children}</h3>
        )
      },
      p({ children }) {
        return <p className="my-2.5 leading-relaxed">{children}</p>
      },
      ul({ children }) {
        return <ul className="my-2.5 list-disc space-y-1 pl-5">{children}</ul>
      },
      ol({ children }) {
        return (
          <ol className="my-2.5 list-decimal space-y-1 pl-5">{children}</ol>
        )
      },
      blockquote({ children }) {
        return (
          <blockquote className="my-3 border-l-2 border-primary/50 bg-muted/30 py-1.5 pl-3.5 text-muted-foreground">
            {children}
          </blockquote>
        )
      },
      table({ children }) {
        return (
          <div className="my-3 overflow-x-auto border border-border">
            <table className="w-full border-collapse text-left text-xs">
              {children}
            </table>
          </div>
        )
      },
      thead({ children }) {
        return <thead className="bg-muted/60">{children}</thead>
      },
      th({ children }) {
        return (
          <th className="border-b border-border px-3 py-1.5 font-medium">
            {children}
          </th>
        )
      },
      td({ children }) {
        return (
          <td className="border-b border-border/60 px-3 py-1.5">{children}</td>
        )
      },
      a({ href, children }) {
        return (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline underline-offset-3 hover:opacity-80"
          >
            {children}
          </a>
        )
      },
      img({ src, alt }) {
        const resolved = src
          ? resolveRelativePath(filePathForMarkdown, src, cacheBust)
          : undefined
        return (
          <img
            src={resolved}
            alt={alt ?? ""}
            loading="lazy"
            className="my-3 max-h-[60vh] max-w-full border border-border object-contain"
          />
        )
      },
    }),
    [filePathForMarkdown, cacheBust]
  )

  if (!activePath) {
    return (
      <div
        className={cn(
          "flex h-full flex-col items-center justify-center gap-2 bg-background p-6 text-center",
          className
        )}
      >
        <div className="flex size-10 items-center justify-center border border-border bg-muted/40 text-muted-foreground">
          <FileIcon className="size-5" />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">文件内容预览</p>
          <p className="max-w-xs text-xs text-muted-foreground">
            从左侧文件树选择文件，或点击右侧 Agent 工具调用中的文件链接，支持代码/文本、Markdown 渲染与图像预览。
          </p>
        </div>
      </div>
    )
  }

  const shikiLang = fileData ? toShikiLang(fileData.language) : null

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-background", className)}>
      {/* Open file tabs bar */}
      <div className="flex h-9 shrink-0 items-center overflow-x-auto border-b border-border bg-muted/30">
        {openFiles.map((filePath) => {
          const isActive = filePath === activePath
          const name = filePath.split("/").pop() || filePath
          return (
            <div
              key={filePath}
              onClick={() => onSelectTab(filePath)}
              className={cn(
                "group flex h-full max-w-48 shrink-0 cursor-pointer items-center gap-1.5 border-r border-border px-2.5 text-xs transition-colors",
                isActive
                  ? "bg-background font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              )}
              title={filePath}
            >
              <span className="truncate font-mono text-[11px]">{name}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onCloseTab(filePath)
                }}
                className="ml-0.5 rounded-none p-0.5 opacity-60 hover:bg-muted hover:opacity-100"
                title="关闭标签页"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          )
        })}
      </div>

      {/* File toolbar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          {fileData && (
            <Badge variant="outline" className="h-4 px-1.5 font-mono text-[10px]">
              {formatBytes(fileData.size)}
            </Badge>
          )}
          {fileData?.truncated && (
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
              {fileData.previewKind === "markdown"
                ? "仅显示前 2MB"
                : "仅显示前 1MB"}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {fileData?.previewKind === "markdown" && (
            <Tabs
              value={markdownMode}
              onValueChange={(val) =>
                setMarkdownMode(val === "source" ? "source" : "preview")
              }
            >
              <TabsList className="h-6 p-0.5">
                <TabsTrigger value="preview" className="h-5 gap-1 px-2 text-[11px]">
                  <EyeIcon className="size-3" />
                  预览
                </TabsTrigger>
                <TabsTrigger value="source" className="h-5 gap-1 px-2 text-[11px]">
                  <CodeIcon className="size-3" />
                  源码
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          {fileData?.previewKind === "image" && (
            <div className="flex items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() =>
                  setImageZoom((z) =>
                    z === "fit" ? 75 : Math.max(25, z - 25)
                  )
                }
                title="缩小"
              >
                <ZoomOutIcon className="size-3" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setImageZoom("fit")}
                className="px-1.5 font-mono text-[10px]"
                title="适应窗口"
              >
                {imageZoom === "fit" ? "Fit" : `${imageZoom}%`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() =>
                  setImageZoom((z) =>
                    z === "fit" ? 125 : Math.min(400, z + 25)
                  )
                }
                title="放大"
              >
                <ZoomInIcon className="size-3" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => setImageZoom(100)}
                title="原始尺寸 100%"
              >
                <Maximize2Icon className="size-3" />
              </Button>
            </div>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="重新加载文件"
          >
            <RefreshCwIcon className={cn("size-3", loading && "animate-spin")} />
          </Button>
          <a
            href={api.rawFileUrl(activePath, true)}
            download
            className="inline-flex size-6 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
            title="下载文件"
          >
            <DownloadIcon className="size-3" />
          </a>
        </div>
      </div>

      {/* Preview body */}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading && !fileData ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            正在读取文件...
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-destructive">
            <FileWarningIcon className="size-5" />
            <p>{error}</p>
          </div>
        ) : !fileData ? null : fileData.previewKind === "image" ? (
          <div
            className="flex min-h-full items-center justify-center p-6"
            style={{
              backgroundImage:
                "linear-gradient(45deg, color-mix(in oklch, var(--muted) 70%, transparent) 25%, transparent 25%), linear-gradient(-45deg, color-mix(in oklch, var(--muted) 70%, transparent) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, color-mix(in oklch, var(--muted) 70%, transparent) 75%), linear-gradient(-45deg, transparent 75%, color-mix(in oklch, var(--muted) 70%, transparent) 75%)",
              backgroundSize: "16px 16px",
              backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
            }}
          >
            <img
              src={api.rawFileUrl(fileData.path, false, cacheBust)}
              alt={fileData.name}
              style={
                imageZoom === "fit"
                  ? undefined
                  : { width: `${imageZoom}%`, maxWidth: "none" }
              }
              className={cn(
                "border border-border bg-background/50 shadow-sm",
                imageZoom === "fit" && "max-h-[75vh] max-w-full object-contain"
              )}
            />
          </div>
        ) : fileData.previewKind === "binary" ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <FileWarningIcon className="size-8 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-xs font-medium">二进制文件暂不支持文本预览</p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {fileData.mimeType} · {formatBytes(fileData.size)}
              </p>
            </div>
            <a
              href={api.rawFileUrl(fileData.path, true)}
              download
              className="inline-flex h-7 items-center gap-1.5 border border-border bg-background px-3 text-xs hover:bg-muted"
            >
              <DownloadIcon className="size-3.5" />
              下载文件
            </a>
          </div>
        ) : fileData.previewKind === "markdown" && markdownMode === "preview" ? (
          <div className="mx-auto max-w-3xl p-6 text-sm leading-relaxed">
            <ReactMarkdown
              remarkPlugins={REMARK_PLUGINS}
              components={markdownComponents}
            >
              {fileData.content ?? ""}
            </ReactMarkdown>
          </div>
        ) : shikiLang && (fileData.content?.length ?? 0) < 300_000 ? (
          <CodeBlock
            code={fileData.content ?? ""}
            language={shikiLang}
            showLineNumbers
            className="min-h-full rounded-none border-0 [&_code]:text-xs [&_pre]:text-xs [&_pre]:leading-relaxed"
          />
        ) : (
          <div className="min-h-full bg-background">
            <pre className="p-4 font-mono text-xs leading-relaxed whitespace-pre text-foreground">
              {fileData.content ?? ""}
            </pre>
          </div>
        )}
      </div>
    </div>
  )
}
