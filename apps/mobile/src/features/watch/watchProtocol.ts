import { msg } from "gt-react-native";
import { m } from "../../i18n/messages";

export const WATCH_PROTOCOL_VERSION = 1;
export const WATCH_THREAD_LIMIT = 20;
export const WATCH_TEXT_LIMIT = 6000;
export const WATCH_PROMPT_LIMIT = 2000;

export interface WatchThread {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly updatedAt: string;
  readonly connected: boolean;
  readonly canReply: boolean;
}

export interface WatchSnapshot {
  readonly version: 1;
  readonly updatedAt: string;
  readonly threads: ReadonlyArray<WatchThread>;
}

export interface WatchDetail {
  readonly thread: WatchThread;
  readonly text: string;
  readonly truncated: boolean;
  readonly cached: boolean;
}

export type WatchRequest = {
  readonly version: 1;
  readonly requestId: string;
} & (
  | { readonly kind: "list" }
  | {
      readonly kind: "detail";
      readonly environmentId: string;
      readonly threadId: string;
    }
  | {
      readonly kind: "send";
      readonly environmentId: string;
      readonly threadId: string;
      readonly text: string;
      readonly createdAt: string;
    }
);

export type WatchResponse =
  | {
      readonly ok: true;
      readonly snapshot?: WatchSnapshot;
      readonly detail?: WatchDetail;
    }
  | { readonly ok: false; readonly error: string; readonly uncertain?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

export function parseWatchRequest(json: string): WatchRequest {
  if (json.length > 16_000) throw new Error(m(msg("Watch request is too large.")));
  const value: unknown = JSON.parse(json);
  if (
    !isRecord(value) ||
    value.version !== WATCH_PROTOCOL_VERSION ||
    typeof value.requestId !== "string" ||
    !/^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12}$/.test(
      value.requestId,
    )
  ) {
    throw new Error(m(msg("Unsupported Watch request. Update both apps.")));
  }
  const base = { version: WATCH_PROTOCOL_VERSION, requestId: value.requestId } as const;
  if (value.kind === "list") return { ...base, kind: "list" };
  if (!isId(value.environmentId) || !isId(value.threadId)) {
    throw new Error(m(msg("Select a thread on your watch again.")));
  }
  const ref = { environmentId: value.environmentId, threadId: value.threadId };
  if (value.kind === "detail") return { ...base, ...ref, kind: "detail" };
  if (
    value.kind !== "send" ||
    typeof value.text !== "string" ||
    value.text.trim().length === 0 ||
    value.text.length > WATCH_PROMPT_LIMIT ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt))
  ) {
    throw new Error(m(msg("Reply must contain between 1 and 2,000 characters.")));
  }
  return { ...base, ...ref, kind: "send", text: value.text, createdAt: value.createdAt };
}

export function clipWatchText(text: string) {
  // Bound UTF-8 too: Watch Connectivity messages have a small payload budget.
  const characters = Array.from(text);
  return {
    text: characters.slice(0, WATCH_TEXT_LIMIT).join(""),
    truncated: characters.length > WATCH_TEXT_LIMIT,
  };
}

export interface WatchRequestDependencies {
  readonly snapshot: () => WatchSnapshot;
  readonly detail: (environmentId: string, threadId: string) => Promise<WatchDetail>;
  readonly send: (request: Extract<WatchRequest, { kind: "send" }>) => Promise<void>;
}

export function createWatchRequestHandler(dependencies: WatchRequestDependencies) {
  const sends = new Map<
    string,
    { payload: string; response: Promise<WatchResponse>; retryable: boolean }
  >();
  return async (json: string): Promise<WatchResponse> => {
    let request: WatchRequest;
    try {
      request = parseWatchRequest(json);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : m(msg("Invalid Watch request.")),
      };
    }
    if (request.kind === "send") {
      const payload = JSON.stringify(request);
      const previous = sends.get(request.requestId);
      if (previous && previous.payload !== payload) {
        return {
          ok: false,
          error: m(msg("This reply identifier was already used. Compose a new reply.")),
        };
      }
      if (previous && !previous.retryable) return previous.response;
      const target = dependencies
        .snapshot()
        .threads.find(
          (thread) =>
            thread.environmentId === request.environmentId && thread.threadId === request.threadId,
        );
      if (!target?.connected || !target.canReply) {
        return {
          ok: false,
          error: m(msg("Refresh your watch and connect your iPhone with permission to reply.")),
        };
      }
      const response = dependencies.send(request).then(
        (): WatchResponse => ({ ok: true }),
        (): WatchResponse => ({
          ok: false,
          error: m(
            msg(
              "Could not confirm delivery. Check the thread on your phone, then retry this same reply if needed.",
            ),
          ),
          uncertain: true,
        }),
      );
      const record = { payload, response, retryable: false };
      sends.set(request.requestId, record);
      // Failed deliveries may be retried with the same server command ID.
      void response.then((result) => {
        if (!result.ok) record.retryable = true;
        if (sends.size > 100) sends.delete(sends.keys().next().value!);
      });
      return response;
    }
    try {
      return request.kind === "list"
        ? { ok: true, snapshot: dependencies.snapshot() }
        : { ok: true, detail: await dependencies.detail(request.environmentId, request.threadId) };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : m(msg("Open the companion app on your iPhone and try again.")),
      };
    }
  };
}
