import path from "node:path";

import { DeliveryService } from "./delivery/deliveryService.mjs";
import { PostgresOutboxStore } from "./delivery/outboxStore.mjs";
import { PostgresInboundEventStore } from "./feishu/inboundEventStore.mjs";
import { PostgresJobStore } from "./jobs/jobStore.mjs";
import { RunManager } from "./jobs/runManager.mjs";
import { PostgresConversationStore } from "./processes/conversationStore.mjs";
import { ConversationProcessManager } from "./processes/conversationProcessManager.mjs";
import {
  loadProviderBridgeConfig,
  providerBridgeCodexArguments,
  startProviderBridge,
} from "./processes/providerBridge.mjs";
import { resolveCodexVersion } from "./processes/spawnCodex.mjs";
import { ProjectResolver } from "./projects/projectResolver.mjs";
import { PostgresProjectStore } from "./projects/projectStore.mjs";
import { TestDeliveryTransport, TestIngress } from "./testing/testIngress.mjs";
import { ConversationProvisioner } from "./users/conversationProvisioner.mjs";
import { PostgresUserStore } from "./users/userStore.mjs";

export async function createGatewayRuntime({ config, database, environment = process.env }) {
  const conversationStore = new PostgresConversationStore(database);
  const projectResolver = new ProjectResolver({
    projectsRoot: path.join(config.paths.scholarAioRoot, "projects"),
    store: new PostgresProjectStore(database),
  });
  const bridgeConfig = loadProviderBridgeConfig(environment);
  const bridge = bridgeConfig ? await startProviderBridge(bridgeConfig) : null;
  const processManager = new ConversationProcessManager({
    codexBin: config.paths.codexBin,
    codexVersion: await resolveCodexVersion(config.paths.codexBin),
    sourceEnvironment: environment,
    conversationStore,
    codexArguments: bridgeConfig
      ? providerBridgeCodexArguments(bridgeConfig.providerId, bridge.baseUrl)
      : [],
  });
  const provisioner = new ConversationProvisioner({
    userStore: new PostgresUserStore(database),
    projectResolver,
    conversationStore,
    processManager,
  });
  const runManager = new RunManager({
    provisioner,
    conversationStore,
    projectResolver,
    jobStore: new PostgresJobStore(database),
    processManager,
    maxConcurrentProcesses: config.limits.maxConcurrentCodexProcesses,
    maxQueuedJobs: config.limits.maxQueuedJobs,
    timeoutSeconds: config.limits.jobTimeoutSeconds,
  });
  const deliveryTransport = config.testIngressEnabled
    ? new TestDeliveryTransport()
    : unavailableSender();
  const delivery = new DeliveryService({
    outboxStore: new PostgresOutboxStore(database),
    sender: deliveryTransport,
  });
  delivery.attach(runManager);
  const testIngress = config.testIngressEnabled
    ? new TestIngress({
        runManager,
        deliveryTransport,
        inboundEventStore: new PostgresInboundEventStore(database),
      })
    : null;

  await runManager.recover();
  await delivery.recover();

  return Object.freeze({
    runManager,
    delivery,
    testIngress,
    async close() {
      await processManager.closeAll();
      await bridge?.close();
    },
  });
}

function unavailableSender() {
  return Object.freeze({
    async send() {
      throw Object.assign(new Error("DELIVERY_TRANSPORT_DISABLED"), {
        errorCode: "DELIVERY_TRANSPORT_DISABLED",
      });
    },
  });
}
