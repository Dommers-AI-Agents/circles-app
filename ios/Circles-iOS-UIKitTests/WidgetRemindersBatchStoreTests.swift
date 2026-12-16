import Foundation
import Testing
import FavWidgets
import FavWidgetsCore
@testable import Circles_iOS

/// The reminders restore on return to the app reads its documents in one
/// request, not one each.
struct WidgetRemindersBatchStoreTests {
    /// Records what reaches the wrapped store
    private final class RecordingStore: WidgetDataStore, @unchecked Sendable {
        private let lock = NSLock()
        private var _batches: [[String]] = []
        private var _singles: [String] = []
        private var _saves: [String] = []
        var documents: [String: WidgetDocument] = [:]
        var batchError: Error?

        var batches: [[String]] { lock.lock(); defer { lock.unlock() }; return _batches }
        var singles: [String] { lock.lock(); defer { lock.unlock() }; return _singles }
        var saves: [String] { lock.lock(); defer { lock.unlock() }; return _saves }

        private func note(_ record: () -> Void) { lock.lock(); record(); lock.unlock() }

        func load(ids: [String]) async throws -> [String: WidgetDocument] {
            note { _batches.append(ids) }
            if let batchError { throw batchError }
            return documents.filter { ids.contains($0.key) }
        }
        func load(id: String) async throws -> WidgetDocument? {
            note { _singles.append(id) }
            return documents[id]
        }
        func save(id: String, document: WidgetDocument) async throws -> WidgetDocument {
            note { _saves.append(id) }
            return WidgetDocument(version: document.version + 1, payload: document.payload,
                                  schemaVersion: document.schemaVersion, updatedAt: nil)
        }
    }

    private func document(_ text: String, version: Int = 1) -> WidgetDocument {
        WidgetDocument(version: version, payload: Data(text.utf8), schemaVersion: 1, updatedAt: nil)
    }

    @Test func everySingleReadIsAnsweredFromOneBatch() async throws {
        let inner = RecordingStore()
        inner.documents = ["water": document("w"), "meds": document("m")]
        let store = WidgetRemindersBatchStore(wrapping: inner)
        #expect(try await store.load(id: "water")?.payload == Data("w".utf8))
        #expect(try await store.load(id: "meds")?.payload == Data("m".utf8))
        // Never saved: absent, not an error
        #expect(try await store.load(id: "lasttime") == nil)
        #expect(inner.batches == [WidgetRemindersBatchStore.documentIds])
        #expect(inner.singles.isEmpty)
        #expect(await store.batchSucceeded())
    }

    @Test func aFailedBatchThrowsInsteadOfLookingLikeNoDocument() async {
        let inner = RecordingStore()
        inner.batchError = WidgetDataStoreError.network("offline")
        let store = WidgetRemindersBatchStore(wrapping: inner)
        await #expect(throws: (any Error).self) { try await store.load(id: "water") }
        await #expect(throws: (any Error).self) { try await store.load(id: "meds") }
        // One try, not one per document
        #expect(inner.batches.count == 1)
        #expect(inner.singles.isEmpty)
        #expect(await !store.batchSucceeded())
    }

    @Test func aDocumentOutsideTheListIsReadOnItsOwn() async throws {
        let inner = RecordingStore()
        inner.documents = ["habits": document("h")]
        let store = WidgetRemindersBatchStore(wrapping: inner)
        #expect(try await store.load(id: "habits")?.payload == Data("h".utf8))
        #expect(inner.singles == ["habits"])
        #expect(inner.batches.isEmpty)
    }

    @Test func aSaveGoesThroughAndIsWhatTheNextReadReturns() async throws {
        let inner = RecordingStore()
        inner.documents = ["water": document("old", version: 3)]
        let store = WidgetRemindersBatchStore(wrapping: inner)
        _ = try await store.load(id: "water")
        let saved = try await store.save(id: "water", document: document("new", version: 3))
        #expect(inner.saves == ["water"])
        #expect(saved.version == 4)
        #expect(try await store.load(id: "water")?.payload == Data("new".utf8))
        #expect(inner.batches.count == 1)
    }

    /// The package decides which documents the restore reads. If it adds
    /// one, this fails until `documentIds` lists it (it would still work,
    /// as one more request per return to the app).
    @Test func theRestoreReadsNothingOutsideTheBatch() async {
        let inner = RecordingStore()
        let store = WidgetRemindersBatchStore(wrapping: inner)
        await WidgetRemindersRestore.refreshAll(store: store, quietHours: nil)
        #expect(inner.singles.isEmpty)
        #expect(inner.batches == [WidgetRemindersBatchStore.documentIds])
        #expect(inner.saves.isEmpty)
    }
}
