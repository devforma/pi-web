import fs from "node:fs"
import fsp from "node:fs/promises"
import http, { type IncomingMessage, type ServerResponse } from "node:http"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { ConversationView } from "@earendil-works/pi-durable"
import { WebSocketServer } from "ws"
import { AgentService } from "./agent.js"
import { ConfigStore } from "./config.js"
import { WorkspaceFilesService } from "./files.js"
import { attachTerminalWebSocket, closeAllTerminals } from "./terminal.js"
import type { LlmConfigInput, ServerInfo } from "../shared/types.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = (() => {
  const candidates = [
    path.resolve(__dirname, "..", "dist"),
    path.resolve(__dirname, "..", "..", "dist"),
    path.resolve(process.cwd(), "dist"),
  ]
  return candidates.find((dir) => fs.existsSync(dir)) ?? candidates[0]
})()

const PORT = Number(process.env.PORT ?? "3000")
const HOST = process.env.HOST ?? "0.0.0.0"
const WORKSPACE_DIR = path.resolve(process.env.WORKSPACE_DIR ?? process.cwd())
const DATA_DIR = path.resolve(
  process.env.DATA_DIR ?? path.join(os.tmpdir(), "pi-web-data")
)

const STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  })
  res.end(body)
}

function parseOptionalInt(value: string | null | undefined): number | undefined {
  if (!value) return undefined
  const num = Number(value)
  return Number.isFinite(num) ? num : undefined
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  const maxBytes = 2 * 1024 * 1024
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new HttpError(413, "Request body too large")
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString("utf-8").trim()
  if (!text) return {} as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new HttpError(400, "Invalid JSON request body")
  }
}

async function serveStatic(
  pathname: string,
  res: ServerResponse,
  isHead = false
): Promise<boolean> {
  if (!fs.existsSync(DIST_DIR)) return false

  let relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "")
  let target = path.resolve(DIST_DIR, relPath)
  const relFromDist = path.relative(DIST_DIR, target)
  if (
    relFromDist === ".." ||
    relFromDist.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relFromDist)
  ) {
    return false
  }

  let stat = await fsp.stat(target).catch(() => null)

  if (!stat || !stat.isFile()) {
    if (path.extname(relPath) !== "") {
      return false
    }
    target = path.join(DIST_DIR, "index.html")
    relPath = "index.html"
    stat = await fsp.stat(target).catch(() => null)
    if (!stat) return false
  }

  const ext = path.extname(target).toLowerCase()
  const mime = STATIC_MIME[ext] ?? "application/octet-stream"
  const isAsset = relPath.startsWith("assets/")
  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": stat.size,
    "Cache-Control": isAsset
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  })
  if (isHead) {
    res.end()
    return true
  }
  const stream = fs.createReadStream(target)
  res.on("close", () => {
    if (!res.writableEnded) {
      stream.destroy()
    }
  })
  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(500)
    }
    res.end()
  })
  stream.pipe(res)
  return true
}

function handleAgentStream(
  res: ServerResponse,
  url: URL,
  agentService: AgentService
): Promise<void> {
  return (async () => {
    const requestedId = parseOptionalInt(url.searchParams.get("sessionId"))
    let closed = false
    let heartbeat: ReturnType<typeof setInterval> | null = null
    let unsubscribeView: (() => void) | null = null
    let unsubscribeSessions: (() => void) | null = null

    const cleanup = () => {
      if (closed) return
      closed = true
      if (heartbeat) {
        clearInterval(heartbeat)
        heartbeat = null
      }
      unsubscribeView?.()
      unsubscribeView = null
      unsubscribeSessions?.()
      unsubscribeSessions = null
    }

    res.on("close", cleanup)

    const sessionId = requestedId ?? (await agentService.getDefaultSessionId())
    if (closed) return

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    })
    res.flushHeaders?.()

    const writeEvent = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    // Track last-sent entries window to avoid re-serializing all entries on 80ms live ticks
    let sentEntries: ConversationView["entries"] | null = null

    const pushViewDelta = (view: ConversationView) => {
      const prev = sentEntries
      const next = view.entries
      sentEntries = next

      if (!prev) {
        writeEvent("view", view)
        return
      }
      if (prev === next) {
        writeEvent("docs", { docs: view.docs, before: view.before })
        return
      }
      if (
        prev.length > 0 &&
        next.length > prev.length &&
        prev[0]?.id === next[0]?.id &&
        prev[prev.length - 1]?.id === next[prev.length - 1]?.id
      ) {
        writeEvent("entries_append", {
          entries: next.slice(prev.length),
          docs: view.docs,
          before: view.before,
        })
        return
      }
      writeEvent("view", view)
    }

    const sub = await agentService.subscribe(sessionId, pushViewDelta)
    if (closed) {
      sub.unsubscribe()
      return
    }
    unsubscribeView = sub.unsubscribe
    pushViewDelta(sub.initialView)

    const initialSessions = await agentService.listSessions()
    if (closed) {
      cleanup()
      return
    }
    writeEvent("sessions", initialSessions)
    unsubscribeSessions = agentService.subscribeSessionList((sessions) => {
      writeEvent("sessions", sessions)
    })

    heartbeat = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(": heartbeat\n\n")
      }
    }, 15_000)
  })()
}

