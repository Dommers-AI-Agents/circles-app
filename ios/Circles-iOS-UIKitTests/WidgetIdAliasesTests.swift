import Testing
@testable import Circles_iOS

/// Sleep Score and Heartbeat merged into Health & Body (2026-12-11): old links open the new widget.
struct WidgetIdAliasesTests {
    @Test func mergedIdsOpenHealthAndBody() {
        #expect(WidgetIdAliases.current("sleep") == "health")
        #expect(WidgetIdAliases.current("heartbeat") == "health")
        #expect(WidgetIdAliases.current("water") == "water")
    }
}
