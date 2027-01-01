FROM node:22-slim AS builder

ARG NPM_REGISTRY=https://registry.npmjs.org/

# --max-old-space-size
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# 2 GiB 云主机构建会被 8G heap 直接 OOM（exit 137）。
ENV NODE_OPTIONS=--max-old-space-size=1536
ENV npm_config_workspace_concurrency=1
ENV TZ=Asia/Shanghai
ENV CI=true

RUN npm i -g corepack

WORKDIR /app

# copy package.json and pnpm-lock.yaml to workspace
COPY . /app

# 安装依赖。workspaceConcurrency 只能写在 pnpm-workspace.yaml，
# 不能放进全局 config.yaml，也不能当 `pnpm install` 的 CLI 参数。
RUN printf '\nworkspaceConcurrency: 1\n' >> pnpm-workspace.yaml \
    && pnpm config set registry "$NPM_REGISTRY" \
    && pnpm config set fetch-retries 5 \
    && pnpm config set fetch-retry-factor 2 \
    && pnpm config set fetch-retry-mintimeout 10000 \
    && pnpm config set fetch-retry-maxtimeout 120000 \
    && pnpm config set fetch-timeout 300000 \
    && pnpm config set network-concurrency 1 \
    && pnpm config set child-concurrency 1 \
    && pnpm install --frozen-lockfile
RUN pnpm run build

RUN echo "Builder Success 🎉"

FROM nginx:stable-alpine AS production

# 配置 nginx
RUN echo "types { application/javascript js mjs; }" > /etc/nginx/conf.d/mjs.conf \
    && rm -rf /etc/nginx/conf.d/default.conf

# 复制构建产物
COPY --from=builder /app/apps/web-antd/dist /usr/share/nginx/html

# 复制 nginx 配置
COPY --from=builder /app/scripts/deploy/nginx.conf /etc/nginx/nginx.conf

EXPOSE 8080

# 启动 nginx
CMD ["nginx", "-g", "daemon off;"]
