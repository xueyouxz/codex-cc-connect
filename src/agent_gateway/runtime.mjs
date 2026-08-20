import path from "node:path";

import { DeliveryService } from "./delivery/deliveryService.mjs";
import { PostgresOutboxStore } from "./delivery/outboxStore.mjs";
import { PostgresInboundEventStore } from "./persistence/inboundEventStore.mjs";
import { createFeishuRuntime } from "./integrations/lark/feishuRuntime.mjs";
import { DurableInboundProcessor } from "./application/inboundProcessor.mjs";
import { PostgresJobStore } from "./jobs/jobStore.mjs";
import { RunManager } from "./application/jobCoordinator.mjs";
import { MetricsService } from "./metrics/metricsService.mjs";
import { PostgresConversationStore } from "./processes/conversationStore.mjs";
import { ConversationProcessManager } from "./processes/conversationProcessManager.mjs";
import {
  codexModelArguments,
  loadConfiguredCodexModel,
} from "./processes/codexConfig.mjs";
import {
  loadProviderBridgeConfig,
  providerBridgeCodexArguments,
  startProviderBridge,
} from "./processes/providerBridge.mjs";
import { resolveCodexVersion } from "./processes/spawnCodex.mjs";
import { ProjectResolver } from "./projects/projectResolver.mjs";
import { PostgresProjectStore } from "./projects/projectStore.mjs";
import { ConversationProvisioner } from "./users/conversationProvisioner.mjs";
import { PostgresUserStore } from "./users/userStore.mjs";
import { recordCleanupFailure } from "./errors/errorCodes.mjs";

export async function createGatewayRuntime({
  config,
  database,
  environment = process.env,
  loadFeishuSdk,
  testComponents = null,
}) {
  const conversationStore = new PostgresConversationStore(database);
  const projectResolver = new ProjectResolver({
    projectsRoot: path.join(config.paths.scholarAioRoot, "projects"),
    store: new PostgresProjectStore(database),
  });
  const bridgeConfig = loadProviderBridgeConfig(environment);
  const bridge = bridgeConfig ? await startProviderBridge(bridgeConfig) : null;
  const codexModel = await loadConfiguredCodexModel(config.paths.codexHome);
  const processManager = new ConversationProcessManager({
    codexBin: config.paths.codexBin,
    codexVersion: await resolveCodexVersion(config.paths.codexBin),
    sourceEnvironment: environment,
    conversationStore,
    codexArguments: Object.freeze([
      ...(bridgeConfig
        ? providerBridgeCodexArguments(bridgeConfig.providerId, bridge.baseUrl)
        : []),
      ...codexModelArguments(codexModel),
    ]),
    model: codexModel,
  });
  const provisioner = new ConversationProvisioner({
    userStore: new PostgresUserStore(database),
    projectResolver,
    conversationStore,
    processManager,
  });
  const outboxStore = new PostgresOutboxStore(database);
  const jobStore = new PostgresJobStore(database, undefined, { outboxStore });
  const runManager = new RunManager({
    provisioner,
    conversationStore,
    projectResolver,
    jobStore,
    processManager,
    maxConcurrentProcesses: config.limits.maxConcurrentCodexProcesses,
    maxQueuedJobs: config.limits.maxQueuedJobs,
    timeoutSeconds: config.limits.jobTimeoutSeconds,
    maxMessageCharacters: config.limits.maxMessageCharacters,
    outboxStore,
  });
  const inboundEventStore = new PostgresInboundEventStore(database);
  const inboundProcessor = new DurableInboundProcessor({
    inboundEventStore,
    eventProcessor: (event) => runManager.submit(event),
  });
  const feishu = config.feishu.connectionEnabled
    ? await createFeishuRuntime({
        config: config.feishu,
        inboundProcessor,
        loadSdk: loadFeishuSdk,
      })
    : null;
  if (config.testIngressEnabled && !testComponents) {
    throw Object.assign(new Error("CONFIG_TEST_COMPONENTS_MISSING"), {
      errorCode: "CONFIG_TEST_COMPONENTS_MISSING",
    });
  }
  const deliveryTransport = config.testIngressEnabled
    ? new testComponents.TestDeliveryTransport()
    : (feishu?.sender ?? unavailableSender());
  const delivery = new DeliveryService({
    outboxStore,
    sender: deliveryTransport,
    retryDelaySeconds: config.testIngressEnabled
      ? testRetryDelay(environment.TEST_DELIVERY_RETRY_SECONDS)
      : 5,
  });
  delivery.attach(runManager);
  const testIngress = config.testIngressEnabled
    ? new testComponents.TestIngress({
        runManager,
        deliveryTransport,
        inboundProcessor,
        stateStore: new testComponents.PostgresTestStateStore(database),
        projectResolver,
      })
    : null;

  await conversationStore.recoverInterrupted();
  await runManager.recover();
  await delivery.recover();
  await (feishu ? feishu.recover() : inboundProcessor.recover());

  const metrics = new MetricsService({
    jobStore,
    inspectRuntime: () => runManager.inspectState(),
    bridge,
    diskPath: config.paths.scholarAioRoot,
  });

  return Object.freeze({
    runManager,
    delivery,
    testIngress,
    metrics,
    async start() {
      await feishu?.start();
    },
    async close() {
      await feishu
        ?.stop()
        .catch((error) => recordCleanupFailure("runtime.feishu_stop", error));
      await processManager.closeAll();
      await bridge?.close();
    },
  });
}

function testRetryDelay(value) {
  const parsed = Number.parseInt(value ?? "5", 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 300) {
    throw Object.assign(new Error("TEST_DELIVERY_RETRY_SECONDS_INVALID"), {
      errorCode: "TEST_DELIVERY_RETRY_SECONDS_INVALID",
    });
  }
  return parsed;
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
