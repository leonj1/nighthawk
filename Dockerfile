FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8080 \
    NIGHTHAWK_DATA_DIR=/app/data

RUN apk add --no-cache su-exec \
    && addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

COPY --chown=nextjs:nodejs scripts/backup.mjs ./scripts/backup.mjs
COPY --chown=nextjs:nodejs scripts/data-directory.mjs ./scripts/data-directory.mjs
COPY scripts/entrypoint.sh /usr/local/bin/nighthawk-entrypoint.sh

RUN chmod 755 /usr/local/bin/nighthawk-entrypoint.sh \
    && mkdir -p /app/data && chown nextjs:nodejs /app/data

# The entrypoint starts as root to provision the mounted volume, then drops
# privileges to nextjs before exec'ing the monitor.
USER root
ENTRYPOINT ["/usr/local/bin/nighthawk-entrypoint.sh"]
EXPOSE 8080

CMD ["node", "server.js"]
