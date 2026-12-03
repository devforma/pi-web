# Pi Web Agent

基于 `@earendil-works/pi-durable` + React + Vite + shadcn/ui（及 `@ai-elements` 组件）构建的容器化 Web Agent 环境，面向本地容器与 Kubernetes Pod + Ingress 子路径访问场景。

## 核心能力

- **Durable Agent（`@earendil-works/pi-durable`）**：基于 SQLite 持久化多会话与任务状态，内置 `read`、`write`、`edit`、`bash` 工作区工具；支持 SSE 增量实时流、思维链（Reasoning）、工具调用实时进度、中止（Abort）、运行中排队追问 / 插队引导（Follow-up / Steer）、上下文压缩（Compact）与重置（Reset）。
- **大模型热配置弹窗**：点击聊天输入框左下角「配置模型」按钮即可动态配置 `Endpoint`、`API Key`、`Model Name`、协议类型（`openai-completions` / `openai-responses` / `anthropic-messages`）、思考等级、上下文窗口与附加系统提示词，持久化到独立 `DATA_DIR` 并即时热生效，同时支持环境变量预置。
- **三栏可拖拽工作台**：
  - **左侧 · 会话列表**：支持多会话新建、切换、实时运行状态指示与防误触删除。
  - **中间 · Agent Chat（主区域）**：基于 `@ai-elements` 与 `Trace` 组件展示流式回复、思考过程与工具调用输出，支持点击相对路径直接预览文件、Token 用量统计与历史分页加载。
  - **右侧 · 文件与终端（可折叠保活，Tab 切换）**：
    - **文件**：目录树（懒加载、防抖搜索、隐藏文件切换）与多标签文件预览器（Shiki 语法高亮与行号、Markdown 渲染/源码切换与相对图片预览、图像缩放与下载）。
    - **终端**：多标签交互式终端（`xterm.js` + `node-pty`），支持新建、清屏、重启，折叠右侧栏时保持后台进程不断开。
- **K8s Ingress 子路径兼容**：前端构建使用相对路径并内置尾斜杠规范化，在 `https://<host>/env/<uuid>`（配合 Ingress Rewrite）下静态资源、REST API、SSE 与终端 WebSocket 均可正常工作。

## 项目结构

```text
server/          # Node.js HTTP / SSE / WebSocket 服务端（Agent、配置、文件、PTY 终端）
shared/          # 前后端共享的 TypeScript 类型定义
src/
  components/
    chat/        # 会话侧栏、ChatPanel、useAgentSession Hook、助手消息与工具 Trace
    workspace/   # 文件树、文件预览器（懒加载）、多标签终端（懒加载）
    settings/    # 大模型配置弹窗
    ai-elements/ # 聊天与代码展示基础组件
    ui/          # shadcn/ui 基础组件
  lib/           # API 客户端与路径解析工具
```

## 本地开发

要求 Node.js >= 22.19.0（`pi-durable` 使用 Node 内置 `node:sqlite`）。

```bash
npm install
# 同时启动后端 (3000) 与 Vite 前端 (5173)
WORKSPACE_DIR=/path/to/your/data npm run dev
```

常用校验与构建命令：

```bash
npm run typecheck
npm run lint
npm run build
```

## 构建镜像与运行

支持 `docker` 或 macOS `container` CLI（`Dockerfile` 采用多阶段构建，自动剥离前端构建依赖，并使用清华 apt 源与 npmmirror 加速）：

```bash
# 构建镜像（macOS 上可将 docker 替换为 container）
docker build -t pi-web:latest .

# 启动容器
docker run --rm -p 3000:3000 \
  -v /path/to/mounted-data:/workspace \
  pi-web:latest
```

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP / WebSocket 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `WORKSPACE_DIR` | 当前工作目录（容器内 `/workspace`） | 挂载的外部工作目录 |
| `DATA_DIR` | 系统临时目录（容器内 `/var/lib/pi-web`） | SQLite 会话库与模型配置目录（不污染工作目录） |
| `LLM_ENDPOINT` | 空 | 预置大模型 Endpoint（Base URL） |
| `LLM_API_KEY` | 空 | 预置 API Key |
| `LLM_MODEL` | 空 | 预置 Model Name |
| `LLM_API_TYPE` | `openai-completions` | 协议：`openai-completions` / `openai-responses` / `anthropic-messages` |
| `LLM_THINKING_LEVEL` | `high` | 默认思考等级：`off` / `minimal` / `low` / `medium` / `high` |
| `LLM_REASONING` | 随 `LLM_THINKING_LEVEL` | 是否开启推理模式（`true` / `false`） |
| `LLM_CONTEXT_WINDOW` | `1000000` | 模型上下文窗口大小 |
| `LLM_MAX_TOKENS` | `16384` | 单次最大输出 Token 数 |
| `LLM_SYSTEM_PROMPT` | 空 | 可选附加系统提示词 |

## Kubernetes Ingress 参考

若通过 Nginx Ingress 暴露为 `/env/<uuid>` 并重写为 Pod 内根路径 `/`：

```yaml
metadata:
  annotations:
    nginx.ingress.kubernetes.io/rewrite-target: /$2
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-buffering: "off"
spec:
  rules:
    - http:
        paths:
          - path: /env/01a23a6f-0f60-702a-9cb7-faca3ea6f2b6(/|$)(.*)
            pathType: ImplementationSpecific
            backend:
              service:
                name: pi-agent-svc
                port:
                  number: 3000
```
