import Foundation
import SwiftUI
import WatchConnectivity

@MainActor
final class WristStore: NSObject, ObservableObject, WCSessionDelegate {
  @Published private(set) var snapshot: WristSnapshot?
  @Published private(set) var details: [String: WristDetail] = [:]
  @Published private(set) var reachable = false
  @Published private(set) var refreshing = false
  @Published private(set) var sending = false
  @Published private(set) var pendingReply: WristRequest?
  @Published var error: String?

  private let defaults = UserDefaults.standard
  private var replies: [String: CheckedContinuation<WristResponse, Error>] = [:]
  private var timeouts: [String: Task<Void, Never>] = [:]

  override init() {
    super.init()
    if let json = defaults.string(forKey: "wrist.snapshot.v1") { snapshot = try? WristSnapshot.decode(json) }
    if let data = defaults.data(forKey: "wrist.pending.v1") { pendingReply = try? JSONDecoder().decode(WristRequest.self, from: data) }
    if let data = defaults.data(forKey: "wrist.details.v1") { details = (try? JSONDecoder().decode([String: WristDetail].self, from: data)) ?? [:] }
    guard WCSession.isSupported() else { return }
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  func refresh() async {
    guard !refreshing else { return }
    refreshing = true
    defer { refreshing = false }
    do {
      let response = try await request(WristRequest(kind: "list"))
      guard let next = response.snapshot else { throw ConnectionError.invalidResponse }
      try applySnapshot(String(decoding: JSONEncoder().encode(next), as: UTF8.self))
      error = nil
    } catch { self.error = error.localizedDescription }
  }

  func load(_ thread: WristThread) async {
    guard reachable else { return }
    do {
      let response = try await request(WristRequest(kind: "detail", thread: thread))
      guard let detail = response.detail else { throw ConnectionError.invalidResponse }
      details[thread.id] = detail
      defaults.set(try JSONEncoder().encode(details), forKey: "wrist.details.v1")
      error = nil
    } catch { self.error = error.localizedDescription }
  }

  func send(_ text: String, to thread: WristThread) async -> Bool {
    guard !sending else { return false }
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.utf16.count <= 2000 else {
      error = "Keep replies between 1 and 2,000 characters."
      return false
    }
    if let pendingReply, !pendingReply.belongs(to: thread) {
      error = "Resolve the pending reply in its original thread first."
      return false
    }
    guard reachable else { error = ConnectionError.unreachable.localizedDescription; return false }
    let outgoing = pendingReply ?? WristRequest(kind: "send", thread: thread, text: trimmed)
    do {
      // Persist before sending: a lost acknowledgement must reuse the original command ID.
      defaults.set(try JSONEncoder().encode(outgoing), forKey: "wrist.pending.v1")
      pendingReply = outgoing
      sending = true
      defer { sending = false }
      _ = try await request(outgoing)
      pendingReply = nil
      defaults.removeObject(forKey: "wrist.pending.v1")
      error = nil
      return true
    } catch {
      self.error = "Delivery unconfirmed. Check your phone, then retry the same reply if needed. \(error.localizedDescription)"
      return false
    }
  }

  func discardPendingReply() {
    guard !sending else { return }
    pendingReply = nil
    defaults.removeObject(forKey: "wrist.pending.v1")
  }

  private func applySnapshot(_ json: String) throws {
    let next = try WristSnapshot.decode(json)
    snapshot = next
    defaults.set(json, forKey: "wrist.snapshot.v1")
    let retained = Set(next.threads.map(\.id))
    details = details.filter { retained.contains($0.key) }
    defaults.set(try JSONEncoder().encode(details), forKey: "wrist.details.v1")
  }

  private func request(_ outgoing: WristRequest) async throws -> WristResponse {
    guard WCSession.default.activationState == .activated, WCSession.default.isReachable else {
      throw ConnectionError.unreachable
    }
    let json = try outgoing.json()
    return try await withCheckedThrowingContinuation { continuation in
      replies[outgoing.requestId] = continuation
      timeouts[outgoing.requestId] = Task { [weak self] in
        do { try await Task.sleep(for: .seconds(25)) } catch { return }
        self?.finish(outgoing.requestId, result: .failure(ConnectionError.timeout))
      }
      WCSession.default.sendMessage(["requestId": outgoing.requestId, "request": json], replyHandler: { [weak self] reply in
        let response = reply["response"] as? String
        Task { @MainActor in
          guard let response else {
            self?.finish(outgoing.requestId, result: .failure(ConnectionError.invalidResponse))
            return
          }
          do {
            let decoded = try JSONDecoder().decode(WristResponse.self, from: Data(response.utf8))
            guard decoded.ok else { throw ConnectionError.remote(decoded.error ?? "Open Wrist Lab on your iPhone.") }
            self?.finish(outgoing.requestId, result: .success(decoded))
          } catch { self?.finish(outgoing.requestId, result: .failure(error)) }
        }
      }, errorHandler: { [weak self] error in
        let message = error.localizedDescription
        Task { @MainActor in self?.finish(outgoing.requestId, result: .failure(ConnectionError.remote(message))) }
      })
    }
  }

  private func finish(_ id: String, result: Result<WristResponse, Error>) {
    timeouts.removeValue(forKey: id)?.cancel()
    replies.removeValue(forKey: id)?.resume(with: result)
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    let json = session.receivedApplicationContext["snapshot"] as? String
    let available = session.isReachable
    Task { @MainActor in
      reachable = available
      if let json { try? applySnapshot(json) }
      if available { await refresh() }
    }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    let available = session.isReachable
    Task { @MainActor in
      reachable = available
      if available { await refresh() }
    }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    guard let json = applicationContext["snapshot"] as? String else { return }
    Task { @MainActor in
      do { try applySnapshot(json) } catch { self.error = "Update both Wrist apps to sync again." }
    }
  }

  private enum ConnectionError: LocalizedError {
    case unreachable, timeout, invalidResponse, remote(String)
    var errorDescription: String? {
      switch self {
      case .unreachable: "Open Wrist Lab on your paired iPhone."
      case .timeout: "The iPhone did not answer in time."
      case .invalidResponse: "Update both Wrist apps to sync again."
      case .remote(let message): message
      }
    }
  }
}
