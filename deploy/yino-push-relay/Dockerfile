FROM rust:1.98-alpine AS builder
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p yino-push-relay

FROM alpine:3.21
RUN adduser -D -H yino
USER yino
COPY --from=builder /src/target/release/yino-push-relay /usr/local/bin/yino-push-relay
EXPOSE 8444
ENTRYPOINT ["yino-push-relay"]
CMD ["--bind", "0.0.0.0:8444"]
