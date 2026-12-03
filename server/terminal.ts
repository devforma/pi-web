import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import type { WebSocket } from "ws"

interface TerminalClientMessage {
  type: "input" | "resize"
  data?: string
  cols?: number
  rows?: number
}

interface PtyProcessLike {
  write: (data: string) => void
  resize: (cols: number, rows: number) => void
  kill: () => void
  onData: (cb: (data: string) => void) => void
  onExit: (cb: (e: { exitCode: number }) => void) => void
}

function resolveShell(): string {
  const candidates = [
    process.env.SHELL,
    "/bin/bash",
    "/bin/zsh",
    "/bin/sh",
  ].filter((v): v is string => Boolean(v))

  for (const shell of candidates) {
    if (fs.existsSync(shell)) {
      return shell
    }
  }
  return "/bin/sh"
}

async function spawnPtyOrFallback(
  cwd: string,
  cols: number,
  rows: number
): Promise<PtyProcessLike> {
  const shell = resolveShell()
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") env[k] = v
  }
  env.TERM = "xterm-256color"
  env.COLORTERM = "truecolor"

  try {
    const pty = await import("node-pty")
    const spawnFn = pty.spawn ?? pty.default?.spawn
    if (typeof spawnFn === "function") {
      const ptyProc = spawnFn(shell, [], {
        name: "xterm-256color",
        cols,
        rows,
        cwd,
        env,
      })
      return {
        write: (data) => ptyProc.write(data),
        resize: (c, r) => {
          try {
            ptyProc.resize(Math.max(2, c), Math.max(1, r))
          } catch {
            // ignore resize errors on closed pty
          }
        },
        kill: () => {
          try {
            ptyProc.kill()
          } catch {
            // ignore
          }
        },
        onData: (cb) => {
          ptyProc.onData(cb)
        },
        onExit: (cb) => {
          ptyProc.onExit((ev) => cb({ exitCode: ev.exitCode ?? 0 }))
        },
      }
    }
  } catch (err) {
    console.warn(
      "[terminal] node-pty unavailable, falling back to basic shell process:",
      err instanceof Error ? err.message : String(err)
    )
  }

  // Fallback when node-pty native addon isn't built in the current environment
  let child: ChildProcessWithoutNullStreams
  const pythonBin = fs.existsSync("/usr/bin/python3")
    ? "/usr/bin/python3"
    : fs.existsSync("/opt/homebrew/bin/python3")
      ? "/opt/homebrew/bin/python3"
      : null

  if (pythonBin) {
    child = spawn(
      pythonBin,
      [
        "-c",
        `import pty, os; pty.spawn(${JSON.stringify([shell])})`,
      ],
      { cwd, env }
    )
  } else {
    child = spawn(shell, ["-i"], { cwd, env })
  }

  return {
    write: (data) => {
      if (!child.killed && child.stdin.writable) {
        child.stdin.write(data)
      }
    },
    resize: () => {
      // No-op in basic fallback mode
    },
    kill: () => {
      try {
        child.kill("SIGTERM")
      } catch {
        // ignore
      }
    },
    onData: (cb) => {
      child.stdout.on("data", (chunk: Buffer) => cb(chunk.toString("utf-8")))
      child.stderr.on("data", (chunk: Buffer) => cb(chunk.toString("utf-8")))
    },
    onExit: (cb) => {
      child.on("exit", (code) => cb({ exitCode: code ?? 0 }))
    },
  }
}

const activeCleanups = new Set<() => void>()

export function closeAllTerminals(): void {
  for (const cleanup of [...activeCleanups]) {
    cleanup()
  }
  activeCleanups.clear()
}

function clampCols(cols: number): number {
  return Math.min(Math.max(Math.floor(cols), 2), 500)
}

function clampRows(rows: number): number {
  return Math.min(Math.max(Math.floor(rows), 1), 200)
}

export function attachTerminalWebSocket(ws: WebSocket, cwd: string): void {
  let proc: PtyProcessLike | null = null
  let closed = false
  let pendingResize: { cols: number; rows: number } | null = null

  const sendJson = (payload: Record<string, unknown>) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload))
    }
  }

  const cleanup = () => {
    if (closed) return
    closed = true
    activeCleanups.delete(cleanup)
    if (proc) {
      proc.kill()
      proc = null
    }
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
      ws.close()
    }
  }

  activeCleanups.add(cleanup)

  void spawnPtyOrFallback(cwd, 100, 28)
    .then((spawned) => {
      if (closed) {
        spawned.kill()
        return
      }
      proc = spawned
      if (pendingResize) {
        spawned.resize(pendingResize.cols, pendingResize.rows)
        pendingResize = null
      }
      sendJson({ type: "ready", cwd })

      spawned.onData((data) => {
        sendJson({ type: "output", data })
      })

      spawned.onExit(({ exitCode }) => {
        sendJson({ type: "exit", code: exitCode })
        cleanup()
      })
    })
    .catch((err) => {
      sendJson({
        type: "output",
        data: `\r\n\x1b[31mFailed to start terminal: ${err instanceof Error ? err.message : String(err)}\x1b[0m\r\n`,
      })
      cleanup()
    })

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf-8")) as TerminalClientMessage
      if (msg.type === "input" && typeof msg.data === "string") {
        proc?.write(msg.data)
      } else if (
        msg.type === "resize" &&
        typeof msg.cols === "number" &&
        typeof msg.rows === "number" &&
        Number.isFinite(msg.cols) &&
        Number.isFinite(msg.rows)
      ) {
        const cols = clampCols(msg.cols)
        const rows = clampRows(msg.rows)
        if (proc) {
          proc.resize(cols, rows)
        } else {
          pendingResize = { cols, rows }
        }
      }
    } catch {
      // ignore malformed frames
    }
  })

  ws.on("close", cleanup)
  ws.on("error", cleanup)
}
