import * as React from "react"
import { Terminal as XTerm, type ITheme } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import { WebLinksAddon } from "@xterm/addon-web-links"
import "@xterm/xterm/css/xterm.css"
import {
  PlusIcon,
  RotateCwIcon,
  TerminalSquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { wsUrl } from "@/lib/api"

type TerminalStatus = "connecting" | "connected" | "closed"

interface TerminalTabItem {
  id: number
  title: string
  status: TerminalStatus
  restartCount: number
}

interface TerminalInstanceHandle {
  clear: () => void
  focus: () => void
}

interface TerminalPanelProps {
  visible?: boolean
  className?: string
}

const LIGHT_XTERM_THEME: ITheme = {
  background: "#fafafa",
  foreground: "#18181b",
  cursor: "#18181b",
  cursorAccent: "#fafafa",
  selectionBackground: "#d4d4d8",
  selectionForeground: "#18181b",
  black: "#27272a",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#ca8a04",
  blue: "#2563eb",
  magenta: "#9333ea",
  cyan: "#0891b2",
  white: "#e4e4e7",
  brightBlack: "#71717a",
  brightRed: "#ef4444",
  brightGreen: "#22c55e",
  brightYellow: "#eab308",
  brightBlue: "#3b82f6",
  brightMagenta: "#a855f7",
  brightCyan: "#06b6d4",
  brightWhite: "#fafafa",
}

const DARK_XTERM_THEME: ITheme = {
  background: "#1c1c1e",
  foreground: "#e4e4e7",
  cursor: "#f4f4f5",
  cursorAccent: "#1c1c1e",
  selectionBackground: "#3f3f46",
  black: "#27272a",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e4e4e7",
  brightBlack: "#71717a",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#fafafa",
}

function getIsDarkMode(theme: "dark" | "light" | "system"): boolean {
  if (theme === "dark") return true
  if (theme === "light") return false
  if (typeof window !== "undefined") {
    return (
      document.documentElement.classList.contains("dark") ||
      window.matchMedia("(prefers-color-scheme: dark)").matches
    )
  }
  return false
}

const TerminalInstance = React.memo(
  React.forwardRef<
    TerminalInstanceHandle,
    {
      id: number
      active: boolean
      restartCount: number
      onStatusChange: (id: number, status: TerminalStatus) => void
    }
  >(function TerminalInstance({ id, active, restartCount, onStatusChange }, ref) {
    const { theme } = useTheme()
    const containerRef = React.useRef<HTMLDivElement | null>(null)
    const termRef = React.useRef<XTerm | null>(null)
    const fitRef = React.useRef<FitAddon | null>(null)
    const wsRef = React.useRef<WebSocket | null>(null)
    const onStatusChangeRef = React.useRef(onStatusChange)
    React.useEffect(() => {
      onStatusChangeRef.current = onStatusChange
    }, [onStatusChange])

    const sendResize = React.useCallback(
      (ws: WebSocket | null, term: XTerm | null) => {
        if (!ws || !term || ws.readyState !== WebSocket.OPEN) return
        ws.send(
          JSON.stringify({
            type: "resize",
            cols: term.cols,
            rows: term.rows,
          })
        )
      },
      []
    )

    const fitSafe = React.useCallback(() => {
      const fitAddon = fitRef.current
      const term = termRef.current
      if (!fitAddon || !term) return
      try {
        fitAddon.fit()
        sendResize(wsRef.current, term)
      } catch {
        // ignore while hidden
      }
    }, [sendResize])

    React.useImperativeHandle(
      ref,
      () => ({
        clear: () => termRef.current?.clear(),
        focus: () => termRef.current?.focus(),
      }),
      []
    )

    React.useEffect(() => {
      const applyTheme = () => {
        const term = termRef.current
        if (!term) return
        const isDark = getIsDarkMode(theme)
        term.options.theme = isDark ? DARK_XTERM_THEME : LIGHT_XTERM_THEME
      }

      applyTheme()
      const observer = new MutationObserver(applyTheme)
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class"],
      })
      return () => observer.disconnect()
    }, [theme])

    React.useEffect(() => {
      if (!active) return
      const frame = requestAnimationFrame(() => {
        fitSafe()
        termRef.current?.focus()
      })
      return () => cancelAnimationFrame(frame)
    }, [active, fitSafe])

    React.useEffect(() => {
      const container = containerRef.current
      if (!container) return

      const isDark = getIsDarkMode(theme)
      const term = new XTerm({
        cursorBlink: true,
        fontSize: 12,
        lineHeight: 1.4,
        fontFamily:
          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
        theme: isDark ? DARK_XTERM_THEME : LIGHT_XTERM_THEME,
        scrollback: 5000,
      })

      const fitAddon = new FitAddon()
      term.loadAddon(fitAddon)
      term.loadAddon(new WebLinksAddon())
      term.open(container)

      termRef.current = term
      fitRef.current = fitAddon

      requestAnimationFrame(() => fitSafe())

      onStatusChangeRef.current(id, "connecting")
      const ws = new WebSocket(wsUrl("ws/terminal"))
      wsRef.current = ws

      ws.onopen = () => {
        onStatusChangeRef.current(id, "connected")
        fitSafe()
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string
            data?: string
            code?: number
          }
          if (msg.type === "ready") {
            fitSafe()
          } else if (msg.type === "output" && typeof msg.data === "string") {
            term.write(msg.data)
          } else if (msg.type === "exit") {
            term.writeln(
              `\r\n\x1b[90m[shell exited with code ${msg.code ?? 0}]\x1b[0m`
            )
            onStatusChangeRef.current(id, "closed")
          }
        } catch {
          term.write(String(event.data))
        }
      }

      ws.onerror = () => {
        onStatusChangeRef.current(id, "closed")
      }

      ws.onclose = () => {
        onStatusChangeRef.current(id, "closed")
      }

      const dataDisposable = term.onData((data) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "input", data }))
        }
      })

      let resizeTimer: number | null = null
      const observer = new ResizeObserver(() => {
        if (resizeTimer !== null) window.clearTimeout(resizeTimer)
        resizeTimer = window.setTimeout(() => {
          resizeTimer = null
          fitSafe()
        }, 60)
      })
      observer.observe(container)

      return () => {
        if (resizeTimer !== null) window.clearTimeout(resizeTimer)
        observer.disconnect()
        dataDisposable.dispose()
        ws.close()
        wsRef.current = null
        term.dispose()
        termRef.current = null
        fitRef.current = null
      }
    }, [id, restartCount]) // eslint-disable-line react-hooks/exhaustive-deps

    return (
      <div
        ref={containerRef}
        className={cn(
          "h-full w-full overflow-hidden p-2",
          !active && "hidden"
        )}
        onClick={() => termRef.current?.focus()}
      />
    )
  })
)

