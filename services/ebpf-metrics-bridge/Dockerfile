FROM golang:1.25.4 AS builder

WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o ebpf-metrics-bridge main.go

FROM gcr.io/distroless/base-debian12
WORKDIR /app
COPY --from=builder /app/ebpf-metrics-bridge /app/ebpf-metrics-bridge

USER nonroot:nonroot
ENTRYPOINT ["/app/ebpf-metrics-bridge"]
