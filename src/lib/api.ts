import type {
  FileContentResponse,
  FileTreeEntry,
  LlmConfigInput,
  LlmConfigPublic,
  PiConversationView,
  PiEntryRecord,
  ServerInfo,
  SessionSummary,
} from "../../shared/types"

/**
 * Resolve an API path relative to the current base URL so the app works
 * identically at `/` and behind a Kubernetes Ingress subpath like `/env/<uuid>/`.
 */
export function resolveAppBaseUrl(): URL {
  const url = new URL(window.location.href)
  url.search = ""
  url.hash = ""
  if (!url.pathname.endsWith("/")) {
    url.pathname = `${url.pathname}/`
  }
  return url
}

export function apiUrl(path: string): string {
  const clean = path.replace(/^\/+/, "")
  return new URL(clean, resolveAppBaseUrl()).toString()
}

export function wsUrl(path: string): string {
  const url = new URL(path.replace(/^\/+/, ""), resolveAppBaseUrl())
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url.toString()
}

async function requestJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`)
  }
  return data
}

export const api = {
  getInfo(): Promise<ServerInfo> {
    return requestJson<ServerInfo>("api/info")
  },

  getConfig(): Promise<LlmConfigPublic> {
    return requestJson<LlmConfigPublic>("api/config")
  },

  updateConfig(input: LlmConfigInput): Promise<LlmConfigPublic> {
    return requestJson<LlmConfigPublic>("api/config", {
      method: "PUT",
      body: JSON.stringify(input),
    })
  },

  listSessions(): Promise<{ sessions: SessionSummary[] }> {
    return requestJson<{ sessions: SessionSummary[] }>("api/agent/sessions")
  },

  createSession(
    title?: string
  ): Promise<{ session: SessionSummary; sessions: SessionSummary[] }> {
    return requestJson<{ session: SessionSummary; sessions: SessionSummary[] }>(
      "api/agent/sessions",
      {
        method: "POST",
        body: JSON.stringify({ title }),
      }
    )
  },

  renameSession(
    sessionId: number,
    title: string
  ): Promise<{ sessions: SessionSummary[] }> {
    return requestJson<{ sessions: SessionSummary[] }>(
      `api/agent/sessions/${sessionId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title }),
      }
    )
  },

  deleteSession(
    sessionId: number
  ): Promise<{ sessions: SessionSummary[]; nextSessionId: number }> {
    return requestJson<{ sessions: SessionSummary[]; nextSessionId: number }>(
      `api/agent/sessions/${sessionId}`,
      {
        method: "DELETE",
      }
    )
  },

  getAgentView(sessionId?: number): Promise<{ view: PiConversationView | null }> {
    const query = sessionId !== undefined ? `?sessionId=${sessionId}` : ""
    return requestJson<{ view: PiConversationView | null }>(
      `api/agent/view${query}`
    )
  },

  loadEarlierEntries(
    sessionId: number,
    before: number,
    limit = 50
  ): Promise<{ entries: PiEntryRecord[]; hasMore: boolean }> {
    return requestJson<{ entries: PiEntryRecord[]; hasMore: boolean }>(
      `api/agent/entries?sessionId=${sessionId}&before=${encodeURIComponent(String(before))}&limit=${limit}`
    )
  },

  submitMessage(
    sessionId: number,
    content: string,
    whenBusy: "followUp" | "steer" = "followUp"
  ): Promise<{ submissionId: number; sessionId: number }> {
    return requestJson<{ submissionId: number; sessionId: number }>(
      "api/agent/submit",
      {
        method: "POST",
        body: JSON.stringify({ sessionId, content, whenBusy }),
      }
    )
  },

  continueRun(sessionId: number): Promise<{ submissionId: number }> {
    return requestJson<{ submissionId: number }>("api/agent/continue", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    })
  },

  abortRun(sessionId: number): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>("api/agent/abort", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    })
  },

  resetConversation(
    sessionId: number,
    handoff?: string
  ): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>("api/agent/reset", {
      method: "POST",
      body: JSON.stringify({ sessionId, handoff }),
    })
  },

  compactConversation(
    sessionId: number,
    instructions?: string
  ): Promise<{ taskId: number }> {
    return requestJson<{ taskId: number }>("api/agent/compact", {
      method: "POST",
      body: JSON.stringify({ sessionId, instructions }),
    })
  },

  listDirectory(
    relPath = "",
    showHidden = true
  ): Promise<{ path: string; entries: FileTreeEntry[] }> {
    const params = new URLSearchParams()
    if (relPath) params.set("path", relPath)
    params.set("showHidden", String(showHidden))
    return requestJson<{ path: string; entries: FileTreeEntry[] }>(
      `api/files/tree?${params.toString()}`
    )
  },

  searchFiles(
    query: string,
    signal?: AbortSignal
  ): Promise<{ entries: FileTreeEntry[] }> {
    return requestJson<{ entries: FileTreeEntry[] }>(
      `api/files/search?q=${encodeURIComponent(query)}`,
      { signal }
    )
  },

  readFileContent(
    relPath: string,
    signal?: AbortSignal
  ): Promise<FileContentResponse> {
    return requestJson<FileContentResponse>(
      `api/files/content?path=${encodeURIComponent(relPath)}`,
      { signal }
    )
  },

  rawFileUrl(relPath: string, download = false, cacheBust?: string): string {
    const params = new URLSearchParams({ path: relPath })
    if (download) params.set("download", "1")
    if (cacheBust) params.set("v", cacheBust)
    return apiUrl(`api/files/raw?${params.toString()}`)
  },
}
