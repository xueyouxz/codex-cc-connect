ARG NODE_IMAGE=docker.io/library/node:22-bookworm-slim
FROM ${NODE_IMAGE}

WORKDIR /app

COPY stage0-probe/server.mjs /app/server.mjs
COPY stage0-probe/gateway-healthcheck /app/bin/gateway-healthcheck

RUN chmod 0755 /app/bin/gateway-healthcheck

EXPOSE 8080

CMD ["node", "/app/server.mjs"]
