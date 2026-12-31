# StockPilot AI — tiny keyless app, no build step, no native deps.
FROM node:22-alpine AS base
WORKDIR /app

# Production dependencies only (express + compression)
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

# App code
COPY server.js ./
COPY lib ./lib
COPY shared ./shared
COPY public ./public

# Non-root user
RUN addgroup -S app && adduser -S app -G app
USER app

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server.js"]
