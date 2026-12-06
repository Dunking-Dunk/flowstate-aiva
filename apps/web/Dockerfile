# Flowstate AIVA web app. Build context is the REPO ROOT (see docker-compose.yml).
# Starts with NO keys and NO .env.
FROM node:22-alpine AS deps
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY apps/web ./
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    PACKS_DIR=/app/packs \
    TENANT_CONFIG=/app/tenant.config.json \
    DATA_DIR=/app/data \
    MIGRATIONS_DIR=/app/db/migrations
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Pack data and tenant config live at the repo root and are read from disk at runtime.
COPY packs ./packs
COPY tenant.config.json ./tenant.config.json
# The database tables (plain SQL, applied at start-up when DATABASE_URL is set).
COPY db ./db
RUN mkdir -p data
EXPOSE 3000
CMD ["node", "server.js"]
