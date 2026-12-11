import type {
  EnvironmentThread,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadStatus } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId } from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  v2Projection,
  v2ThreadShell,
} from "../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures.ts";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import type { WatchResponse } from "./watchProtocol";

const harness = await vi.hoisted(async () => {
  const { Atom, AtomRegistry } = await import("effect/reactivity");
  return {
    registry: AtomRegistry.make(),
    shells: Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]),
    connected: Atom.make<ReadonlyArray<EnvironmentId>>([]),
    shellStatus: Atom.make("live"),
    sessionAllowed: Atom.make(true),
    detail: Atom.make<EnvironmentThread | null>(null),
    detailStatus: Atom.make<EnvironmentThreadStatus>("cached"),
    allowedAtDispatch: true,
    listener: undefined as ((event: { requestId: string; json: string }) => void) | undefined,
    complete: undefined as ((json: string) => void) | undefined,
    dispatch: vi.fn<(...args: unknown[]) => Promise<{ _tag: "Success" }>>(async () => ({
      _tag: "Success",
    })),
    snapshots: [] as string[],
  };
});

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { watchCompanionEnabled: true } } },
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    start: async () => {},
    stop: async () => {},
    publishSnapshot: async (json: string) => {
      harness.snapshots.push(json);
    },
    completeRequest: async (_id: string, json: string) => {
      harness.complete?.(json);
    },
    addListener: (_name: string, listener: typeof harness.listener) => {
      harness.listener = listener;
      return {
        remove: () => {
          harness.listener = undefined;
        },
      };
    },
  }),
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: harness.registry }));
vi.mock("../../state/presentation", () => ({ connectedEnvironmentIdsAtom: harness.connected }));
vi.mock("../../state/shell", () => ({
  environmentShell: { statusAtom: () => harness.shellStatus },
}));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: () => harness.sessionAllowed },
  sessionHasScope: (allowed: boolean) => allowed,
  readEnvironmentScope: () => harness.allowedAtDispatch,
}));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentThreadShells: {
      navigationThreadShellsAtom: harness.shells,
      threadShellAtom: (ref: { environmentId: string; threadId: string }) =>
        Atom.make(
          (get) =>
            get(harness.shells).find(
              (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
            ) ?? null,
        ),
    },
    environmentThreadDetails: {
      threadAtom: () => harness.detail,
      statusAtom: () => harness.detailStatus,
    },
    threadEnvironment: { startTurn: {} },
  };
});
vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand: harness.dispatch }));

import { installWatchCompanion } from "./installWatchCompanion";

const environmentId = EnvironmentId.make("watch-test-environment");
const request = {
  version: 1,
  requestId: "C8EED363-4EBA-46AE-9894-604F59D12AEF",
  kind: "send",
  environmentId,
  threadId: v2ThreadShell.id,
  text: "Please continue.",
  createdAt: "2026-12-10T12:00:00Z",
};

function receive(
  value: typeof request | (Omit<typeof request, "text" | "createdAt"> & { kind: "detail" }),
): Promise<WatchResponse> {
  return new Promise((resolve) => {
    harness.complete = (json) => resolve(JSON.parse(json) as WatchResponse);
    harness.listener?.({ requestId: value.requestId, json: JSON.stringify(value) });
  });
}

beforeEach(() => {
  harness.registry.set(harness.shells, [presentThreadShell(environmentId, v2ThreadShell)]);
  harness.registry.set(harness.connected, [environmentId]);
  harness.registry.set(harness.shellStatus, "live");
  harness.registry.set(harness.sessionAllowed, true);
  harness.registry.set(harness.detail, { environmentId, projection: v2Projection });
  harness.registry.set(harness.detailStatus, "cached");
  harness.allowedAtDispatch = true;
  harness.snapshots.length = 0;
  harness.dispatch.mockClear();
});

it("dispatches a Watch reply to its environment with stable IDs and queues it without changing permissions", async () => {
  const dispose = installWatchCompanion();
  try {
    expect(await receive(request)).toEqual({ ok: true });
    expect(await receive(request)).toEqual({ ok: true });
    expect(harness.dispatch).toHaveBeenCalledTimes(1);
    expect(harness.dispatch.mock.calls[0]?.[2]).toMatchObject({
      environmentId,
      input: {
        commandId: `watch:${request.requestId}`,
        threadId: request.threadId,
        message: { messageId: `watch:${request.requestId}`, text: request.text },
        runtimeMode: v2ThreadShell.runtimeMode,
        interactionMode: v2ThreadShell.interactionMode,
        dispatchMode: "queue",
        resendAfterSocketLoss: false,
      },
    });
  } finally {
    dispose();
  }
});

it("rechecks current permission even if the Watch snapshot still says replies are allowed", async () => {
  const dispose = installWatchCompanion();
  try {
    harness.allowedAtDispatch = false;
    expect((await receive(request)).ok).toBe(false);
    expect(harness.dispatch).not.toHaveBeenCalled();
  } finally {
    dispose();
  }
});

it("waits for a live thread projection instead of presenting cached content as fresh", async () => {
  const dispose = installWatchCompanion();
  try {
    const response = receive({ ...request, kind: "detail" });
    harness.registry.set(harness.detailStatus, "live");
    expect(await response).toMatchObject({ ok: true, detail: { cached: false } });
  } finally {
    dispose();
  }
});
