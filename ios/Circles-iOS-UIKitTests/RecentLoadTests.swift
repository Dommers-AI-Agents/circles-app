import Foundation
import Testing
@testable import Circles_iOS

/// One answer shared by launch callers that ask one after another.
@MainActor
struct RecentLoadTests {
    /// A fetch the test answers by hand
    private final class Server {
        var pending: [(Result<Int, Error>) -> Void] = []
        func fetch(_ done: @escaping (Result<Int, Error>) -> Void) { pending.append(done) }
    }

    private func drain() async {
        for _ in 0..<3 {
            await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in DispatchQueue.main.async { c.resume() } }
        }
    }

    private func value(_ result: Result<Int, Error>?) -> Int? {
        if case .success(let value)? = result { return value }
        return nil
    }

    @Test func launchCallersShareOneRequest() async {
        let server = Server(), load = RecentLoad<Int>()
        var answers: [Int?] = []
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        #expect(server.pending.count == 1)
        server.pending[0](.success(7))
        await drain()
        #expect(answers == [7, 7])
        // And one asking just after takes the same answer
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        await drain()
        #expect(server.pending.count == 1)
        #expect(answers == [7, 7, 7])
    }

    @Test func somethingThePersonDidAlwaysAsks() async {
        let server = Server(), load = RecentLoad<Int>()
        var answers: [Int?] = []
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        server.pending[0](.success(1))
        await drain()
        load.load(mayReuse: false, fetch: server.fetch) { answers.append(self.value($0)) }
        #expect(server.pending.count == 2)
        // A launch caller meanwhile waits for that newer answer, not the kept one
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        #expect(server.pending.count == 2)
        server.pending[1](.success(2))
        await drain()
        #expect(answers == [1, 2, 2])
    }

    @Test func aFailureIsNotKept() async {
        let server = Server(), load = RecentLoad<Int>()
        var answers: [Int?] = []
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        server.pending[0](.failure(NSError(domain: "t", code: 1)))
        await drain()
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        #expect(server.pending.count == 2)
        #expect(answers == [nil])
    }

    @Test func afterAChangeTheKeptAnswerIsNotReusedNorOneAlreadyOnItsWayKept() async {
        let server = Server(), load = RecentLoad<Int>()
        var answers: [Int?] = []
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        load.invalidate()
        server.pending[0](.success(1))
        await drain()
        // Asked before the change: answers its caller, but is not kept
        #expect(answers == [1])
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        #expect(server.pending.count == 2)
    }

    @Test func signOutHandsNobodyTheLastPersonsAnswer() async {
        let server = Server(), load = RecentLoad<Int>()
        var answers: [Int?] = []
        load.load(mayReuse: true, fetch: server.fetch) { _ in }
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        load.reset()
        #expect(answers == [nil])
        server.pending[0](.success(1))
        await drain()
        // The next person's first ask goes to the server
        load.load(mayReuse: true, fetch: server.fetch) { answers.append(self.value($0)) }
        #expect(server.pending.count == 2)
    }
}
