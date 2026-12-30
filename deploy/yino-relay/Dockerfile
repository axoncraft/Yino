FROM rust:1.98-alpine AS builder
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p yino-relay

FROM alpine:3.21
RUN adduser -D -H yino
USER yino
COPY --from=builder /src/target/release/yino-relay /usr/local/bin/yino-relay
EXPOSE 8443 3478/udp
ENTRYPOINT ["yino-relay"]
CMD ["--bind", "0.0.0.0:8443", "--udp-reflect-bind", "0.0.0.0:3478"]
