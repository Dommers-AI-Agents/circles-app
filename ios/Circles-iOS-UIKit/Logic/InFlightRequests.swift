import Foundation

/// Identical GETs asked while one is already on its way share its answer
/// (capacity audit, 2026-12-16: a launch sent `GET connections` 3-4 times).
/// `APIService` keeps one of these behind its lock; this is the bookkeeping.
///
/// - Same request = same key: method, path, query, answer type and sign-in.
///   A new sign-in has a new key, so one person's answer never reaches the
///   next.
/// - A caller that cancels only leaves; the request itself is cancelled when
///   nobody is left waiting.
/// - A read asked after a write finished never joins one sent before it
///   (`somethingChanged`), so a refresh after the person's own action is a
///   fresh answer.
/// - A flight older than `longestJoin` is not joined: one that somehow never
///   answers must not swallow every later request.
///
/// Pure: no UIKit, no services.
struct InFlightRequests<Waiter> {

    /// Past this age a flight is left to finish alone
    static var longestJoin: TimeInterval { 90 }

    enum Entry: Equatable {
        /// Nothing to share with: send the request, as flight `flight`
        case lead(flight: Int, caller: Int)
        /// One is on its way: wait for its answer
        case joined(flight: Int, caller: Int)

        var flight: Int {
            switch self { case .lead(let flight, _), .joined(let flight, _): return flight }
        }
        var caller: Int {
            switch self { case .lead(_, let caller), .joined(_, let caller): return caller }
        }
    }

    private struct Flight {
        let key: String
        let epoch: Int
        let startedAt: Date
        var waiters: [(caller: Int, waiter: Waiter)]
    }

    private var flights: [Int: Flight] = [:]
    /// The flight a new caller with this key may join
    private var joinable: [String: Int] = [:]
    private var epoch = 0
    private var nextId = 0

    /// The key two requests share when they are the same request. nil = not
    /// shared: only GETs are, and not ones with their own headers (the answer
    /// may depend on them).
    static func key(method: String, endpoint: String, query: String, hasHeaders: Bool,
                    requiresAuth: Bool, signIn: Int, answerType: String) -> String? {
        guard method.uppercased() == "GET", !hasHeaders else { return nil }
        return "\(endpoint)?\(query)|\(requiresAuth ? "auth\(signIn)" : "open")|\(answerType)"
    }

    /// Whether a finished request may have changed what later reads return.
    /// Reads never do, and `places/batch` is a read sent as a POST (its
    /// circle ids do not fit a query string): counting it as a write stopped
    /// launch's GETs from sharing while it was out.
    static func changesServer(method: String, endpoint: String) -> Bool {
        if method.uppercased() == "GET" { return false }
        return endpoint != "places/batch"
    }

    /// A write finished, or the server said something changed: what is in
    /// flight now may describe the time before, so later callers ask afresh.
    mutating func somethingChanged() {
        epoch += 1
        joinable.removeAll()
    }

    mutating func enter(key: String, waiter: Waiter, now: Date = Date()) -> Entry {
        nextId += 1
        let caller = nextId
        if let id = joinable[key], let flight = flights[id], flight.epoch == epoch,
           now.timeIntervalSince(flight.startedAt) < Self.longestJoin {
            flights[id]?.waiters.append((caller, waiter))
            return .joined(flight: id, caller: caller)
        }
        nextId += 1
        let id = nextId
        flights[id] = Flight(key: key, epoch: epoch, startedAt: now, waiters: [(caller, waiter)])
        joinable[key] = id
        return .lead(flight: id, caller: caller)
    }

    /// The flight answered: everyone still waiting for it, in asking order.
    mutating func finish(flight id: Int) -> [Waiter] {
        guard let flight = flights.removeValue(forKey: id) else { return [] }
        if joinable[flight.key] == id { joinable[flight.key] = nil }
        return flight.waiters.map(\.waiter)
    }

    /// A caller cancelled. true = it was the last one waiting, so cancel the
    /// request itself (the flight is forgotten; nobody can join a dead one).
    mutating func leave(flight id: Int, caller: Int) -> Bool {
        guard var flight = flights[id] else { return false }
        flight.waiters.removeAll { $0.caller == caller }
        guard flight.waiters.isEmpty else {
            flights[id] = flight
            return false
        }
        flights[id] = nil
        if joinable[flight.key] == id { joinable[flight.key] = nil }
        return true
    }

    var flightCount: Int { flights.count }
}
