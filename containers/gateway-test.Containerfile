ARG NODE_IMAGE=docker.io/library/node:22-bookworm-slim
FROM ${NODE_IMAGE}

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json /app/
COPY node_modules /app/node_modules
COPY src/agent_gateway /app/src/agent_gateway
COPY tests/acceptance /app/tests/acceptance
COPY tests/integration /app/tests/integration
COPY containers/gateway/gateway-healthcheck /app/bin/gateway-healthcheck
COPY scripts/validate-stage1-contracts.sh /app/bin/gateway-contracts

RUN chmod 0755 /app/bin/gateway-healthcheck /app/bin/gateway-contracts

EXPOSE 8080

CMD ["node", "/app/src/agent_gateway/index.mjs"]
