import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = process.cwd();
const dockerfile = readFileSync(resolve(root, 'scripts/deploy/Dockerfile'), 'utf8');
const nginxConfig = readFileSync(resolve(root, 'scripts/deploy/nginx.conf'), 'utf8');
const mainEntry = readFileSync(resolve(root, 'apps/web-antd/src/main.ts'), 'utf8');
const compose = readFileSync(resolve(root, '../compose.yaml'), 'utf8');

describe('frontend server deployment configuration', () => {
  it('builds the web-antd application and serves its dist output', () => {
    expect(dockerfile).not.toContain('--mount=type=cache');
    expect(dockerfile).toContain('corepack enable');
    expect(dockerfile).not.toContain('npm i -g corepack');
    expect(dockerfile).toContain('COREPACK_NPM_REGISTRY=$NPM_REGISTRY');
    expect(dockerfile).toContain('REGISTRY="${NPM_REGISTRY%/}"');
    expect(dockerfile).toContain('npm_config_registry=$NPM_REGISTRY');
    expect(dockerfile).toContain('fetch-retries 5');
    expect(dockerfile).toContain('fetch-timeout 300000');
    expect(dockerfile).toContain('NODE_OPTIONS=--max-old-space-size=1536');
    expect(dockerfile).toContain('network-concurrency 8');
    expect(dockerfile).toContain('child-concurrency 1');
    expect(dockerfile).toContain('npm_config_workspace_concurrency=1');
    expect(dockerfile).toContain('workspaceConcurrency: 1');
    expect(dockerfile).toContain("COPY apps/web-antd ./apps/web-antd");
    expect(dockerfile).toContain('RUN COREPACK_NPM_REGISTRY="${NPM_REGISTRY%/}" pnpm run build');
    expect(dockerfile).toContain(
      'COPY --from=builder /app/apps/web-antd/dist /usr/share/nginx/html',
    );
    expect(dockerfile).not.toContain('/app/playground/dist');
    expect(dockerfile).not.toContain('SINA_RELAY');
    expect(dockerfile).toContain('EXPOSE 8080');
    expect(dockerfile).not.toContain('EXPOSE 8080 8081');
  });

  it('proxies API requests to the compose api service over HTTP', () => {
    expect(nginxConfig).toContain('proxy_pass http://api:8000;');
    expect(nginxConfig).toContain('rewrite ^/api/health/live$ /health/live break;');
    expect(nginxConfig).toContain('proxy_set_header Cookie $http_cookie;');
    expect(nginxConfig).toContain('proxy_set_header X-Forwarded-Proto $scheme;');
    expect(nginxConfig).toContain('proxy_set_header X-Request-ID $http_x_request_id;');
    expect(nginxConfig).toContain('proxy_read_timeout 120s;');
    expect(nginxConfig).toContain('proxy_read_timeout 300s;');
    expect(nginxConfig).toContain('proxy_request_buffering off;');
    expect(nginxConfig).not.toContain('proxy_ssl_server_name');
    expect(nginxConfig).not.toContain('__BACKEND_API_HOST__');
    expect(nginxConfig).not.toContain('sina-quotes');
    expect(nginxConfig).not.toContain('listen 8081;');
  });

  it('keeps the entrypoint fresh and never falls back to HTML for hashed assets', () => {
    expect(nginxConfig).toContain('location = /index.html');
    expect(nginxConfig).toContain('Cache-Control "no-store, no-cache, must-revalidate"');
    expect(nginxConfig).toContain('location ~* ^/(?:js|jse|css)/');
    expect(nginxConfig).toContain('try_files $uri =404;');
    expect(nginxConfig).toContain('Cache-Control "public, max-age=31536000, immutable"');
  });

  it('reloads once when a deployed chunk hash is stale', () => {
    expect(mainEntry).toContain('vite:preloadError');
    expect(mainEntry).toContain('market-diary:asset-reload');
  });

  it('exposes the frontend on host port 8090 next to the api service', () => {
    expect(compose).toContain('name: market-journal');
    expect(compose).toContain('container_name: market-journal-frontend');
    expect(compose).toContain('container_name: market-journal-api');
    expect(compose).toContain('dockerfile: scripts/deploy/Dockerfile');
    expect(compose).toContain('NPM_REGISTRY: ${NPM_REGISTRY:-https://registry.npmmirror.com}');
    expect(compose).toContain('"${FRONTEND_PORT:-8090}:8080"');
    expect(compose).toContain('http://127.0.0.1:8080/');
    expect(compose).not.toContain('SINA_RELAY');
    expect(compose).not.toContain('8091');
    expect(compose).not.toContain('caddy');
  });
});
