import Foundation
import FavWidgets
import FavWidgetsCore

/// The store handed to the package's `WidgetRemindersRestore` on return to
/// the app. The restore reads six documents one at a time, which was six
/// `widgets/data/<id>` requests on every app switch (capacity audit,
/// 2026-12-16); this reads them in one `load(ids:)` and answers each single
/// read from that. Saves and any other document go straight to the wrapped
/// store (the cached one, so offline behaviour is unchanged).
final class WidgetRemindersBatchStore: WidgetDataStore {

    /// The documents `WidgetRemindersRestore.refreshAll` reads: Motivation,
    /// Water, Meds, Sleep Sounds (bedtime), Last Time, Return Window. A
    /// document the package adds later is still read, on its own request;
    /// `WidgetRemindersBatchStoreTests` fails until it is listed here.
    static let documentIds = [MotivationLog.documentId, WaterLog.documentId, MedQuickLog.widgetId,
                              "sleepsounds", "lasttime", "returnwindow"]

    private let inner: WidgetDataStore
    private let ids: [String]
    private let lock = NSLock()
    private var batch: Task<[String: WidgetDocument], Error>?
    /// Documents saved through this store since the batch was read
    private var saved: [String: WidgetDocument] = [:]

    init(wrapping inner: WidgetDataStore, ids: [String] = WidgetRemindersBatchStore.documentIds) {
        self.inner = inner
        self.ids = ids
    }

    /// Whether the one batched read came back (false: never asked, or failed)
    func batchSucceeded() async -> Bool {
        guard let batch = withLock({ self.batch }) else { return false }
        return (try? await batch.value) != nil
    }

    func load(ids: [String]) async throws -> [String: WidgetDocument] {
        try await inner.load(ids: ids)
    }

    func load(id: String) async throws -> WidgetDocument? {
        guard ids.contains(id) else { return try await inner.load(id: id) }
        if let document = withLock({ saved[id] }) { return document }
        // A failed batch throws for every document: "couldn't read" must not
        // look like "never saved"
        return try await theBatch().value[id]
    }

    func save(id: String, document: WidgetDocument) async throws -> WidgetDocument {
        let stored = try await inner.save(id: id, document: document)
        withLock { saved[id] = stored }
        return stored
    }

    private func theBatch() -> Task<[String: WidgetDocument], Error> {
        withLock {
            if let batch { return batch }
            let inner = self.inner, ids = self.ids
            let task = Task { try await inner.load(ids: ids) }
            batch = task
            return task
        }
    }

    private func withLock<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }
}
