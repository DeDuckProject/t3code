import SwiftUI

@main
struct WristApp: App {
  @StateObject private var store = WristStore()
  @Environment(\.scenePhase) private var scenePhase

  var body: some Scene {
    WindowGroup {
      ThreadListView()
        .environmentObject(store)
        .tint(.mint)
        .onChange(of: scenePhase) { _, phase in
          if phase == .active { Task { await store.refresh() } }
        }
    }
  }
}

private struct ThreadListView: View {
  @EnvironmentObject private var store: WristStore
  @State private var reviewingPending = false

  private var pendingThread: WristThread? {
    guard let pending = store.pendingReply,
      let environmentId = pending.environmentId, let threadId = pending.threadId else { return nil }
    return store.snapshot?.threads.first(where: { pending.belongs(to: $0) }) ?? WristThread(
      environmentId: environmentId, threadId: threadId, title: "Pending reply",
      status: "unknown", updatedAt: pending.createdAt ?? "", connected: false, canReply: false
    )
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          HStack(spacing: 6) {
            Image(systemName: store.reachable ? "iphone.radiowaves.left.and.right" : "iphone.slash")
            Text(store.reachable ? "Phone reachable" : "Saved on watch")
          }
          .font(.caption2)
          .foregroundStyle(.secondary)
          if let date = store.snapshot?.date {
            Text("Synced \(date, style: .relative) ago")
              .font(.caption2).foregroundStyle(.secondary)
          }
        }
        if pendingThread != nil {
          Button { reviewingPending = true } label: {
            Label("Review pending reply", systemImage: "paperplane.badge.clock")
          }
        }
        if let threads = store.snapshot?.threads, !threads.isEmpty {
          ForEach(threads) { thread in
            NavigationLink {
              ThreadDetailView(thread: thread)
            } label: {
              VStack(alignment: .leading, spacing: 5) {
                Text(thread.title).font(.headline).lineLimit(2)
                ThreadStatusView(thread: thread)
              }
              .padding(.vertical, 3)
            }
          }
        } else {
          VStack(alignment: .leading, spacing: 8) {
            Image(systemName: "bubble.left.and.text.bubble.right").font(.title2).foregroundStyle(.mint)
            Text("Your work, at a glance").font(.headline)
            Text("Open Wrist Lab on your iPhone and pair it with your T3 environment. Your 20 most recent threads will appear here.")
              .font(.caption).foregroundStyle(.secondary)
          }.padding(.vertical, 8)
        }
        if let error = store.error {
          Text(error).font(.caption2).foregroundStyle(.orange)
        }
        Button { Task { await store.refresh() } } label: {
          Label(store.refreshing ? "Refreshing…" : "Refresh", systemImage: "arrow.clockwise")
        }.disabled(store.refreshing)
        Text("Unofficial companion for T3 Code")
          .font(.caption2).foregroundStyle(.secondary)
      }
      .navigationTitle("Wrist")
      .sheet(isPresented: $reviewingPending) {
        if let pendingThread { ReplyView(thread: pendingThread, onSent: {}) }
      }
      .onChange(of: store.pendingReply) { _, pending in
        if pending == nil { reviewingPending = false }
      }
    }
  }
}

private struct ThreadStatusView: View {
  let thread: WristThread
  private var needsInput: Bool { thread.status == "Needs input" || thread.status == "waiting" }
  private var working: Bool { ["running", "starting", "preparing", "queued"].contains(thread.status) }

  var body: some View {
    HStack(spacing: 5) {
      Image(systemName: !thread.connected ? "wifi.slash" : needsInput ? "hand.raised.fill" : working ? "circle.dotted" : "circle.fill")
        .font(.system(size: 9))
      Text(thread.connected ? thread.status.capitalized : "Offline · saved status")
        .font(.caption2)
    }
    .foregroundStyle(!thread.connected ? Color.secondary : needsInput ? .orange : working ? .mint : .secondary)
    .accessibilityElement(children: .combine)
  }
}

private struct ThreadDetailView: View {
  @EnvironmentObject private var store: WristStore
  let thread: WristThread
  @State private var composing = false
  @State private var loading = false
  @State private var sent = false

