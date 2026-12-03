import * as React from "react"
import {
  EyeIcon,
  EyeOffIcon,
  FileCode2Icon,
  FileIcon,
  FileImageIcon,
  FileJsonIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderTreeIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"
import type { FileTreeEntry } from "../../../shared/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  FileTree,
  FileTreeFile,
  FileTreeFolder,
} from "@/components/ai-elements/file-tree"
import { api } from "@/lib/api"

interface FileExplorerProps {
  workspaceName: string
  selectedPath: string | null
  refreshToken: number
  onSelectFile: (path: string) => void
  className?: string
}

function getFileIcon(entry: FileTreeEntry) {
  if (entry.previewKind === "image") {
    return <FileImageIcon className="size-3.5 text-emerald-500" />
  }
  if (entry.previewKind === "markdown") {
    return <FileTextIcon className="size-3.5 text-sky-500" />
  }
  const ext = entry.extension.toLowerCase()
  if (ext === ".json" || ext === ".jsonc" || ext === ".jsonl") {
    return <FileJsonIcon className="size-3.5 text-amber-500" />
  }
  if (ext === ".csv" || ext === ".tsv") {
    return <FileSpreadsheetIcon className="size-3.5 text-teal-500" />
  }
  if (
    [
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".py",
      ".go",
      ".rs",
      ".java",
      ".c",
      ".cpp",
      ".sh",
      ".yaml",
      ".yml",
      ".html",
      ".css",
      ".sql",
    ].includes(ext)
  ) {
    return <FileCode2Icon className="size-3.5 text-violet-500" />
  }
  return <FileIcon className="size-3.5 text-muted-foreground" />
}