async function handleAgentRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  method: string,
  agentService: AgentService
): Promise<boolean> {
  const { pathname } = url

  if (pathname === "/api/agent/sessions" && method === "GET") {
    const sessions = await agentService.listSessions()
    sendJson(res, 200, { sessions })
    return true
  }

  if (pathname === "/api/agent/sessions" && method === "POST") {
    const body = await readJsonBody<{ title?: string }>(req)
    const session = await agentService.createSession(body.title)
    const sessions = await agentService.listSessions()
    sendJson(res, 200, { session, sessions })
    return true
  }

  const sessionMatch = /^\/api\/agent\/sessions\/(\d+)$/.exec(pathname)
  if (sessionMatch) {
    const id = Number(sessionMatch[1])
    if (method === "PATCH") {
      const body = await readJsonBody<{ title?: string }>(req)
      if (body.title) {
        await agentService.renameSession(id, body.title)
      }
      const sessions = await agentService.listSessions()
      sendJson(res, 200, { sessions })
      return true
    }
    if (method === "DELETE") {
      const { nextSessionId } = await agentService.archiveSession(id)
      const sessions = await agentService.listSessions()
      sendJson(res, 200, { sessions, nextSessionId })
      return true
    }
  }

  if (pathname === "/api/agent/view" && method === "GET") {
    const sessionId = parseOptionalInt(url.searchParams.get("sessionId"))
    const view = await agentService.getView(sessionId)
    sendJson(res, 200, { view })
    return true
  }

  if (pathname === "/api/agent/stream" && method === "GET") {
    await handleAgentStream(res, url, agentService)
    return true
  }

  if (pathname === "/api/agent/entries" && method === "GET") {
    const sessionId = parseOptionalInt(url.searchParams.get("sessionId"))
    const beforeRaw = url.searchParams.get("before") ?? ""
    const before = Number(beforeRaw)
    const limit = Number(url.searchParams.get("limit") ?? "50")
    if (!beforeRaw || !Number.isFinite(before)) {
      throw new HttpError(400, "Missing or invalid 'before' entry id")
    }
    const result = await agentService.loadEarlierEntries(
      sessionId,
      before,
      Math.min(Math.max(limit, 1), 200)
    )
    sendJson(res, 200, result)
    return true
  }

  if (pathname === "/api/agent/submit" && method === "POST") {
    const body = await readJsonBody<{
      sessionId?: number
      content?: string
      whenBusy?: "followUp" | "steer"
    }>(req)
    const content = (body.content ?? "").trim()
    if (!content) {
      throw new HttpError(400, "Message content cannot be empty")
    }
    const whenBusy = body.whenBusy === "steer" ? "steer" : "followUp"
    const result = await agentService.submitInput(
      body.sessionId,
      content,
      whenBusy
    )
    sendJson(res, 200, result)
    return true
  }

  if (pathname === "/api/agent/continue" && method === "POST") {
    const body = await readJsonBody<{ sessionId?: number }>(req)
    const result = await agentService.continueRun(body.sessionId)
    sendJson(res, 200, result)
    return true
  }

  if (pathname === "/api/agent/abort" && method === "POST") {
    const body = await readJsonBody<{ sessionId?: number }>(req)
    await agentService.abort(body.sessionId)
    sendJson(res, 200, { ok: true })
    return true
  }

  if (pathname === "/api/agent/reset" && method === "POST") {
    const body = await readJsonBody<{ sessionId?: number; handoff?: string }>(
      req
    )
    await agentService.reset(body.sessionId, body.handoff)
    sendJson(res, 200, { ok: true })
    return true
  }

  if (pathname === "/api/agent/compact" && method === "POST") {
    const body = await readJsonBody<{
      sessionId?: number
      instructions?: string
    }>(req)
    const result = await agentService.compact(body.sessionId, body.instructions)
    sendJson(res, 200, result)
    return true
  }

  return false
}