  private var current: WristThread {
    store.snapshot?.threads.first(where: { $0.id == thread.id }) ?? thread
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        Text(current.title).font(.headline)
        ThreadStatusView(thread: current)
        Button {
          composing = true
        } label: {
          Label(store.pendingReply?.belongs(to: thread) == true ? "Review pending reply" : "Reply", systemImage: "mic")
        }
        .buttonStyle(.borderedProminent)
        .disabled(store.pendingReply?.belongs(to: thread) != true && (!store.reachable || !current.canReply))
        if let detail = store.details[thread.id] {
          Text(detail.cached ? "SAVED RESPONSE" : "LAST FETCHED RESPONSE").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary)
          Text(detail.text).font(.body)
          if detail.truncated { Text("Response shortened. Read the full response on your phone.").font(.caption2).foregroundStyle(.secondary) }
        } else {
          Text(loading ? "Loading response…" : "Refresh to read the latest response.")
            .font(.caption).foregroundStyle(.secondary)
        }
        if current.status == "Needs input" || current.status == "waiting" {
          Label("Handle approvals and questions on your iPhone.", systemImage: "iphone")
            .font(.caption2).foregroundStyle(.orange)
        }
        if sent { Label("Reply accepted", systemImage: "checkmark.circle.fill").font(.caption).foregroundStyle(.mint) }
        if let error = store.error { Text(error).font(.caption2).foregroundStyle(.orange) }
        Button { Task { await reload() } } label: {
          Label("Refresh response", systemImage: "arrow.clockwise")
        }.disabled(loading || !store.reachable)
        if !store.reachable { Text("Open Wrist Lab on your iPhone for live actions.").font(.caption2).foregroundStyle(.secondary) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 8)
    }
    .navigationTitle("Thread")
    .task { await reload() }
    .sheet(isPresented: $composing) {
      ReplyView(thread: current) { sent = true }
    }
  }

  private func reload() async {
    guard !loading else { return }
    loading = true
    await store.load(thread)
    loading = false
  }
}

private struct ReplyView: View {
  @EnvironmentObject private var store: WristStore
  @Environment(\.dismiss) private var dismiss
  let thread: WristThread
  let onSent: () -> Void
  @State private var text = ""
  @State private var confirmDiscard = false

  private var pending: Bool { store.pendingReply?.belongs(to: thread) == true }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Text(thread.title).font(.caption).foregroundStyle(.secondary).lineLimit(2)
          if !pending {
            TextField("Dictate or type a reply", text: $text, axis: .vertical)
              .disabled(store.sending)
          }
          if !text.isEmpty { Text(text).font(.body).fixedSize(horizontal: false, vertical: true) }
          Text("\(text.utf16.count)/2,000").font(.caption2).foregroundStyle(.secondary)
          Text("Replies use this thread’s existing permissions and queue after any active turn.")
            .font(.caption2).foregroundStyle(.secondary)
          if let error = store.error { Text(error).font(.caption2).foregroundStyle(.orange) }
          Button {
            Task {
              if await store.send(text, to: thread) { onSent(); dismiss() }
            }
          } label: {
            Label(store.sending ? "Sending…" : pending ? "Retry same reply" : "Send reply", systemImage: "paperplane.fill")
          }
          .buttonStyle(.borderedProminent)
          .disabled(store.sending || !store.reachable || !thread.canReply || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.utf16.count > 2000)
          if pending {
            Button("Discard pending reply", role: .destructive) { confirmDiscard = true }
              .disabled(store.sending)
          }
        }.padding(.horizontal, 8)
      }
      .navigationTitle("Reply")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } } }
      .onAppear { if let saved = store.pendingReply, saved.belongs(to: thread) { text = saved.text ?? "" } }
      .confirmationDialog("This reply may already have reached T3. Check your phone before composing it again.", isPresented: $confirmDiscard, titleVisibility: .visible) {
        Button("Discard", role: .destructive) { store.discardPendingReply(); dismiss() }
      }
    }
  }
}
