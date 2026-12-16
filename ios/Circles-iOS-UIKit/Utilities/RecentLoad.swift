import Foundation

/// One server answer shared by callers that ask one after another at launch
/// (`RefreshPacing.load` is the rule). A caller that passes `mayReuse` takes
/// the answer that just came back or waits for the one on its way; any other
/// caller is sent, and its answer replaces what is kept.
///
/// Main thread only; `fetch` may answer on any queue, completions run on main.
final class RecentLoad<Value> {
    typealias Completion = (Result<Value, Error>) -> Void

    private var last: (value: Value, at: Date)?
    private var waiters: [Completion] = []
    /// The newest request sent; only its answer is handed to waiters
    private var newest = 0
    /// Answers to requests up to this one were asked too early to keep
    private var staleThrough = 0
    private var inFlight = false

    /// The kept answer is no longer true (the person changed something):
    /// the next caller asks, and an answer already on its way is not kept.
    func invalidate() {
        last = nil
        staleThrough = newest
    }

    /// Signed out: nothing kept, and nobody is handed the last person's answer
    func reset() {
        invalidate()
        newest += 1
        staleThrough = newest
        inFlight = false
        let stranded = waiters
        waiters = []
        stranded.forEach { $0(.failure(RecentLoadError.signedOut)) }
    }

    func load(mayReuse: Bool, window: TimeInterval = RefreshPacing.launchReuse,
              fetch: (@escaping Completion) -> Void, completion: @escaping Completion) {
        switch RefreshPacing.load(mayReuse: mayReuse, answeredAt: last?.at, inFlight: inFlight, window: window) {
        case .reuse:
            if let value = last?.value {
                DispatchQueue.main.async { completion(.success(value)) }
            } else {
                send(fetch, completion)
            }
        case .wait:
            waiters.append(completion)
        case .send:
            send(fetch, completion)
        }
    }

    private func send(_ fetch: (@escaping Completion) -> Void, _ completion: @escaping Completion) {
        newest += 1
        let flight = newest
        inFlight = true
        fetch { [weak self] result in
            DispatchQueue.main.async {
                guard let self, flight == self.newest else {
                    // A newer ask went out (or sign-out): this answers its caller only
                    completion(result)
                    return
                }
                self.inFlight = false
                if case .success(let value) = result, flight > self.staleThrough {
                    self.last = (value, Date())
                }
                let waiting = self.waiters
                self.waiters = []
                completion(result)
                waiting.forEach { $0(result) }
            }
        }
    }
}

enum RecentLoadError: Error {
    /// The answer being waited for belonged to the account that signed out
    case signedOut
}
