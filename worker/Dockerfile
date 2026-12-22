# syntax=docker/dockerfile:1

# ---- Stage 1: build binary tĩnh ----
# Go cross-compile được: chạy trên kiến trúc máy build, xuất binary cho TARGETOS/TARGETARCH.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/worker ./cmd/worker

# ---- Stage 2: distroless – không shell, không package manager, chạy user nonroot ----
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/worker /worker
USER nonroot:nonroot
EXPOSE 8081
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["/worker", "-healthcheck"]
ENTRYPOINT ["/worker"]
