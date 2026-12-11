import { msg } from "gt-react-native";
import { m } from "../../i18n/messages";
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { Atom } from "effect/reactivity";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  EnvironmentId,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { appAtomRegistry } from "../../state/atom-registry";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "../../state/session";
import {
  clipWatchText,
  createWatchRequestHandler,
  WATCH_THREAD_LIMIT,
  type WatchDetail,
  type WatchSnapshot,
} from "./watchProtocol";

interface WatchNativeModule {
  start(): Promise<void>;
  stop(): Promise<void>;
  publishSnapshot(json: string): Promise<void>;
  completeRequest(requestId: string, json: string): Promise<void>;
  addListener(
    event: "onRequest",
    callback: (event: { requestId: string; json: string }) => void,
  ): { remove(): void };
}

const watchThreadsAtom = Atom.make((get) => {
  const connected = get(connectedEnvironmentIdsAtom);
  return get(environmentThreadShells.navigationThreadShellsAtom)
    .filter(
      (thread) => thread.archivedAt === null && thread.lineage.relationshipToParent !== "subagent",
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, WATCH_THREAD_LIMIT)
    .map((thread) => {
      const live =
        connected.includes(thread.environmentId) &&
        get(environmentShell.statusAtom(thread.environmentId)) === "live";
      return {
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: Array.from(thread.title || m(msg("Untitled thread")))
          .slice(0, 100)
          .join(""),
        status:
          thread.hasPendingApprovals || thread.hasPendingUserInput
            ? "Needs input"
            : (thread.runtime?.status ?? "idle"),
        updatedAt: thread.updatedAt,
        connected: live,
        canReply:
          live &&
          sessionHasScope(
            get(environmentSession.sessionStateAtom(thread.environmentId)),
            AuthOrchestrationOperateScope,
          ),
      };
    });
});

export function installWatchCompanion(): () => void {
  if (Platform.OS !== "ios" || Constants.expoConfig?.extra?.watchCompanionEnabled !== true)
    return () => {};
  const native = requireOptionalNativeModule<WatchNativeModule>("WristBridge");
  if (!native) return () => {};
  let disposed = false;
  const snapshot = (): WatchSnapshot => ({
    version: 1,
    updatedAt: new Date().toISOString(),
    threads: appAtomRegistry.get(watchThreadsAtom),
  });
  const thread = (environmentId: string, threadId: string) => {
    const value = appAtomRegistry.get(
      environmentThreadShells.threadShellAtom({
        environmentId: EnvironmentId.make(environmentId),
        threadId: ThreadId.make(threadId),
      }),
    );
    if (!value || value.archivedAt !== null)
      throw new Error(m(msg("Thread is unavailable. Refresh your watch.")));
    return value;
  };
  const readDetail = (environmentId: string, threadId: string): Promise<WatchDetail> => {
    const shell = thread(environmentId, threadId);
    const ref = { environmentId: shell.environmentId, threadId: shell.id };
    const atom = Atom.make((get) => ({
      value: get(environmentThreadDetails.threadAtom(ref)),
      status: get(environmentThreadDetails.statusAtom(ref)),
    }));
    return new Promise((resolve, reject) => {
      let release: (() => void) | undefined;
      const read = () => {
        const { value, status } = appAtomRegistry.get(atom);
        if (value === null) return;
        const summary = snapshot().threads.find(
          (entry) => entry.environmentId === environmentId && entry.threadId === threadId,
        );
        if (!summary) {
          finish();
          reject(new Error(m(msg("Thread is no longer in the recent list. Refresh your watch."))));
          return;
        }
        if (summary.connected && status !== "live") return;
        const latest = value.projection.visibleTurnItems.findLast(
          (entry) => entry.item.type === "assistant_message",
        );
        const text =
          latest?.item.type === "assistant_message"
            ? latest.item.text
            : m(msg("No assistant response yet."));
        finish();
        resolve({ thread: summary, cached: status !== "live", ...clipWatchText(text) });
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error(m(msg("Thread is still loading. Open it on your iPhone and retry."))));
      }, 12_000);
      const finish = () => {
        clearTimeout(timer);
        release?.();
      };
      release = appAtomRegistry.subscribe(atom, read);
      read();
    });
  };
  const handle = createWatchRequestHandler({
    snapshot,
    detail: readDetail,
    send: async (request) => {
      const current = thread(request.environmentId, request.threadId);
      if (
        !appAtomRegistry.get(connectedEnvironmentIdsAtom).includes(current.environmentId) ||
        appAtomRegistry.get(environmentShell.statusAtom(current.environmentId)) !== "live" ||
        !readEnvironmentScope(current.environmentId, AuthOrchestrationOperateScope)
      ) {
        throw new Error(m(msg("Connect your iPhone to this environment before replying.")));
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.startTurn,
        {
          environmentId: current.environmentId,
          input: {
            commandId: CommandId.make(`watch:${request.requestId}`),
            creationSource: "mobile",
            threadId: current.id,
            message: {
              messageId: MessageId.make(`watch:${request.requestId}`),
              role: "user",
              text: request.text,
              attachments: [],
            },
            runtimeMode: current.runtimeMode,
            interactionMode: current.interactionMode,
            createdAt: request.createdAt,
            dispatchMode: "queue",
            resendAfterSocketLoss: false,
          },
        },
        { reportFailure: false, reportDefect: false },
      );
      if (result._tag !== "Success") throw new Error(m(msg("Delivery could not be confirmed.")));
    },
  });
  const listener = native.addListener("onRequest", (event) => {
    void handle(event.json).then((response) => {
      if (!disposed)
        void native
          .completeRequest(event.requestId, JSON.stringify(response))
          .catch(reportBridgeError);
    });
  });
  const unsubscribe = appAtomRegistry.subscribe(
    watchThreadsAtom,
    () => {
      void native.publishSnapshot(JSON.stringify(snapshot())).catch(reportBridgeError);
    },
    { immediate: true },
  );
  void native.start().catch(reportBridgeError);
  return () => {
    disposed = true;
    unsubscribe();
    listener.remove();
    void native.stop().catch(reportBridgeError);
  };
}

function reportBridgeError(error: unknown) {
  console.warn("[wrist] Watch Connectivity failed", error);
}
