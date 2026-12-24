# syntax=docker/dockerfile:1

# ---- Stage 1: cài toàn bộ dependency (kể cả dev) để build ----
# $BUILDPLATFORM: luôn chạy trên kiến trúc của máy build (không giả lập ARM), vì kết quả là JS thuần.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

# ---- Stage 2: chỉ dependency production ----
FROM --platform=$BUILDPLATFORM node:22-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# ---- Stage 3: distroless – chỉ có Node, không shell, không npm (npm kéo theo nhiều lỗ hổng mà app không dùng) ----
FROM gcr.io/distroless/nodejs22-debian13:nonroot AS runtime
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
EXPOSE 3000 9464
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["/nodejs/bin/node", "dist/healthcheck.js"]
# ENTRYPOINT của image đã là node.
CMD ["dist/index.js"]
