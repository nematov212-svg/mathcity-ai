# ==============================================================================
# MathCity AI — Production Multi-Stage Dockerfile (Node.js + TypeScript)
# ==============================================================================

# STAGE 1: Build
FROM node:20-alpine AS builder

WORKDIR /app

# Ensure OpenSSL 3 is available so Prisma generates linux-musl-openssl-3.0.x cleanly
RUN apk add --no-cache openssl

# Install build dependencies
COPY package*.json ./
COPY tsconfig.json ./
COPY prisma ./prisma/

RUN npm ci

# Copy source code and build
COPY src ./src
COPY public ./public
COPY data ./data
COPY seed ./seed
RUN npx prisma generate
RUN npm run build


# STAGE 2: Production Runner
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

# Install OpenSSL 3 for Prisma Client & migrations on Alpine
RUN apk add --no-cache openssl

# Security: Create non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Copy dependencies and compiled output from builder
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci --only=production && npx prisma generate

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY --from=builder /app/data ./data
COPY --from=builder /app/seed ./seed
COPY --from=builder /app/src/data ./dist/data

# Ensure uploads directory exists and set user permissions
RUN mkdir -p /app/uploads && chown -R appuser:appgroup /app
USER appuser

# Health probe check
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:4000/health/live || exit 1

CMD ["node", "dist/server.js"]