async function handleFilesRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  method: string,
  filesService: WorkspaceFilesService
): Promise<boolean> {
  if (method !== "GET") return false
  const { pathname } = url

  if (pathname === "/api/files/tree") {
    const relPath = url.searchParams.get("path") ?? ""
    const showHidden = url.searchParams.get("showHidden") !== "false"
    const result = await filesService.listDirectory(relPath, showHidden)
    sendJson(res, 200, result)
    return true
  }

  if (pathname === "/api/files/search") {
    const q = url.searchParams.get("q") ?? ""
    const controller = new AbortController()
    res.on("close", () => {
      if (!res.writableEnded) controller.abort()
    })
    const entries = await filesService.searchFiles(q, 200, controller.signal)
    if (!controller.signal.aborted && !res.writableEnded) {
      sendJson(res, 200, { entries })
    }
    return true
  }

  if (pathname === "/api/files/content") {
    const relPath = url.searchParams.get("path") ?? ""
    if (!relPath) {
      throw new HttpError(400, "Missing 'path' query parameter")
    }
    const preview = await filesService.readFilePreview(relPath)
    sendJson(res, 200, preview)
    return true
  }

  if (pathname === "/api/files/raw") {
    const relPath = url.searchParams.get("path") ?? ""
    const download = url.searchParams.get("download") === "1"
    if (!relPath) {
      throw new HttpError(400, "Missing 'path' query parameter")
    }
    await filesService.streamRawFile(relPath, req, res, download)
    return true
  }

  return false
}

function resolveErrorStatus(err: unknown): number {
  if (err instanceof HttpError) return err.status
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code
    if (code === "ENOENT") return 404
    if (code === "EACCES" || code === "EPERM") return 403
  }
  const message = err instanceof Error ? err.message : ""
  if (message.includes("escapes workspace") || message.includes("not a file")) {
    return 400
  }
  if (message.includes("not found")) {
    return 404
  }
  return 500
}

async function main(): Promise<void> {
  const filesService = new WorkspaceFilesService(WORKSPACE_DIR)
  await filesService.init()

  const configStore = new ConfigStore(DATA_DIR)
  await configStore.init()

  const agentService = new AgentService({
    workspaceDir: filesService.getRootDir(),
    dataDir: DATA_DIR,
    configStore,
  })
  await agentService.init()

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(
        req.url ?? "/",
        `http://${req.headers.host ?? "localhost"}`
      )
      const { pathname } = url
      const method = req.method ?? "GET"

      // Health probe for K8s
      if (pathname === "/healthz" && method === "GET") {
        sendJson(res, 200, { ok: true })
        return
      }

      // Server info
      if (pathname === "/api/info" && method === "GET") {
        const sessions = await agentService.listSessions()
        const defaultSessionId = await agentService.getDefaultSessionId()
        const info: ServerInfo = {
          workspaceDir: filesService.getRootDir(),
          workspaceName: path.basename(filesService.getRootDir()) || "workspace",
          dataDir: DATA_DIR,
          config: configStore.getPublic(),
          sessions,
          defaultSessionId,
        }
        sendJson(res, 200, info)
        return
      }

      // Config endpoints
      if (pathname === "/api/config" && method === "GET") {
        sendJson(res, 200, configStore.getPublic())
        return
      }
      if (pathname === "/api/config" && method === "PUT") {
        const body = await readJsonBody<LlmConfigInput>(req)
        const updated = await agentService.updateConfig(body)
        sendJson(res, 200, updated)
        return
      }

      if (pathname.startsWith("/api/agent/")) {
        const handled = await handleAgentRoute(req, res, url, method, agentService)
        if (handled) return
      }

      if (pathname.startsWith("/api/files/")) {
        const handled = await handleFilesRoute(req, res, url, method, filesService)
        if (handled) return
      }

      // Serve built frontend static files
      if (method === "GET" || method === "HEAD") {
        const served = await serveStatic(pathname, res, method === "HEAD")
        if (served) return
      }

      sendJson(res, 404, { error: "Not found" })
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error"
      const status = resolveErrorStatus(err)
      if (!res.headersSent) {
        sendJson(res, status, { error: message })
      } else {
        res.end()
      }
    }
  })

  // WebSocket server for interactive terminal
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 })
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`
    )
    if (
      url.pathname === "/ws/terminal" ||
      url.pathname.endsWith("/ws/terminal")
    ) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        attachTerminalWebSocket(ws, filesService.getRootDir())
      })
    } else {
      socket.destroy()
    }
  })

  server.listen(PORT, HOST, () => {
    console.log(`[pi-web] Server listening on http://${HOST}:${PORT}`)
    console.log(`[pi-web] Workspace: ${filesService.getRootDir()}`)
    console.log(`[pi-web] Data dir : ${DATA_DIR}`)
  })

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    console.log("[pi-web] Shutting down...")
    closeAllTerminals()
    wss.close()
    server.close()
    await agentService.close()
    process.exit(0)
  }

  process.on("SIGINT", () => void shutdown())
  process.on("SIGTERM", () => void shutdown())
}

main().catch((err) => {
  console.error("[pi-web] Fatal startup error:", err)
  process.exit(1)
})
