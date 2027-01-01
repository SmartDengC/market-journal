FROM node:22-slim AS builder

ARG NPM_REGISTRY=https://registry.npmmirror.com

# --max-old-space-size
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# 2 GiB~4 GiB 云主机构建会被 8G heap 直接 OOM（exit 137）。
ENV NODE_OPTIONS=--max-old-space-size=1536
ENV npm_config_workspace_concurrency=1
# 覆盖仓库内 .npmrc 的官方源，并让 Corepack 也走同一镜像源下载 pnpm。
ENV npm_config_registry=$NPM_REGISTRY
ENV COREPACK_NPM_REGISTRY=$NPM_REGISTRY
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV TZ=Asia/Shanghai
ENV CI=true

RUN corepack enable

WORKDIR /app

# 1. 先只复制依赖清单与极少变动的共享 workspace 包；
#    日常修改 apps/web-antd 业务代码时，整个依赖安装层会直接命中 Docker 缓存。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .browserslistrc ./
COPY internal ./internal
COPY packages ./packages
COPY scripts/turbo-run/package.json ./scripts/turbo-run/package.json
COPY scripts/vsh/package.json ./scripts/vsh/package.json
COPY apps/web-antd/package.json ./apps/web-antd/package.json

# 2. 安装构建 web-antd 所需的 workspace 依赖，并只编译 vite build 必需的 3 个内部 stub。
#    workspaceConcurrency 只能写在 pnpm-workspace.yaml；保留子进程并发为 1 防 OOM，放开网络并发加速下载。
#    Corepack 拼接 URL 时不会去除尾部斜杠（会导致 //pnpm/11.16.0 返回 404），这里统一去尾斜杠。
RUN REGISTRY="${NPM_REGISTRY%/}" \
    && export COREPACK_NPM_REGISTRY="$REGISTRY" npm_config_registry="$REGISTRY" \
    && printf 'registry=%s\n' "$REGISTRY" > .npmrc \
    && printf '\nworkspaceConcurrency: 1\n' >> pnpm-workspace.yaml \
    && node -e 'const fs=require("node:fs");const pkg=JSON.parse(fs.readFileSync("package.json","utf8"));pkg.scripts.postinstall="corepack pnpm --filter @vben/node-utils --filter @vben-core/shared --filter @vben/vite-config run stub";fs.writeFileSync("package.json",JSON.stringify(pkg,null,2)+"\n");' \
    && pnpm config set registry "$REGISTRY" \
    && pnpm config set fetch-retries 5 \
    && pnpm config set fetch-retry-factor 2 \
    && pnpm config set fetch-retry-mintimeout 10000 \
    && pnpm config set fetch-retry-maxtimeout 120000 \
    && pnpm config set fetch-timeout 300000 \
    && pnpm config set network-concurrency 8 \
    && pnpm config set child-concurrency 1 \
    && pnpm install --frozen-lockfile \
      --filter . \
      --filter '@vben/web-antd...' \
      --filter '@vben/tailwind-config...' \
      --filter '@vben/tsconfig...' \
      --filter '@vben/vite-config...'

# 3. 最后复制经常变动的业务应用源码并打包
COPY apps/web-antd ./apps/web-antd
RUN COREPACK_NPM_REGISTRY="${NPM_REGISTRY%/}" pnpm run build

RUN echo "Builder Success 🎉"

FROM nginx:stable-alpine AS production

# 配置 nginx
RUN echo "types { application/javascript js mjs; }" > /etc/nginx/conf.d/mjs.conf \
    && rm -rf /etc/nginx/conf.d/default.conf

# 复制构建产物
COPY --from=builder /app/apps/web-antd/dist /usr/share/nginx/html

# 直接从构建上下文复制 nginx 配置，只改 nginx.conf 时无需重跑前端构建
COPY scripts/deploy/nginx.conf /etc/nginx/nginx.conf

EXPOSE 8080

# 启动 nginx
CMD ["nginx", "-g", "daemon off;"]
