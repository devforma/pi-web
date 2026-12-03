import * as React from "react"
import type {
  PiConversationView,
  PiEntryRecord,
  PiToolSlot,
  PiUsage,
  SessionSummary,
} from "../../../shared/types"
import { api, apiUrl } from "@/lib/api"
import {
  extractTextAndImages,
  type ResolvedToolResult,
} from "@/components/chat/assistant-message"

interface DocsDeltaPayload {
  docs: PiConversationView["docs"]
  before?: number
}

interface EntriesAppendPayload extends DocsDeltaPayload {
  entries: PiEntryRecord[]
}

const WORKSPACE_MUTATING_TOOLS = new Set(["write", "edit", "bash"])

function isWorkspaceMutatingEntry(entry: PiEntryRecord): boolean {
  const msg = entry.model?.[0]
  return (
    entry.kind === "pi.tool-result" &&
    typeof msg?.toolName === "string" &&
    WORKSPACE_MUTATING_TOOLS.has(msg.toolName)
  )
}

function stabilizeEntries(
  prevEntries: PiEntryRecord[] | undefined,
  nextEntries: PiEntryRecord[]
): PiEntryRecord[] {
  if (!prevEntries || prevEntries.length === 0) return nextEntries
  if (
    prevEntries.length === nextEntries.length &&
    prevEntries[0]?.id === nextEntries[0]?.id &&
    prevEntries[prevEntries.length - 1]?.id ===
      nextEntries[nextEntries.length - 1]?.id
  ) {
    return prevEntries
  }
  const prevById = new Map<number, PiEntryRecord>()
  for (const entry of prevEntries) {
    prevById.set(entry.id, entry)
  }
  let allReused = prevEntries.length === nextEntries.length
  const stabilized = nextEntries.map((entry, idx) => {
    const existing = prevById.get(entry.id)
    if (existing && existing.kind === entry.kind) {
      if (allReused && prevEntries[idx] !== existing) {
        allReused = false
      }
      return existing
    }
    allReused = false
    return entry
  })
  return allReused ? prevEntries : stabilized
}

function mergeToolResults(
  prev: Map<string, ResolvedToolResult>,
  entries: PiEntryRecord[]
): Map<string, ResolvedToolResult> {
  let next: Map<string, ResolvedToolResult> | null = null
  for (const entry of entries) {
    const msg = entry.kind === "pi.tool-result" ? entry.model?.[0] : undefined
    const callId = msg?.toolCallId
    if (!msg || !callId || prev.has(callId)) continue
    if (!next) {
      next = new Map(prev)
    }
    const { text, images } = extractTextAndImages(msg.content)
    next.set(callId, {
      text,
      images,
      isError: Boolean(msg.isError),
    })
  }
  return next ?? prev
}

function sumUsage(
  usageDoc: PiConversationView["docs"]["pi.usage"]
): { input: number; output: number; total: number } {
  let input = 0
  let output = 0
  if (usageDoc?.models) {
    for (const u of Object.values(usageDoc.models) as PiUsage[]) {
      input += u.input ?? 0
      output += u.output ?? 0
    }
  }
  return { input, output, total: input + output }
}

