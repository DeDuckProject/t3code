import Foundation

public struct WristThread: Codable, Identifiable, Equatable, Sendable {
  public var id: String { "\(environmentId)/\(threadId)" }
  public let environmentId: String
  public let threadId: String
  public let title: String
  public let status: String
  public let updatedAt: String
  public let connected: Bool
  public let canReply: Bool
}

public struct WristSnapshot: Codable, Equatable, Sendable {
  public let version: Int
  public let updatedAt: String
  public let threads: [WristThread]

  public static func decode(_ json: String) throws -> Self {
    let snapshot = try JSONDecoder().decode(Self.self, from: Data(json.utf8))
    guard snapshot.version == 1 else { throw WristProtocolError.unsupportedVersion }
    return snapshot
  }

  public var date: Date? { Self.parseDate(updatedAt) }

  public static func parseDate(_ value: String) -> Date? {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value)
  }
}

public struct WristDetail: Codable, Equatable, Sendable {
  public let thread: WristThread
  public let text: String
  public let truncated: Bool
  public let cached: Bool
}

public struct WristResponse: Codable, Sendable {
  public let ok: Bool
  public let error: String?
  public let uncertain: Bool?
  public let snapshot: WristSnapshot?
  public let detail: WristDetail?
}

public struct WristRequest: Codable, Equatable, Sendable {
  public let version: Int
  public let requestId: String
  public let kind: String
  public let environmentId: String?
  public let threadId: String?
  public let text: String?
  public let createdAt: String?

  public init(kind: String, thread: WristThread? = nil, text: String? = nil) {
    version = 1
    requestId = UUID().uuidString
    self.kind = kind
    environmentId = thread?.environmentId
    threadId = thread?.threadId
    self.text = text
    createdAt = text == nil ? nil : ISO8601DateFormatter().string(from: Date())
  }

  public func json() throws -> String {
    String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
  }

  public func belongs(to thread: WristThread) -> Bool {
    environmentId == thread.environmentId && threadId == thread.threadId
  }
}

public enum WristProtocolError: Error {
  case unsupportedVersion
}