export function TerminalPanel({
  visible = true,
  className,
}: TerminalPanelProps) {
  const nextIdRef = React.useRef(2)
  const [terminals, setTerminals] = React.useState<TerminalTabItem[]>([
    { id: 1, title: "终端 1", status: "connecting", restartCount: 0 },
  ])
  const [activeId, setActiveId] = React.useState<number>(1)
  const instanceRefs = React.useRef<Map<number, TerminalInstanceHandle>>(
    new Map()
  )

  const handleAddTerminal = () => {
    const id = nextIdRef.current++
    setTerminals((prev) => [
      ...prev,
      { id, title: `终端 ${id}`, status: "connecting", restartCount: 0 },
    ])
    setActiveId(id)
  }

  const handleCloseTerminal = (id: number) => {
    setTerminals((prev) => {
      if (prev.length <= 1) {
        const nextId = nextIdRef.current++
        setActiveId(nextId)
        return [
          {
            id: nextId,
            title: `终端 ${nextId}`,
            status: "connecting",
            restartCount: 0,
          },
        ]
      }
      const idx = prev.findIndex((t) => t.id === id)
      const remaining = prev.filter((t) => t.id !== id)
      if (activeId === id) {
        const fallback = remaining[Math.min(idx, remaining.length - 1)]
        if (fallback) setActiveId(fallback.id)
      }
      return remaining
    })
    instanceRefs.current.delete(id)
  }

  const handleRestartActive = () => {
    setTerminals((prev) =>
      prev.map((t) =>
        t.id === activeId ? { ...t, restartCount: t.restartCount + 1 } : t
      )
    )
  }

  const handleStatusChange = React.useCallback(
    (id: number, status: TerminalStatus) => {
      setTerminals((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status } : t))
      )
    },
    []
  )

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-[#fafafa] text-foreground dark:bg-[#1c1c1e]",
        className
      )}
    >
      {/* Multi-terminal tab bar & actions */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-border bg-muted/40 pr-1.5 text-xs text-muted-foreground">
        <div className="flex h-full min-w-0 flex-1 items-center overflow-x-auto">
          {terminals.map((term) => {
            const isActive = term.id === activeId
            return (
              <div
                key={term.id}
                onClick={() => setActiveId(term.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    setActiveId(term.id)
                  }
                }}
                className={cn(
                  "group flex h-full shrink-0 cursor-pointer items-center gap-1.5 border-r border-border px-2.5 text-xs transition-colors",
                  isActive
                    ? "bg-[#fafafa] font-medium text-foreground dark:bg-[#1c1c1e]"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )}
              >
                <TerminalSquareIcon className="size-3 shrink-0" />
                <span className="whitespace-nowrap text-[11px]">
                  {term.title}
                </span>
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    term.status === "connected"
                      ? "bg-emerald-500"
                      : term.status === "connecting"
                        ? "bg-amber-500 animate-pulse"
                        : "bg-muted-foreground/50"
                  )}
                  title={
                    term.status === "connected"
                      ? "已连接"
                      : term.status === "connecting"
                        ? "连接中..."
                        : "已断开"
                  }
                />
                {terminals.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleCloseTerminal(term.id)
                    }}
                    className="ml-0.5 p-0.5 opacity-60 hover:bg-muted hover:opacity-100"
                    title="关闭终端"
                  >
                    <XIcon className="size-2.5" />
                  </button>
                )}
              </div>
            )
          })}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={handleAddTerminal}
                  className="mx-1 shrink-0"
                />
              }
            >
              <PlusIcon className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>新建终端</TooltipContent>
          </Tooltip>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => instanceRefs.current.get(activeId)?.clear()}
                />
              }
            >
              <Trash2Icon className="size-3" />
            </TooltipTrigger>
            <TooltipContent>清屏</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={handleRestartActive}
                />
              }
            >
              <RotateCwIcon className="size-3" />
            </TooltipTrigger>
            <TooltipContent>重连 / 重启当前终端</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Terminal instances container */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {terminals.map((term) => (
          <TerminalInstance
            key={term.id}
            id={term.id}
            ref={(handle) => {
              if (handle) {
                instanceRefs.current.set(term.id, handle)
              } else {
                instanceRefs.current.delete(term.id)
              }
            }}
            active={visible && term.id === activeId}
            restartCount={term.restartCount}
            onStatusChange={handleStatusChange}
          />
        ))}
      </div>
    </div>
  )
}
