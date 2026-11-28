import Foundation

/// A new account's first look at the app after the App Clip saved a store
/// (Wes, 2026-11-28: "show them around Port Coffee's page and then show them
/// where it's saved (the circle), and on the finish on the home page map
/// having Port Coffee selected. When they are done, the regular new user
/// tutorial should start"). Pure; no UIKit, no services.
struct ClipStoreWalkPlan: Equatable {
    enum Step: Equatable {
        /// The store's page: confetti, then its guide (bell, rewards)
        case storePage
        /// The circle the clip saved it in, with "See <store> on your map"
        case savedCircle
        /// Home's map around the store, its pin selected
        case homeMap
        /// The usual first run (name, Face ID, people, location, photos,
        /// notifications), then the home tutorial
        case firstRun
    }

    let steps: [Step]

    /// - Parameters:
    ///   - isNewAccount: signed in for the first time in the clip. Someone
    ///     already on FavCircles skips the circle and map, and still gets the
    ///     first run's checks (each step only asks what this install needs).
    ///   - hasCircle: the clip's save says which circle it went in
    ///   - hasLocation: the store has a spot to show on the map
    init(isNewAccount: Bool, hasCircle: Bool, hasLocation: Bool) {
        guard isNewAccount else {
            steps = [.storePage, .firstRun]
            return
        }
        var steps: [Step] = [.storePage]
        if hasCircle { steps.append(.savedCircle) }
        if hasLocation { steps.append(.homeMap) }
        steps.append(.firstRun)
        self.steps = steps
    }

    /// The step after `step`, or nil at the end
    func step(after step: Step) -> Step? {
        guard let index = steps.firstIndex(of: step), index + 1 < steps.count else { return nil }
        return steps[index + 1]
    }
}