export function useAgentSession({
  sessionId,
  onSessionsChange,
  onWorkspaceMutated,
}: {
  sessionId: number | null
  onSessionsChange?: (sessions: SessionSummary[]) => void
  onWorkspaceMutated?: () => void
}) {
  const [view, setView] = React.useState<PiConversationView | null>(null)
  const [earlierEntries, setEarlierEntries] = React.useState<PiEntryRecord[]>([])
  const [toolResultsByCallId, setToolResultsByCallId] = React.useState<
    Map<string, ResolvedToolResult>
  >(() => new Map())
  const [loadingEarlier, setLoadingEarlier] = React.useState(false)
  const [hasMoreEarlier, setHasMoreEarlier] = React.useState(false)
  const [connected, setConnected] = React.useState(false)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [submitting, setSubmitting] = React.useState(false)

  const lastSeenEntryIdRef = React.useRef<number | null>(null)
  const earlierExhaustedRef = React.useRef(false)

  React.useEffect(() => {
    if (sessionId === null) return

    let closed = false
    let source: EventSource | null = null
    let reconnectTimer: number | null = null
    lastSeenEntryIdRef.current = null
    earlierExhaustedRef.current = false

    const notifyIfMutated = (incoming: PiEntryRecord[]) => {
      if (incoming.length === 0) return
      const prevMaxId = lastSeenEntryIdRef.current
      let nextMaxId = prevMaxId ?? -1
      let mutated = false

      for (const entry of incoming) {
        if (entry.id > nextMaxId) nextMaxId = entry.id
        if (prevMaxId !== null && entry.id > prevMaxId && isWorkspaceMutatingEntry(entry)) {
          mutated = true
        }
      }

      lastSeenEntryIdRef.current = nextMaxId
      if (mutated) {
        onWorkspaceMutated?.()
      }
    }

    const syncHasMore = (before: number | undefined) => {
      if (!earlierExhaustedRef.current) {
        setHasMoreEarlier(Boolean(before))
      }
    }

    const connect = () => {
      if (closed) return
      source = new EventSource(apiUrl(`api/agent/stream?sessionId=${sessionId}`))

      source.onopen = () => {
        setConnected(true)
      }

      source.addEventListener("view", (event) => {
        try {
          const next = JSON.parse(
            (event as MessageEvent).data
          ) as PiConversationView
          setView((prev) => ({
            ...next,
            entries: stabilizeEntries(prev?.entries, next.entries),
          }))
          setToolResultsByCallId((prev) => mergeToolResults(prev, next.entries))
          syncHasMore(next.before)
          notifyIfMutated(next.entries)
        } catch {
          // ignore parse error
        }
      })

      source.addEventListener("docs", (event) => {
        try {
          const delta = JSON.parse(
            (event as MessageEvent).data
          ) as DocsDeltaPayload
          setView((prev) =>
            prev ? { ...prev, docs: delta.docs, before: delta.before } : prev
          )
          syncHasMore(delta.before)
        } catch {
          // ignore parse error
        }
      })

      source.addEventListener("entries_append", (event) => {
        try {
          const delta = JSON.parse(
            (event as MessageEvent).data
          ) as EntriesAppendPayload
          setView((prev) => {
            if (!prev) return prev
            const existingIds = new Set(prev.entries.map((e) => e.id))
            const uniqueNew = delta.entries.filter((e) => !existingIds.has(e.id))
            const entries =
              uniqueNew.length > 0
                ? [...prev.entries, ...uniqueNew]
                : prev.entries
            return {
              ...prev,
              entries,
              docs: delta.docs,
              before: delta.before,
            }
          })
          setToolResultsByCallId((prev) =>
            mergeToolResults(prev, delta.entries)
          )
          syncHasMore(delta.before)
          notifyIfMutated(delta.entries)
        } catch {
          // ignore parse error
        }
      })

      source.addEventListener("sessions", (event) => {
        try {
          const nextSessions = JSON.parse(
            (event as MessageEvent).data
          ) as SessionSummary[]
          onSessionsChange?.(nextSessions)
        } catch {
          // ignore
        }
      })

      source.onerror = () => {
        setConnected(false)
        source?.close()
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2000)
        }
      }
    }

    connect()

    return () => {
      closed = true
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      source?.close()
    }
  }, [sessionId, onSessionsChange, onWorkspaceMutated])

  const live = view?.docs?.["pi.live"]
  const usageDoc = view?.docs?.["pi.usage"]
  const usage = React.useMemo(() => sumUsage(usageDoc), [usageDoc])
  const isRunning = Boolean(live?.run)
  const isCompacting = Boolean(live?.compactions && live.compactions.length > 0)

  const allEntries = React.useMemo(() => {
    const windowEntries = view?.entries ?? []
    if (earlierEntries.length === 0) return windowEntries
    const seen = new Set<number>()
    const merged: PiEntryRecord[] = []
    for (const entry of [...earlierEntries, ...windowEntries]) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id)
        merged.push(entry)
      }
    }
    return merged
  }, [earlierEntries, view?.entries])

  const liveToolSlotsByCallId = React.useMemo(() => {
    const map = new Map<string, PiToolSlot>()
    for (const slot of live?.tools ?? []) {
      map.set(slot.callId, slot)
    }
    return map
  }, [live?.tools])

  const loadEarlier = React.useCallback(async () => {
    if (sessionId === null) return
    const oldestId = allEntries[0]?.id ?? view?.before
    if (!oldestId || loadingEarlier) return
    setLoadingEarlier(true)
    try {
      const res = await api.loadEarlierEntries(sessionId, oldestId, 50)
      setEarlierEntries((prev) => [...res.entries, ...prev])
      setToolResultsByCallId((prev) => mergeToolResults(prev, res.entries))
      if (!res.hasMore) {
        earlierExhaustedRef.current = true
      }
      setHasMoreEarlier(res.hasMore)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingEarlier(false)
    }
  }, [sessionId, allEntries, view?.before, loadingEarlier])

  const runAction = React.useCallback(
    async (fn: (sid: number) => Promise<unknown>) => {
      if (sessionId === null) return
      setActionError(null)
      try {
        await fn(sessionId)
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
      }
    },
    [sessionId]
  )

  const submitMessage = React.useCallback(
    async (text: string, whenBusy: "followUp" | "steer") => {
      if (sessionId === null) return
      setActionError(null)
      setSubmitting(true)
      try {
        await api.submitMessage(sessionId, text, whenBusy)
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err))
        throw err
      } finally {
        setSubmitting(false)
      }
    },
    [sessionId]
  )

  const abort = React.useCallback(
    () => runAction((sid) => api.abortRun(sid)),
    [runAction]
  )
  const continueRun = React.useCallback(
    () => runAction((sid) => api.continueRun(sid)),
    [runAction]
  )
  const reset = React.useCallback(
    () => runAction((sid) => api.resetConversation(sid)),
    [runAction]
  )
  const compact = React.useCallback(
    () => runAction((sid) => api.compactConversation(sid)),
    [runAction]
  )

  return {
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
  }
}
