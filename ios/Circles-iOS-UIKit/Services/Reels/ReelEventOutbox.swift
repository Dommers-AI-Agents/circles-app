import UIKit

/// Reels for You watch events waiting to reach the server (2026-12-15). Like
/// PlacePhotoOutbox: written to the phone (Application Support) BEFORE the
/// request, removed only when the server has them (a resent batch is a
/// no-op there), retried when the signal or the app comes back. Never
/// dropped: watching is the person's data.
final class ReelEventOutbox {
    static let shared = ReelEventOutbox()

    private struct Batch: Codable {
        let id: String
        let createdAt: Date
        /// JSON-encoded events (they're [String: Any] on the way in)
        let events: Data
    }

    private let queue = DispatchQueue(label: "ReelEventOutbox")
    private var pending: [[String: Any]] = []
    private var pendingSince: Date?
    private var batches: [Batch] = []
    private var isSending = false
    private var observers: [NSObjectProtocol] = []

    private let fileURL: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("ReelEventOutbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("batches.json")
    }()

    private init() {
        batches = (try? Data(contentsOf: fileURL)).flatMap { try? JSONDecoder().decode([Batch].self, from: $0) } ?? []
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .networkReachabilityDidChange, object: nil, queue: .main) { [weak self] note in
            if (note.userInfo?[NetworkMonitor.isConnectedKey] as? Bool) ?? NetworkMonitor.shared.isConnected { self?.send() }
        })
        observers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.send()
        })
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.flush(.leaving)
        })
    }

    /// One finished reel. Strong signals (Not for me, Hide, Report, Like) go at once.
    func add(_ event: [String: Any], strong: Bool = false) {
        queue.async {
            if self.pending.isEmpty { self.pendingSince = Date() }
            self.pending.append(event)
            self.flushLocked(strong ? .strongSignal : .added)
        }
    }

    func flush(_ trigger: ReelFlushPolicy.Trigger) {
        queue.async { self.flushLocked(trigger) }
    }

    private func flushLocked(_ trigger: ReelFlushPolicy.Trigger) {
        guard ReelFlushPolicy.shouldFlush(pending: pending.count, oldest: pendingSince, now: Date(), trigger: trigger) else { return }
        guard let data = try? JSONSerialization.data(withJSONObject: pending) else { pending.removeAll(); return }
        let id = UUID().uuidString.replacingOccurrences(of: "-", with: "")
        batches.append(Batch(id: id, createdAt: Date(), events: data))
        pending.removeAll()
        pendingSince = nil
        persist()
        DispatchQueue.main.async { self.send() }
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(batches) { try? data.write(to: fileURL, options: .atomic) }
    }

    /// Sends waiting batches one at a time, oldest first.
    func send() {
        queue.async {
            guard !self.isSending, let next = self.batches.first,
                  let events = (try? JSONSerialization.jsonObject(with: next.events)) as? [[String: Any]] else { return }
            self.isSending = true
            ReelsService.shared.sendEvents(batchId: next.id, events: events) { ok in
                self.queue.async {
                    self.isSending = false
                    guard ok else { return }   // kept; tried again on signal / foreground
                    self.batches.removeAll { $0.id == next.id }
                    self.persist()
                    if !self.batches.isEmpty { DispatchQueue.main.async { self.send() } }
                }
            }
        }
    }
}
