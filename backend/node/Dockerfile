FROM node:24-bookworm-slim AS console
WORKDIR /console
COPY frontend/admin/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/admin/index.html frontend/admin/vite.config.js ./
COPY frontend/admin/src ./src
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8001
WORKDIR /app/backend/node
COPY backend/node/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY backend/node/src ./src
COPY backend/node/migrations ./migrations
COPY --from=console /console/dist /app/frontend/admin/dist
USER node
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "src/server.js"]
