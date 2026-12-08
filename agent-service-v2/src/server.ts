/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import type { Server as HttpServer } from "node:http";
import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { createAccessChecker } from "./chat/access";
import { createDrizzleChatRepo } from "./chat/repo";
import { createChatService, type CancelOutcome } from "./chat/service";
import { createUserLookup, listMembers } from "./chat/members";
import { createEventHub } from "./events/hub";
import { startEvents } from "./events/socket";
import { startCollab } from "./collab/attach";
import { createDrizzleDocStore } from "./collab/doc-store";
import { createCollabServer } from "./collab/server";
import { env } from "./config/env";
import { checkDb, createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { createLedger } from "./ledger/service";
import { createDrizzleChangeStore } from "./ledger/store";
import { logger } from "./logger";
import { createTexeraClient } from "./texera/client";
import { createMetadataService } from "./texera/metadata";
import { createChatModel, resolveModelId } from "./agent/llm";
import { createAgentRunner, safeErr, type AgentRunner } from "./agent/runner";
import { createDrizzleAgentStore } from "./agent/store";
import { DEFAULT_AGENT_MODEL } from "./agent/profile";
import { createWorkflowReader } from "./agent/workflow-view";
import { createProposalChatPort } from "./chat/system";
import { createDrizzleProposalRepo } from "./proposals/repo";
import { proposalRoutes } from "./proposals/routes";
import { createProposalService, type ProposalService } from "./proposals/service";
import { createDraftBoard } from "./proposals/draft-board";
import { createDrizzleFollowUpRepo } from "./followups/repo";
import { createFollowUpService, type FollowUpService } from "./followups/service";
import { followUpRoutes } from "./followups/routes";
import { verifyToken } from "./auth/jwt";
import { requireUser } from "./auth/middleware";
import { createWorkflowWriter } from "./proposals/writer";
import { createCuLister, createCuResolver, createRunExecutor } from "./runs/executor";
import { createDrizzleRunRepo } from "./runs/repo";
import { createWarehouseResolver } from "./runs/warehouse";
import { runRoutes } from "./runs/routes";
import { createRunService } from "./runs/service";
import { createVersionService } from "./versions/service";
import { createVersionWriter } from "./versions/writer";
import { versionRoutes } from "./versions/routes";
import { createDrizzleAttachmentRepo } from "./attachments/repo";
import { attachmentRoutes } from "./attachments/routes";
import { createAttachmentService } from "./attachments/service";
import { createChartRenderer } from "./render/chart";
import { createChartSource } from "./render/chart-source";

const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

async function main() {
  const { db, sql } = createDb(env.DATABASE_URL);

  if (env.RUN_MIGRATIONS) {
    try {
      await runMigrations(env.DATABASE_URL);
      logger.info("database migrations applied");
    } catch (err) {
      logger.error({ err }, "database migrations failed; starting anyway (health will report db down if unreachable)");
    }
  }

  const texera = createTexeraClient(env.TEXERA_DASHBOARD_SERVICE_ENDPOINT);
  const ledgerStore = createDrizzleChangeStore(db);
  // The collab server reports user edits to the proposals service (proactive stale), which needs the collab
  // server to write: reached through this ref.
  const proposalsRef: { service?: ProposalService } = {};
  const collab = createCollabServer({
    onUserChanges: (wid, user, before, after) => proposalsRef.service?.onUserChanges(wid, user, before, after),
    texera,
    docStore: createDrizzleDocStore(db),
    ledger: createLedger(ledgerStore),
    jwtSecret: env.AUTH_JWT_SECRET,
    logger,
  });

  const chatHub = createEventHub();
  const chatRepo = createDrizzleChatRepo(db);
  const accessChecker = createAccessChecker(texera);
  const attachmentRepo = createDrizzleAttachmentRepo(db);
  // The runner needs the chat service and the service needs the runner (mentions and cancel): the runner is
  // created right after the service and reached through this ref.
  const agentRef: { runner?: AgentRunner } = {};
  const followUpRef: { service?: FollowUpService } = {};
  const chatService = createChatService({
    repo: chatRepo,
    access: accessChecker,
    hub: chatHub,
    attachments: attachmentRepo,
    onChatArchived: chatId => {
      followUpRef.service
        ?.onChatArchived(chatId)
        .catch(err => logger.error({ err: safeErr(err) }, "could not cancel the archived chat's follow-ups"));
    },
    agent: {
      onMention: ({ trigger, ...rest }) => {
        agentRef.runner
          ?.enqueue({ ...rest, triggerMessage: trigger })
          .catch(err => logger.error({ err: safeErr(err) }, "could not start the agent turn"));
      },
      turnChat: turnId => agentRef.runner?.turnChat(turnId) ?? Promise.resolve(null),
      cancel: (turnId, byUid) => {
        logger.info({ turnId, byUid }, "agent turn cancel requested");
        return agentRef.runner?.cancel(turnId) ?? Promise.resolve<CancelOutcome>("unknown");
      },
    },
  });
  const chatPort = createProposalChatPort({ repo: chatRepo, hub: chatHub });
  // Scheduled follow-ups (P3): the requester's token stays in memory; due ones start agent turns.
  const followUps = createFollowUpService({
    repo: createDrizzleFollowUpRepo(db),
    hub: chatHub,
    chat: chatService,
    // A chat that no longer exists counts as closed: nothing can be scheduled in it.
    chatArchived: async chatId => {
      const chat = await chatRepo.getChat(chatId);
      return !chat || chat.archivedAt !== null;
    },
    system: chatPort,
    starter: () => agentRef.runner,
    tokenValid: async token => (await verifyToken(token, env.AUTH_JWT_SECRET)) !== undefined,
    logger,
  });
  followUpRef.service = followUps;
  // Must finish before the runner exists (it is the only caller of schedule), so no fresh follow-up is swept.
  try {
    const swept = await followUps.sweepOnStartup();
    if (swept > 0) logger.info({ swept }, "marked follow-ups pending at restart as failed");
  } catch (err) {
    logger.error({ err: safeErr(err) }, "could not sweep pending follow-ups");
  }
  // Live drafts of running agent turns (task P1): the runner writes them, the canvas shows them.
  const draftBoard = createDraftBoard({
    hub: chatHub,
    onError: err => logger.error({ err: safeErr(err) }, "could not publish an agent draft"),
  });
  const proposals = createProposalService({
    drafts: draftBoard,
    repo: createDrizzleProposalRepo(db),
    writer: createWorkflowWriter({ collab }),
    chat: chatPort,
    hub: chatHub,
    texera,
    collabState: collab.state,
    ledger: ledgerStore,
  });
  proposalsRef.service = proposals;
  const sweepTimer = setInterval(() => {
    proposals.sweepExpired().catch(err => logger.error({ err: safeErr(err) }, "could not expire proposals"));
  }, 60_000);
  sweepTimer.unref();

  const runRepo = createDrizzleRunRepo(db);
  const runs = createRunService({
    repo: runRepo,
    executor: createRunExecutor({ endpoint: env.EXECUTION_ENDPOINT }),
    cu: createCuResolver({ endpoint: env.COMPUTING_UNIT_MANAGING_ENDPOINT }),
    warehouse: createWarehouseResolver({ endpoint: env.TEXERA_DASHBOARD_SERVICE_ENDPOINT }),
    usableCuids: createCuLister({ endpoint: env.COMPUTING_UNIT_MANAGING_ENDPOINT }),
    collabState: collab.state,
    settings: wid => proposals.settings(wid),
    texera,
    chat: chatPort,
    hub: chatHub,
    timeoutSeconds: env.AGENT_RUN_TIMEOUT_SECONDS,
    logger,
  });
  try {
    const interruptedRuns = await runs.sweepInterrupted();
    if (interruptedRuns > 0) logger.info({ interruptedRuns }, "marked agent runs interrupted by a restart as failed");
  } catch (err) {
    logger.error({ err: safeErr(err) }, "could not sweep interrupted agent runs");
  }
  const versions = createVersionService({
    texeraEndpoint: env.TEXERA_DASHBOARD_SERVICE_ENDPOINT,
    texera,
    writer: createVersionWriter({ collab, ledger: createLedger(ledgerStore) }),
    proposals,
    chat: chatPort,
    // Restore notices go to the group chats (uid 0 owns no private chat, so none is listed).
    listChatIds: async wid =>
      (await chatRepo.listChats(wid, 0)).filter(c => c.archivedAt === null && c.visibility === "group").map(c => c.id),
  });

  const attachments = createAttachmentService({
    repo: attachmentRepo,
    chats: chatRepo,
    access: accessChecker,
  });
  // Chat images expire after 90 days: purge at startup and then once a day.
  const purgeImages = async () => {
    try {
      const purged = await attachments.purgeOldAttachments();
      if (purged) logger.info({ purged }, "purged old chat images");
    } catch (err) {
      logger.error({ err: safeErr(err) }, "could not purge old chat images");
    }
  };
  await purgeImages();
  setInterval(() => void purgeImages(), 24 * 60 * 60 * 1000).unref();
  const charts = {
    source: createChartSource({ runRepo, resultsEndpoint: process.env.RESULT_SERVICE_ENDPOINT }),
    renderer: createChartRenderer(),
  };

  const modelId = resolveModelId(env.LLM_MODEL, DEFAULT_AGENT_MODEL);
  const llm = { baseURL: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, providerName: env.LLM_PROVIDER_NAME };
  const runner = createAgentRunner({
    chat: chatService.agent,
    repo: chatRepo,
    store: createDrizzleAgentStore(db),
    ledger: ledgerStore,
    workflow: createWorkflowReader({
      liveDoc: wid => collab.state.rooms.get(`wf:${wid}`)?.doc,
      persisted: async (wid, token) => (await texera.getWorkflow(wid, token)).content,
    }),
    catalog: createMetadataService(env.TEXERA_DASHBOARD_SERVICE_ENDPOINT),
    model: id => createChatModel(llm, id),
    modelId,
    maxSteps: env.AGENT_MAX_STEPS,
    contextChars: env.AGENT_CONTEXT_CHARS,
    proposals,
    drafts: draftBoard,
    followUps,
    runs,
    attachments,
    charts,
    // Internal read for follow-up reports (the run's own user started the turn; no extra access check).
    results: async (runId, operatorId) => {
      const run = await runRepo.getRun(runId);
      const stored = run?.results?.[operatorId];
      return stored ? { operatorId, ...stored } : null;
    },
    workflowAccess: async (wid, token) => ({ readonly: (await texera.getWorkflow(wid, token)).readonly }),
    logger,
  });
  agentRef.runner = runner;
  runs.onRunEnded((run, ctx) => {
    runner.followUpRun(run, ctx).catch(err => logger.error({ err: safeErr(err) }, "could not start the run report"));
  });
  try {
    const interrupted = await runner.sweepInterrupted();
    if (interrupted > 0) logger.info({ interrupted }, "marked agent turns interrupted by a restart as failed");
  } catch (err) {
    logger.error({ err: safeErr(err) }, "could not sweep interrupted agent turns");
  }
  logger.info({ model: modelId, baseURL: llm.baseURL, provider: llm.providerName }, "agent runtime configured");
  const lookupUsers = createUserLookup(sql);

  const app = createApp({
    checkDb: () => checkDb(sql),
    jwtSecret: env.AUTH_JWT_SECRET,
    version: VERSION,
    texera,
    ledgerStore,
    chat: {
      jwtSecret: env.AUTH_JWT_SECRET,
      service: chatService,
      listMembers: (wid, token) => listMembers(texera, wid, token, lookupUsers),
    },
  });

  app.route("/", proposalRoutes({ jwtSecret: env.AUTH_JWT_SECRET, service: proposals }));
  app.route("/", runRoutes({ jwtSecret: env.AUTH_JWT_SECRET, service: runs }));
  app.route("/", versionRoutes({ jwtSecret: env.AUTH_JWT_SECRET, service: versions }));
  app.route("/", attachmentRoutes({ jwtSecret: env.AUTH_JWT_SECRET, service: attachments }));
  followUpRoutes(app, { service: followUps, auth: requireUser(env.AUTH_JWT_SECRET) });

  const server = serve({ fetch: app.fetch, port: env.PORT }, info => {
    logger.info({ url: `http://localhost:${info.port}/api/v2/health` }, "agent-service-v2 listening");
  });
  const collabAttachment = startCollab(server as HttpServer, collab.hocuspocus);
  const eventsAttachment = startEvents(server as HttpServer, {
    hub: chatHub,
    jwtSecret: env.AUTH_JWT_SECRET,
    authorizeTopic: (user, token, topic) => chatService.authorizeTopic(user, token, topic),
    logger,
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down");
    void Promise.all([collabAttachment.close(), eventsAttachment.close()]).then(() => {
      server.close(() => {
        void sql.end({ timeout: 5 }).finally(() => process.exit(0));
      });
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(err => {
  logger.fatal({ err }, "agent-service-v2 failed to start");
  process.exit(1);
});
