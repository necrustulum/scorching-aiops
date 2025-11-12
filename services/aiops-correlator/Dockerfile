FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY main.go .
RUN CGO_ENABLED=0 go build -o correlator main.go

FROM scratch
COPY --from=builder /app/correlator /correlator
EXPOSE 8080
ENTRYPOINT ["/correlator"]
