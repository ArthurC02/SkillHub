# syntax=docker/dockerfile:1.7

FROM golang:1.27.5-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS build
WORKDIR /src
COPY apps/sandbox/go.mod apps/sandbox/go.sum ./apps/sandbox/
RUN --mount=type=cache,target=/go/pkg/mod \
    cd apps/sandbox && go mod download
COPY apps/sandbox ./apps/sandbox
ENV CGO_ENABLED=0 GOFLAGS=-trimpath
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    cd apps/sandbox && mkdir -p /out \
    && go build -ldflags="-s -w" -o /out/sandboxd ./cmd/sandboxd

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
COPY --from=build /out/sandboxd /usr/local/bin/sandboxd
ENTRYPOINT ["/usr/local/bin/sandboxd"]
