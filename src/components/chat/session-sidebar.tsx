import * as React from "react"
import {
  CheckIcon,
  Loader2Icon,
  MessageSquareIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { cn } from "cn"
import type { SessionSummary } from "../../../shared/types"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

interface SessionSidebarProps {
  sessions: SessionSummary[]
  activeSessionId: number | null
  creating?: boolean
  onSelectSession: (id: number) => void
  onCreateSession: () => void
  onDeleteSession: (id: number) => void
  className?: string
}

function formatRelativeTime(ts: number, now: number): string {
  const diff = now - ts
  if (diff < 60_000) return "刚刚"
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  const date = new Date(ts)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

export function SessionSidebar({
  sessions,
  activeSessionId,
  creating = false,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
  className,
}: SessionSidebarProps) {
  const [now, setNow] = React.useState(() => Date.now())
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<number | null>(
    null
  )

  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  React.useEffect(() => {
    if (confirmDeleteId === null) return
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [confirmDeleteId])
  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground",
        className
      )}
    >
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="truncate whitespace-nowrap text-xs font-medium text-muted-foreground">
          会话列表
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onCreateSession}
                disabled={creating}
              />
            }
          >
            {creating ? (
              <Loader2Icon className="size-3 animate-spin" />
            ) : (
              <PlusIcon className="size-3" />
            )}
            新建
          </TooltipTrigger>
          <TooltipContent>新建会话</TooltipContent>
        </Tooltip>
      </div>

      {/* Session items */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {sessions.length === 0 ? (
          <div className="p-3 text-center text-xs text-muted-foreground">
            暂无会话
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId
              return (
                <div
                  key={session.id}
                  onClick={() => onSelectSession(session.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      onSelectSession(session.id)
                    }
                  }}
                  className={cn(
                    "group flex cursor-pointer items-center gap-2 px-2.5 py-2 text-left text-xs transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                  )}
                >
                  {session.isRunning ? (
                    <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
                  ) : (
                    <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate leading-snug">{session.title}</div>
                    <div className="mt-0.5 text-[10px] font-normal text-muted-foreground">
                      {session.isRunning
                        ? "运行中..."
                        : formatRelativeTime(session.updatedAt, now)}
                    </div>
                  </div>
                  {confirmDeleteId === session.id ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmDeleteId(null)
                        onDeleteSession(session.id)
                      }}
                      className="flex shrink-0 items-center gap-0.5 bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive transition-colors hover:bg-destructive hover:text-destructive-foreground"
                      title="再次点击确认删除"
                    >
                      <CheckIcon className="size-2.5" />
                      确认
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmDeleteId(session.id)
                      }}
                      className="shrink-0 p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                      title="删除会话"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
