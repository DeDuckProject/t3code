import ExpoModulesCore
import Foundation
import WatchConnectivity

public final class WristBridgeModule: Module {
  private var bridge: PhoneWatchSession?

  public func definition() -> ModuleDefinition {
    Name("WristBridge")
    Events("onRequest")

    AsyncFunction("start") { [weak self] () -> Void in
      guard let self, WCSession.isSupported() else { return }
      if self.bridge == nil {
        self.bridge = PhoneWatchSession { [weak self] id, json in
          self?.sendEvent("onRequest", ["requestId": id, "json": json])
        }
      }
      self.bridge?.start()
    }.runOnQueue(.main)

    AsyncFunction("stop") { [weak self] () -> Void in self?.bridge?.stop() }.runOnQueue(.main)
    AsyncFunction("publishSnapshot") { [weak self] (json: String) -> Void in
      if self?.bridge == nil {
        self?.bridge = PhoneWatchSession { [weak self] id, request in
          self?.sendEvent("onRequest", ["requestId": id, "json": request])
        }
      }
      self?.bridge?.publish(json)
    }.runOnQueue(.main)
    AsyncFunction("completeRequest") { [weak self] (id: String, json: String) -> Void in
      self?.bridge?.complete(id, json: json)
    }.runOnQueue(.main)
  }
}

private final class PhoneWatchSession: NSObject, WCSessionDelegate {
  private let emit: (String, String) -> Void
  private var replies: [String: ([String: Any]) -> Void] = [:]
  private var timers: [String: DispatchWorkItem] = [:]
  private var latestSnapshot: String?

  init(emit: @escaping (String, String) -> Void) { self.emit = emit }

  func start() {
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  func stop() {
    for id in Array(replies.keys) {
      complete(id, json: #"{"ok":false,"error":"Reopen Wrist Lab on your iPhone.","uncertain":true}"#)
    }
    WCSession.default.delegate = nil
  }

  func publish(_ json: String) {
    latestSnapshot = json
    guard WCSession.isSupported(), WCSession.default.activationState == .activated,
      WCSession.default.isPaired, WCSession.default.isWatchAppInstalled else { return }
    do { try WCSession.default.updateApplicationContext(["snapshot": json]) }
    catch { /* The next publish or activation retries the latest snapshot. */ }
  }

  func complete(_ id: String, json: String) {
    timers.removeValue(forKey: id)?.cancel()
    replies.removeValue(forKey: id)?(["response": json])
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any],
               replyHandler: @escaping ([String: Any]) -> Void) {
    guard let id = message["requestId"] as? String, UUID(uuidString: id) != nil,
      let json = message["request"] as? String, json.utf8.count <= 32_000 else {
      replyHandler(["response": #"{"ok":false,"error":"Invalid Watch request."}"#])
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self else {
        replyHandler(["response": #"{"ok":false,"error":"Open Wrist Lab on your iPhone."}"#])
        return
      }
      guard self.replies[id] == nil else {
        replyHandler(["response": #"{"ok":false,"error":"This reply is still being sent.","uncertain":true}"#])
        return
      }
      self.replies[id] = replyHandler
      let timeout = DispatchWorkItem { [weak self] in
        self?.complete(id, json: #"{"ok":false,"error":"Open Wrist Lab on your iPhone and try again. Check your thread before retrying a reply.","uncertain":true}"#)
      }
      self.timers[id] = timeout
      DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: timeout)
      self.emit(id, json)
    }
  }

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    DispatchQueue.main.async { [weak self] in
      if let json = self?.latestSnapshot { self?.publish(json) }
    }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}
  func sessionDidDeactivate(_ session: WCSession) { session.activate() }
  func sessionWatchStateDidChange(_ session: WCSession) {
    DispatchQueue.main.async { [weak self] in
      if let json = self?.latestSnapshot { self?.publish(json) }
    }
  }
}
