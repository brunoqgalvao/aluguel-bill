FROM node:22-slim AS build

RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# Copy workspace root files needed for pnpm install
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json ./
COPY packages/backend/package.json packages/backend/

# Install all deps (need devDeps for tsc)
RUN pnpm install --frozen-lockfile --filter backend

# Copy backend source
COPY packages/backend/src packages/backend/src
COPY packages/backend/tsconfig.json packages/backend/

# Build
RUN pnpm --filter backend build

# --- Production ---
FROM node:22-slim

RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/backend/package.json packages/backend/

# Prod deps only
RUN pnpm install --frozen-lockfile --filter backend --prod

# Compiled output
COPY --from=build /app/packages/backend/dist packages/backend/dist

# Runtime assets (flows JSON, logos for profile script)
COPY packages/backend/whatsapp_flows packages/backend/whatsapp_flows
COPY packages/backend/src/content packages/backend/src/content

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

WORKDIR /app/packages/backend
CMD ["node", "dist/index.js"]
