import Testing
@testable import Circles_iOS

/// The first run's report to the server (2026-12-11): the ids the server
/// accepts, and which screen counts as "still up" when the app goes away.
struct FirstRunTelemetryTests {
    @Test func stepIdsMatchTheServer() {
        #expect(FirstRunTelemetry.Step.allCases.map(\.rawValue) == [
            "first_name", "first_favorite", "first_favorite_result", "first_people", "first_location",
            "first_photos", "first_more_places", "first_notifications"
        ])
        #expect(FirstRunTelemetry.event(.favorite, .savedPopular) == ["step": "first_favorite", "surface": "first_run", "kind": "saved_popular"])
    }

    @Test func theScreenStillUpForLeftTheApp() {
        #expect(FirstRunTelemetry.screenAfter(.favorite, .shown, current: nil) == .favorite)
        // Searching doesn't finish the screen; skipping or saving does
        #expect(FirstRunTelemetry.screenAfter(.favorite, .searched, current: .favorite) == .favorite)
        #expect(FirstRunTelemetry.screenAfter(.favorite, .skipped, current: .favorite) == nil)
        #expect(FirstRunTelemetry.screenAfter(.favorite, .savedPopular, current: .favorite) == nil)
        // A late answer from another screen leaves the one up alone
        #expect(FirstRunTelemetry.screenAfter(.location, .allowed, current: .people) == .people)
        #expect(FirstRunTelemetry.screenAfter(.people, .followed, current: .people) == .people)
    }
}
