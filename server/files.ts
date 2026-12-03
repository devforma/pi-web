import fs from "node:fs"
import fsp from "node:fs/promises"
import path from "node:path"
import type { IncomingMessage, ServerResponse } from "node:http"
import type {
  FileContentResponse,
  FilePreviewKind,
  FileTreeEntry,
} from "../shared/types.js"

const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024 // 1 MB
const MAX_MARKDOWN_PREVIEW_BYTES = 2 * 1024 * 1024 // 2 MB
const MAX_DIRECTORY_ENTRIES = 2000
const STAT_CONCURRENCY = 32

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIdx = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

const IMAGE_MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
}

const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx", ".markdown", ".mkd"])

const LANGUAGE_MAP: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".json": "json",
  ".jsonc": "json",
  ".jsonl": "json",
  ".py": "python",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "ini",
  ".ini": "ini",
  ".xml": "xml",
  ".html": "html",
  ".htm": "html",
  ".css": "css",
  ".scss": "scss",
  ".less": "less",
  ".sql": "sql",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".kt": "kotlin",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".hpp": "cpp",
  ".cs": "csharp",
  ".rb": "ruby",
  ".php": "php",
  ".r": "r",
  ".swift": "swift",
  ".dockerfile": "dockerfile",
  ".md": "markdown",
  ".mdx": "markdown",
  ".markdown": "markdown",
  ".csv": "plaintext",
  ".tsv": "plaintext",
  ".txt": "plaintext",
  ".log": "plaintext",
  ".env": "bash",
  ".conf": "ini",
  ".cfg": "ini",
  ".graphql": "graphql",
  ".gql": "graphql",
  ".lua": "lua",
  ".diff": "diff",
  ".patch": "diff",
}

export function getPreviewKind(filename: string): FilePreviewKind {
  const ext = path.extname(filename).toLowerCase()
  if (ext in IMAGE_MIME_MAP) return "image"
  if (MARKDOWN_EXTENSIONS.has(ext)) return "markdown"
  return "text"
}

export function getLanguageForFile(filename: string): string {
  const lower = filename.toLowerCase()
  if (lower === "dockerfile") return "dockerfile"
  if (lower === "makefile") return "makefile"
  const ext = path.extname(lower)
  return LANGUAGE_MAP[ext] ?? "plaintext"
}

export function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase()
  if (ext in IMAGE_MIME_MAP) return IMAGE_MIME_MAP[ext]
  if (MARKDOWN_EXTENSIONS.has(ext)) return "text/markdown; charset=utf-8"
  if (ext === ".json") return "application/json; charset=utf-8"
  if (ext === ".html" || ext === ".htm") return "text/html; charset=utf-8"
  if (ext === ".css") return "text/css; charset=utf-8"
  if (ext === ".js" || ext === ".mjs") return "text/javascript; charset=utf-8"
  if (ext === ".pdf") return "application/pdf"
  return "application/octet-stream"
}

function isLikelyBinary(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 8192)
  let suspicious = 0
  for (let i = 0; i < checkLen; i++) {
    const byte = buf[i]
    if (byte === 0) return true
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspicious++
    }
  }
  return checkLen > 0 && suspicious / checkLen > 0.3
}

function isOutsideBase(base: string, target: string): boolean {
  const rel = path.relative(base, target)
  return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)
}

export class WorkspaceFilesService {
  private readonly workspaceDir: string
  private workspaceRealPath: string