export function FileExplorer({
  workspaceName,
  selectedPath,
  refreshToken,
  onSelectFile,
  className,
}: FileExplorerProps) {
  const [dirMap, setDirMap] = React.useState<Record<string, FileTreeEntry[]>>(
    {}
  )
  const [loadingDirs, setLoadingDirs] = React.useState<Set<string>>(new Set())
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set())
  const [showHidden, setShowHidden] = React.useState(true)
  const [searchQuery, setSearchQuery] = React.useState("")
  const [searchResults, setSearchResults] = React.useState<
    FileTreeEntry[] | null
  >(null)
  const [searching, setSearching] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const entryTypeRef = React.useRef<Map<string, "file" | "directory">>(
    new Map()
  )
  const expandedRef = React.useRef(expanded)
  React.useEffect(() => {
    expandedRef.current = expanded
  }, [expanded])

  const loadDirectory = React.useCallback(
    async (relPath: string) => {
      setLoadingDirs((prev) => new Set(prev).add(relPath))
      try {
        const res = await api.listDirectory(relPath, showHidden)
        for (const item of res.entries) {
          entryTypeRef.current.set(item.path, item.type)
        }
        setDirMap((prev) => ({ ...prev, [relPath]: res.entries }))
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev)
          next.delete(relPath)
          return next
        })
      }
    },
    [showHidden]
  )

  const refreshAllLoaded = React.useCallback(async () => {
    const dirsToReload = new Set<string>([""])
    for (const dir of expandedRef.current) {
      dirsToReload.add(dir)
    }
    await Promise.all(Array.from(dirsToReload).map((dir) => loadDirectory(dir)))
  }, [loadDirectory])

  // Initial load & reload when showHidden or refreshToken changes
  React.useEffect(() => {
    void refreshAllLoaded()
  }, [refreshAllLoaded, refreshToken])

  const handleSearchChange = React.useCallback((nextValue: string) => {
    setSearchQuery(nextValue)
    if (!nextValue.trim()) {
      setSearchResults(null)
      setSearching(false)
    } else {
      setSearching(true)
    }
  }, [])

  // Debounced search with request cancellation
  React.useEffect(() => {
    const q = searchQuery.trim()
    if (!q) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchFiles(q, controller.signal)
        if (!controller.signal.aborted) {
          for (const item of res.entries) {
            entryTypeRef.current.set(item.path, item.type)
          }
          setSearchResults(res.entries)
        }
      } catch {
        if (!controller.signal.aborted) setSearchResults([])
      } finally {
        if (!controller.signal.aborted) setSearching(false)
      }
    }, 220)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [searchQuery])

  const handleExpandedChange = React.useCallback(
    (nextExpanded: Set<string>) => {
      setExpanded(nextExpanded)
      for (const dirPath of nextExpanded) {
        if (!(dirPath in dirMap) && !loadingDirs.has(dirPath)) {
          void loadDirectory(dirPath)
        }
      }
    },
    [dirMap, loadingDirs, loadDirectory]
  )

  const handleSelect = React.useCallback(
    (entryPath: string) => {
      const entryType = entryTypeRef.current.get(entryPath)
      if (entryType === "directory") {
        const next = new Set(expanded)
        if (next.has(entryPath)) {
          next.delete(entryPath)
        } else {
          next.add(entryPath)
        }
        handleExpandedChange(next)
        return
      }
      onSelectFile(entryPath)
    },
    [expanded, handleExpandedChange, onSelectFile]
  )

  const renderNodes = (parentPath: string): React.ReactNode => {
    const entries = dirMap[parentPath]
    if (!entries) {
      if (loadingDirs.has(parentPath)) {
        return (
          <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
            <Loader2Icon className="size-3 animate-spin" />
            加载中...
          </div>
        )
      }
      return null
    }
    if (entries.length === 0) {
      return (
        <div className="px-2 py-1 text-[11px] text-muted-foreground italic">
          (空目录)
        </div>
      )
    }

    return entries.map((entry) => {
      if (entry.type === "directory") {
        return (
          <FileTreeFolder
            key={entry.path}
            path={entry.path}
            name={entry.name}
          >
            {expanded.has(entry.path) ? renderNodes(entry.path) : null}
          </FileTreeFolder>
        )
      }
      return (
        <FileTreeFile
          key={entry.path}
          path={entry.path}
          name={entry.name}
          icon={getFileIcon(entry)}
        />
      )
    })
  }

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground",
        className
      )}
    >
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1 border-b border-border px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <FolderTreeIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium" title={workspaceName}>
            {workspaceName || "Files"}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setShowHidden((v) => !v)}
                />
              }
            >
              {showHidden ? (
                <EyeIcon className="size-3" />
              ) : (
                <EyeOffIcon className="size-3" />
              )}
            </TooltipTrigger>
            <TooltipContent>
              {showHidden ? "隐藏点文件" : "显示隐藏文件"}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void refreshAllLoaded()}
                />
              }
            >
              <RefreshCwIcon
                className={cn("size-3", loadingDirs.has("") && "animate-spin")}
              />
            </TooltipTrigger>
            <TooltipContent>刷新目录</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Search bar */}
      <div className="shrink-0 border-b border-border p-2">
        <div className="relative flex items-center">
          <SearchIcon className="pointer-events-none absolute left-2 size-3 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="搜索文件..."
            className="h-7 pr-6 pl-7 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => handleSearchChange("")}
              className="absolute right-1.5 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* Tree / Search results */}
      <div className="min-h-0 flex-1 overflow-auto">
        {error && (
          <div className="p-3 text-xs text-destructive">{error}</div>
        )}

        {searchResults !== null ? (
          <div className="p-1.5">
            {searching ? (
              <div className="flex items-center gap-1.5 p-2 text-xs text-muted-foreground">
                <Loader2Icon className="size-3 animate-spin" />
                搜索中...
              </div>
            ) : searchResults.length === 0 ? (
              <div className="p-2 text-xs text-muted-foreground">
                未找到匹配的文件
              </div>
            ) : (
              <FileTree
                selectedPath={selectedPath ?? undefined}
                onSelect={handleSelect}
                className="rounded-none border-0 bg-transparent text-xs"
              >
                {searchResults
                  .filter((e) => e.type === "file")
                  .map((entry) => (
                    <FileTreeFile
                      key={entry.path}
                      path={entry.path}
                      name={entry.path}
                      icon={getFileIcon(entry)}
                    />
                  ))}
              </FileTree>
            )}
          </div>
        ) : (
          <FileTree
            expanded={expanded}
            onExpandedChange={handleExpandedChange}
            selectedPath={selectedPath ?? undefined}
            onSelect={handleSelect}
            className="min-h-full rounded-none border-0 bg-transparent text-xs"
          >
            {renderNodes("")}
          </FileTree>
        )}
      </div>
    </div>
  )
}
