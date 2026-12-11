import { describe, expect, it, vi } from "vite-plus/test";
import {
  clipWatchText,
  createWatchRequestHandler,
  parseWatchRequest,
  type WatchRequest,
} from "./watchProtocol";

const sendRequest = {
  version: 1,
  requestId: "C8EED363-4EBA-46AE-9894-604F59D12AEF",
  kind: "send",
  environmentId: "environment-a",
  threadId: "thread-a",
  text: "Please add a loading state.",
  createdAt: "2026-12-10T12:00:00Z",
} as const satisfies WatchRequest;

function handler(send: (request: Extract<WatchRequest, { kind: "send" }>) => Promise<void>) {
  return createWatchRequestHandler({
    snapshot: () => ({
      version: 1,
      updatedAt: sendRequest.createdAt,
      threads: [
        {
          environmentId: sendRequest.environmentId,
          threadId: sendRequest.threadId,
          title: "Test",
          status: "idle",
          updatedAt: sendRequest.createdAt,
          connected: true,
          canReply: true,
        },
      ],
    }),
    detail: () => Promise.reject(new Error("Thread is unavailable.")),
    send,
  });
}

describe("Watch command delivery", () => {
  it("rejects malformed, unsupported, and oversized requests before dispatch", async () => {
    const send = vi.fn(async () => {});
    const handle = handler(send);
    for (const request of [
      { ...sendRequest, version: 2 },
      { ...sendRequest, requestId: "../wrong" },
      { ...sendRequest, environmentId: "" },
      { ...sendRequest, kind: "approve" },
      { ...sendRequest, text: "   " },
      { ...sendRequest, text: "x".repeat(2001) },
      { ...sendRequest, createdAt: "not-a-date" },
    ]) {
      expect((await handle(JSON.stringify(request))).ok).toBe(false);
    }
    expect((await handle("{")).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("coalesces an in-flight reply and acknowledges later retries without dispatching again", async () => {
    let finish!: () => void;
    const send = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const handle = handler(send);
    const first = handle(JSON.stringify(sendRequest));
    const duplicate = handle(JSON.stringify(sendRequest));
    finish();
    expect(await first).toEqual({ ok: true });
    expect(await duplicate).toEqual({ ok: true });
    expect(await handle(JSON.stringify(sendRequest))).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect((await handle(JSON.stringify({ ...sendRequest, text: "A different reply" }))).ok).toBe(
      false,
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps the same command identity when explicitly retrying an unconfirmed send", async () => {
    const send = vi
      .fn<(request: Extract<WatchRequest, { kind: "send" }>) => Promise<void>>()
      .mockRejectedValueOnce(new Error("Socket lost"))
      .mockResolvedValueOnce(undefined);
    const handle = handler(send);
    expect(await handle(JSON.stringify(sendRequest))).toMatchObject({ ok: false, uncertain: true });
    expect(
      (await handle(JSON.stringify({ ...sendRequest, text: "Changed while retrying" }))).ok,
    ).toBe(false);
    expect(await handle(JSON.stringify(sendRequest))).toEqual({ ok: true });
    expect(send.mock.calls[0]?.[0]).toEqual(send.mock.calls[1]?.[0]);
  });

  it("rejects disconnected, read-only, removed, and wrong-environment targets before sending", async () => {
    const send = vi.fn(async () => {});
    for (const target of [
      { environmentId: "environment-a", connected: false, canReply: true },
      { environmentId: "environment-a", connected: true, canReply: false },
      { environmentId: "environment-b", connected: true, canReply: true },
      null,
    ]) {
      const handle = createWatchRequestHandler({
        snapshot: () => ({
          version: 1,
          updatedAt: sendRequest.createdAt,
          threads: target
            ? [
                {
                  ...target,
                  threadId: sendRequest.threadId,
                  title: "Test",
                  status: "idle",
                  updatedAt: sendRequest.createdAt,
                },
              ]
            : [],
        }),
        detail: () => Promise.reject(new Error("Unavailable")),
        send,
      });
      expect((await handle(JSON.stringify(sendRequest))).ok).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("preserves environment identity and bounds multibyte response payloads", () => {
    expect(parseWatchRequest(JSON.stringify(sendRequest))).toMatchObject({
      environmentId: "environment-a",
      threadId: "thread-a",
    });
    const clipped = clipWatchText("😀".repeat(7000));
    expect(clipped.truncated).toBe(true);
    expect(Buffer.byteLength(clipped.text)).toBe(24_000);
    expect(clipped.text.endsWith("😀")).toBe(true);
  });
});