  constructor(workspaceDir: string) {
    this.workspaceDir = path.resolve(workspaceDir)
    this.workspaceRealPath = this.workspaceDir
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.workspaceDir, { recursive: true })
    this.workspaceRealPath = await fsp.realpath(this.workspaceDir)
  }

  getRootDir(): string {
    return this.workspaceRealPath
  }

  async resolveSafePath(relPath: string): Promise<{ absPath: string; relPath: string }> {
    const cleaned = (relPath ?? "").replace(/^[/\\]+/, "")
    const candidate = path.resolve(this.workspaceRealPath, cleaned)
    if (isOutsideBase(this.workspaceRealPath, candidate)) {
      throw new Error("Path escapes workspace directory")
    }

    const real = await fsp.realpath(candidate)
    if (isOutsideBase(this.workspaceRealPath, real)) {
      throw new Error("Symlink escapes workspace directory")
    }

    const realRel = path.relative(this.workspaceRealPath, real)
    return {
      absPath: real,
      relPath: realRel.split(path.sep).join("/"),
    }
  }

  async listDirectory(
    relPath = "",
    showHidden = true
  ): Promise<{ path: string; entries: FileTreeEntry[] }> {
    const { absPath, relPath: normalizedRel } = await this.resolveSafePath(relPath)
    const dirEntries = await fsp.readdir(absPath, { withFileTypes: true })
    const visibleEntries = dirEntries
      .filter((d) => showHidden || !d.name.startsWith("."))
      .slice(0, MAX_DIRECTORY_ENTRIES)

    const items: FileTreeEntry[] = []
    const toStat: Array<{ dirent: fs.Dirent; entryRel: string }> = []

    for (const dirent of visibleEntries) {
      const entryRel = normalizedRel ? `${normalizedRel}/${dirent.name}` : dirent.name

      // Avoid extra stat() syscalls for plain non-symlink directories
      if (dirent.isDirectory()) {
        items.push({
          name: dirent.name,
          path: entryRel,
          type: "directory",
          size: 0,
          mtime: 0,
          extension: "",
        })
      } else {
        toStat.push({ dirent, entryRel })
      }
    }

    const statted = await mapWithConcurrency(
      toStat,
      STAT_CONCURRENCY,
      async ({ dirent, entryRel }): Promise<FileTreeEntry | null> => {
        const entryAbs = path.join(absPath, dirent.name)
        const stat = await fsp.stat(entryAbs).catch(() => null)
        if (!stat) return null
        const isDir = stat.isDirectory()
        const ext = isDir ? "" : path.extname(dirent.name).toLowerCase()
        return {
          name: dirent.name,
          path: entryRel,
          type: isDir ? "directory" : "file",
          size: isDir ? 0 : stat.size,
          mtime: stat.mtimeMs,
          extension: ext,
          previewKind: isDir ? undefined : getPreviewKind(dirent.name),
        }
      }
    )

    for (const item of statted) {
      if (item) items.push(item)
    }

    items.sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    })

    return { path: normalizedRel, entries: items }
  }

  async searchFiles(
    query: string,
    maxResults = 200,
    signal?: AbortSignal
  ): Promise<FileTreeEntry[]> {
    const q = query.trim().toLowerCase()
    if (!q || signal?.aborted) return []

    const results: FileTreeEntry[] = []
    const ignoredDirs = new Set([
      "node_modules",
      ".git",
      ".next",
      "dist",
      "dist-server",
      "__pycache__",
      ".venv",
    ])

    const walk = async (dirAbs: string, dirRel: string, depth: number): Promise<void> => {
      if (depth > 7 || results.length >= maxResults || signal?.aborted) return
      let entries: fs.Dirent[]
      try {
        entries = await fsp.readdir(dirAbs, { withFileTypes: true })
      } catch {
        return
      }

      const subdirs: Array<{ abs: string; rel: string }> = []
      const matchedFiles: Array<{ name: string; rel: string; abs: string }> = []

      for (const dirent of entries) {
        if (results.length + matchedFiles.length >= maxResults || signal?.aborted) break
        const entryRel = dirRel ? `${dirRel}/${dirent.name}` : dirent.name
        const entryAbs = path.join(dirAbs, dirent.name)

        if (dirent.isDirectory()) {
          if (ignoredDirs.has(dirent.name)) continue
          if (entryRel.toLowerCase().includes(q)) {
            results.push({
              name: dirent.name,
              path: entryRel,
              type: "directory",
              size: 0,
              mtime: 0,
              extension: "",
            })
          }
          subdirs.push({ abs: entryAbs, rel: entryRel })
        } else if (dirent.isFile() && entryRel.toLowerCase().includes(q)) {
          matchedFiles.push({ name: dirent.name, rel: entryRel, abs: entryAbs })
        }
      }

      if (matchedFiles.length > 0 && !signal?.aborted) {
        const statted = await mapWithConcurrency(
          matchedFiles,
          STAT_CONCURRENCY,
          async (file) => {
            const stat = await fsp.stat(file.abs).catch(() => null)
            return {
              name: file.name,
              path: file.rel,
              type: "file" as const,
              size: stat?.size ?? 0,
              mtime: stat?.mtimeMs ?? 0,
              extension: path.extname(file.name).toLowerCase(),
              previewKind: getPreviewKind(file.name),
            }
          }
        )
        for (const item of statted) {
          if (results.length >= maxResults) break
          results.push(item)
        }
      }

      if (subdirs.length > 0 && results.length < maxResults && !signal?.aborted) {
        await mapWithConcurrency(subdirs, 8, (sub) =>
          walk(sub.abs, sub.rel, depth + 1)
        )
      }
    }

    await walk(this.workspaceRealPath, "", 0)
    return results
  }

  async readFilePreview(relPath: string): Promise<FileContentResponse> {
    const { absPath, relPath: normalizedRel } = await this.resolveSafePath(relPath)
    const stat = await fsp.stat(absPath)
    if (!stat.isFile()) {
      throw new Error("Target path is not a file")
    }

    const name = path.basename(absPath)
    const ext = path.extname(name).toLowerCase()
    const mimeType = getMimeType(name)
    const language = getLanguageForFile(name)

    if (ext in IMAGE_MIME_MAP) {
      return {
        path: normalizedRel,
        name,
        size: stat.size,
        mtime: stat.mtimeMs,
        previewKind: "image",
        mimeType,
        language: "plaintext",
      }
    }

    const isMarkdown = MARKDOWN_EXTENSIONS.has(ext)
    const maxBytes = isMarkdown ? MAX_MARKDOWN_PREVIEW_BYTES : MAX_TEXT_PREVIEW_BYTES
    const readBytes = Math.min(stat.size, maxBytes)
    const handle = await fsp.open(absPath, "r")
    try {
      const buffer = Buffer.alloc(readBytes)
      const { bytesRead } = await handle.read(buffer, 0, readBytes, 0)
      const slice = buffer.subarray(0, bytesRead)

      if (!isMarkdown && isLikelyBinary(slice)) {
        return {
          path: normalizedRel,
          name,
          size: stat.size,
          mtime: stat.mtimeMs,
          previewKind: "binary",
          mimeType,
          language: "plaintext",
        }
      }

      const content = slice.toString("utf-8")
      const lineCount = content.length === 0 ? 0 : content.split("\n").length

      return {
        path: normalizedRel,
        name,
        size: stat.size,
        mtime: stat.mtimeMs,
        previewKind: isMarkdown ? "markdown" : "text",
        mimeType: isMarkdown ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8",
        language,
        content,
        truncated: stat.size > maxBytes,
        lineCount,
      }
    } finally {
      await handle.close()
    }
  }

  async streamRawFile(
    relPath: string,
    _req: IncomingMessage,
    res: ServerResponse,
    download = false
  ): Promise<void> {
    const { absPath } = await this.resolveSafePath(relPath)
    const stat = await fsp.stat(absPath)
    if (!stat.isFile()) {
      res.writeHead(400, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "Target is not a file" }))
      return
    }

    const filename = path.basename(absPath)
    const mimeType = getMimeType(filename)
    const headers: Record<string, string | number> = {
      "Content-Type": mimeType,
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    }
    if (download) {
      const asciiFallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
      headers["Content-Disposition"] =
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    } else if (mimeType === "image/svg+xml") {
      headers["Content-Security-Policy"] = "sandbox"
    }

    res.writeHead(200, headers)
    const stream = fs.createReadStream(absPath)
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
  }
}
