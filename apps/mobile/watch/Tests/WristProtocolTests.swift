import Foundation
import WristProtocol

private let snapshotJSON = #"{"version":1,"updatedAt":"2026-12-10T12:00:00.000Z","threads":[{"environmentId":"environment-a","threadId":"same-thread","title":"Test project","status":"Needs input","updatedAt":"2026-12-10T12:00:00Z","connected":true,"canReply":false},{"environmentId":"environment-b","threadId":"same-thread","title":"Other machine","status":"idle","updatedAt":"2026-12-10T11:00:00Z","connected":false,"canReply":false}]}"#

func decodesPhoneSnapshotWithoutLosingEnvironmentIdentity() throws {
  let snapshot = try WristSnapshot.decode(snapshotJSON)
  try expect(snapshot.date != nil)
  try expect(snapshot.threads[0].id != snapshot.threads[1].id)
  try expect(!snapshot.threads[0].canReply)
  try expect(!snapshot.threads[1].connected)
}

func rejectsUnsupportedProtocolVersion() throws {
  do {
    _ = try WristSnapshot.decode(snapshotJSON.replacingOccurrences(of: "\"version\":1", with: "\"version\":2"))
    throw CheckFailure.failed("Unsupported protocol version was accepted")
  } catch WristProtocolError.unsupportedVersion {}
}

func pendingReplySurvivesRestartWithOriginalIdentityAndPayload() throws {
  let thread = try WristSnapshot.decode(snapshotJSON).threads[0]
  let request = WristRequest(kind: "send", thread: thread, text: "Please continue.")
  let restored = try JSONDecoder().decode(WristRequest.self, from: JSONEncoder().encode(request))
  try expect(restored == request)
  try expect(restored.belongs(to: thread))
  try expect(restored.createdAt != nil)
  let wire = try JSONSerialization.jsonObject(with: Data(restored.json().utf8)) as? [String: Any]
  try expect(wire?["version"] as? Int == 1)
  try expect(wire?["requestId"] as? String == request.requestId)
}

func decodesCachedAndTruncatedPhoneResponse() throws {
  let thread = try WristSnapshot.decode(snapshotJSON).threads[0]
  let json = #"{"ok":true,"detail":{"thread":THREAD,"text":"Response…","truncated":true,"cached":true}}"#
    .replacingOccurrences(of: "THREAD", with: String(decoding: try JSONEncoder().encode(thread), as: UTF8.self))
  let response = try JSONDecoder().decode(WristResponse.self, from: Data(json.utf8))
  try expect(response.ok)
  try expect(response.detail?.cached == true)
  try expect(response.detail?.truncated == true)
}

private enum CheckFailure: Error { case failed(String) }
private func expect(_ value: Bool, file: StaticString = #filePath, line: UInt = #line) throws {
  if !value { throw CheckFailure.failed("Assertion failed at \(file):\(line)") }
}

@main struct ProtocolChecks {
  static func main() throws {
    try decodesPhoneSnapshotWithoutLosingEnvironmentIdentity()
    try rejectsUnsupportedProtocolVersion()
    try pendingReplySurvivesRestartWithOriginalIdentityAndPayload()
    try decodesCachedAndTruncatedPhoneResponse()
    print("4 Swift protocol checks passed")
  }
}
