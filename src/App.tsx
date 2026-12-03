import * as React from "react"
import {
  BotIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  Loader2Icon,
  MoonIcon,
  PanelLeftIcon,
  PanelRightIcon,
  SunIcon,
  TerminalSquareIcon,
} from "lucide-react"
import { cn } from "cn"
import type {
  LlmConfigPublic,
  ServerInfo,
  SessionSummary,
} from "../shared/types"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { PanelImperativeHandle } from "react-resizable-panels"
import { ChatPanel } from "@/components/chat/chat-panel"
import { SessionSidebar } from "@/components/chat/session-sidebar"
import { ConfigDialog } from "@/components/settings/config-dialog"
import { FileExplorer } from "@/components/workspace/file-explorer"
import { api } from "@/lib/api"

const FilePreview = React.lazy(() =>
  import("@/components/workspace/file-preview").then((m) => ({
    default: m.FilePreview,
  }))
)

const TerminalPanel = React.lazy(() =>
  import("@/components/workspace/terminal-panel").then((m) => ({
    default: m.TerminalPanel,
  }))
)

export function App() {
  const { theme, setTheme } = useTheme()
  const [serverInfo, setServerInfo] = React.useState<ServerInfo | null>(null)
  const [config, setConfig] = React.useState<LlmConfigPublic | null>(null)
  const [configOpen, setConfigOpen] = React.useState(false)

  // Multi-session state
  const [sessions, setSessions] = React.useState<SessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = React.useState<number | null>(
    null
  )
  const [creatingSession, setCreatingSession] = React.useState(false)

  // Panel visibility & right tab state
  const rightPanelRef = React.useRef<PanelImperativeHandle | null>(null)
  const [showSessions, setShowSessions] = React.useState(true)
  const [showRightPanel, setShowRightPanel] = React.useState(true)
  const [rightTab, setRightTab] = React.useState<"files" | "terminal">("files")
  const [hasOpenedTerminal, setHasOpenedTerminal] = React.useState(false)

  // Open file tabs + active preview file
  const [openFiles, setOpenFiles] = React.useState<string[]>([])
  const [activeFile, setActiveFile] = React.useState<string | null>(null)
  const [refreshToken, setRefreshToken] = React.useState(0)

  React.useEffect(() => {
    let cancelled = false
    api
      .getInfo()
      .then((info) => {
        if (cancelled) return
        setServerInfo(info)
        setConfig(info.config)
        setSessions(info.sessions)
        setActiveSessionId((prev) => prev ?? info.defaultSessionId)
      })
      .catch((err) => {
        console.error("Failed to fetch server info:", err)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleCreateSession = React.useCallback(async () => {
    if (creatingSession) return
    setCreatingSession(true)
    try {
      const res = await api.createSession()
      setSessions(res.sessions)
      setActiveSessionId(res.session.id)
    } catch (err) {
      console.error("Failed to create session:", err)
    } finally {
      setCreatingSession(false)
    }
  }, [creatingSession])

  const handleDeleteSession = React.useCallback(
    async (id: number) => {
      try {
        const res = await api.deleteSession(id)
        setSessions(res.sessions)
        if (activeSessionId === id) {
          setActiveSessionId(res.nextSessionId)
        }
      } catch (err) {
        console.error("Failed to delete session:", err)
      }
    },
    [activeSessionId]
  )

  const handleToggleRightPanel = React.useCallback(() => {
    const panel = rightPanelRef.current
    if (!panel) {
      setShowRightPanel((v) => !v)
      return
    }
    if (panel.isCollapsed()) {
      panel.expand()
      setShowRightPanel(true)
    } else {
      panel.collapse()
      setShowRightPanel(false)
    }
  }, [])

  const handleOpenFile = React.useCallback((rawPath: string) => {
    const normalized = rawPath.replace(/^\.\//, "").replace(/^\/+/, "")
    if (!normalized) return
    setOpenFiles((prev) =>
      prev.includes(normalized) ? prev : [...prev, normalized]
    )
    setActiveFile(normalized)
    if (rightPanelRef.current?.isCollapsed()) {
      rightPanelRef.current.expand()
    }
    setShowRightPanel(true)
    setRightTab("files")
  }, [])

  const handleCloseTab = React.useCallback(
    (filePath: string) => {
      setOpenFiles((prev) => {
        const idx = prev.indexOf(filePath)
        const next = prev.filter((p) => p !== filePath)
        if (activeFile === filePath) {
          const fallback = next[Math.min(idx, next.length - 1)] ?? null
          setActiveFile(fallback)
        }
        return next
      })
    },
    [activeFile]
  )

  const handleWorkspaceMutated = React.useCallback(() => {
    setRefreshToken((n) => n + 1)
  }, [])

  const handleOpenConfig = React.useCallback(() => {
    setConfigOpen(true)
  }, [])

  const handleRightTabChange = React.useCallback((val: string) => {
    if (val === "terminal") {
      setRightTab("terminal")
      setHasOpenedTerminal(true)
    } else {
      setRightTab("files")
    }
  }, [])

  const toggleTheme = () => {
    const isDark =
      theme === "dark" ||
      (theme === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches)
    setTheme(isDark ? "light" : "dark")
  }

  const activeSession = sessions.find((s) => s.id === activeSessionId)

  return (
    <TooltipProvider delay={200}>
      <div className="flex h-svh w-screen flex-col overflow-hidden bg-background text-foreground">
        {/* Top Header */}
        <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-card/60 px-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex items-center gap-1.5 font-medium">
              <div className="flex size-5 items-center justify-center bg-primary text-primary-foreground">
                <BotIcon className="size-3.5" />
              </div>
              <span className="text-xs font-semibold tracking-tight">
                Agent
              </span>
            </div>

            <Separator orientation="vertical" className="h-4" />

            <div
              className="hidden min-w-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex"
              title={serverInfo?.workspaceDir}
            >
              <FolderOpenIcon className="size-3.5 shrink-0" />
              <span className="max-w-72 truncate font-mono text-[11px]">
                {serverInfo?.workspaceDir ?? "加载工作目录..."}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Panel toggles */}
            <div className="flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant={showSessions ? "secondary" : "ghost"}
                      size="icon-sm"
                      onClick={() => setShowSessions((v) => !v)}
                    />
                  }
                >
                  <PanelLeftIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent>
                  {showSessions ? "隐藏会话列表" : "显示会话列表"}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant={showRightPanel ? "secondary" : "ghost"}
                      size="icon-sm"
                      onClick={handleToggleRightPanel}
                    />
                  }
                >
                  <PanelRightIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent>
                  {showRightPanel ? "隐藏文件与终端" : "显示文件与终端"}
                </TooltipContent>
              </Tooltip>
            </div>

            <Separator orientation="vertical" className="h-4" />

            {/* Theme toggle */}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={toggleTheme}
                  />
                }
              >
                <SunIcon className="hidden size-3.5 dark:block" />
                <MoonIcon className="block size-3.5 dark:hidden" />
              </TooltipTrigger>
              <TooltipContent>切换深浅色主题 (快捷键 d)</TooltipContent>
            </Tooltip>
          </div>
        </header>

        {/* Three-pane Layout: Left Sessions | Center Chat (Main) | Right Tabs (Files / Terminal) */}
        <main className="min-h-0 flex-1 overflow-hidden">
          <ResizablePanelGroup orientation="horizontal" className="h-full">
            {showSessions && (
              <>
                <ResizablePanel
                  id="sessions-panel"
                  defaultSize="15%"
                  minSize="14%"
                  maxSize="28%"
                >
                  <SessionSidebar
                    sessions={sessions}
                    activeSessionId={activeSessionId}
                    creating={creatingSession}
                    onSelectSession={setActiveSessionId}
                    onCreateSession={() => void handleCreateSession()}
                    onDeleteSession={(id) => void handleDeleteSession(id)}
                  />
                </ResizablePanel>
                <ResizableHandle />
              </>
            )}

            {/* Center: Main Agent Chat */}
            <ResizablePanel
              id="chat-panel"
              defaultSize={showSessions ? "70%" : "85%"}
              minSize="28%"
            >
              <ChatPanel
                key={activeSessionId ?? "none"}
                sessionId={activeSessionId}
                sessionTitle={activeSession?.title}
                config={config}
                workspaceName={serverInfo?.workspaceName ?? "workspace"}
                onOpenConfig={handleOpenConfig}
                onOpenFile={handleOpenFile}
                onSessionsChange={setSessions}
                onWorkspaceMutated={handleWorkspaceMutated}
              />
            </ResizablePanel>

            {/* Right: Files & Terminal Tabs (kept mounted via collapsible so terminals & tree state survive hiding) */}
            <ResizableHandle className={cn(!showRightPanel && "hidden")} />
            <ResizablePanel
              id="right-panel"
              panelRef={rightPanelRef}
              collapsible
              collapsedSize="0%"
              defaultSize="15%"
              minSize="14%"
              maxSize="60%"
              onResize={(size) => {
                const visible = size.asPercentage > 0.5
                setShowRightPanel((prev) => (prev === visible ? prev : visible))
              }}
            >
              <div className="flex h-full min-h-0 flex-col bg-background">
                {/* Right panel tab bar */}
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-muted/20 px-2">
                  <Tabs
                    value={rightTab}
                    onValueChange={handleRightTabChange}
                  >
                    <TabsList className="h-7">
                      <TabsTrigger
                        value="files"
                        className="h-6 gap-1.5 px-2.5 text-xs"
                      >
                        <FolderTreeIcon className="size-3.5" />
                        文件
                      </TabsTrigger>
                      <TabsTrigger
                        value="terminal"
                        className="h-6 gap-1.5 px-2.5 text-xs"
                      >
                        <TerminalSquareIcon className="size-3.5" />
                        终端
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                {/* Files Tab Content (always keep FileExplorer at the same tree position) */}
                <div
                  className={cn(
                    "min-h-0 flex-1 overflow-hidden",
                    rightTab !== "files" && "hidden"
                  )}
                >
                  <ResizablePanelGroup
                    orientation="vertical"
                    className="h-full"
                  >
                    <ResizablePanel
                      id="files-tree-panel"
                      defaultSize={activeFile ? "38%" : "100%"}
                      minSize="18%"
                    >
                      <FileExplorer
                        workspaceName={
                          serverInfo?.workspaceName ?? "workspace"
                        }
                        selectedPath={activeFile}
                        refreshToken={refreshToken}
                        onSelectFile={handleOpenFile}
                      />
                    </ResizablePanel>
                    {activeFile && (
                      <>
                        <ResizableHandle />
                        <ResizablePanel
                          id="files-preview-panel"
                          defaultSize="62%"
                          minSize="25%"
                        >
                          <React.Suspense
                            fallback={
                              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                                <Loader2Icon className="size-3.5 animate-spin" />
                                正在加载预览组件...
                              </div>
                            }
                          >
                            <FilePreview
                              openFiles={openFiles}
                              activePath={activeFile}
                              refreshToken={refreshToken}
                              onSelectTab={setActiveFile}
                              onCloseTab={handleCloseTab}
                            />
                          </React.Suspense>
                        </ResizablePanel>
                      </>
                    )}
                  </ResizablePanelGroup>
                </div>

                {/* Terminal Tab Content (lazy-loaded on first open, kept mounted thereafter) */}
                <div
                  className={cn(
                    "min-h-0 flex-1 overflow-hidden",
                    rightTab !== "terminal" && "hidden"
                  )}
                >
                  {hasOpenedTerminal && (
                    <React.Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                          <Loader2Icon className="size-3.5 animate-spin" />
                          正在加载终端...
                        </div>
                      }
                    >
                      <TerminalPanel
                        visible={showRightPanel && rightTab === "terminal"}
                      />
                    </React.Suspense>
                  )}
                </div>
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </main>

        {/* Model Configuration Modal */}
        <ConfigDialog
          open={configOpen}
          onOpenChange={setConfigOpen}
          config={config}
          onSaved={(updated) => setConfig(updated)}
        />
      </div>
    </TooltipProvider>
  )
}

export default App
