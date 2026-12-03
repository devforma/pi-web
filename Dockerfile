# Stage 1: Build frontend (Vite) and backend (TypeScript)
FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Build tools needed for native modules such as node-pty
RUN sed -i 's/deb\.debian\.org/mirrors.tuna.tsinghua.edu.cn/g' /etc/apt/sources.list.d/debian.sources \
  && apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
  npm_config_disturl=https://npmmirror.com/mirrors/node npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

# Stage 2: Runtime image for K8s Pod
FROM node:22-bookworm-slim AS runtime

RUN sed -i 's/deb\.debian\.org/mirrors.tuna.tsinghua.edu.cn/g' /etc/apt/sources.list.d/debian.sources \
  && apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
    jq \
    procps \
    python3 \
    ripgrep \
    tree \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

RUN mkdir -p /workspace /var/lib/pi-web

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    WORKSPACE_DIR=/workspace \
    DATA_DIR=/var/lib/pi-web \
    SHELL=/bin/bash

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "/app/dist-server/server/index.js"]
