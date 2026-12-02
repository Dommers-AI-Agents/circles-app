import Testing
import UIKit
import FavWidgets
import FavWidgetsCore
@testable import Circles_iOS

/// Widgets → Manage (Wes, 2026-12-01: "when i click manage it only shows
/// suggest a new widget"): the list gets the sheet, the card keeps its height.
@MainActor
struct WidgetsManageLayoutTests {
    @Test(arguments: [420.0, 860.0])
    func listGetsTheRoomAndTheCardStaysCardSized(height: Double) throws {
        let model = WidgetsTabModel(host: MockWidgetHost())
        let manage = HomeWidgetsManageViewController(model: model)
        let nav = UINavigationController(rootViewController: manage)
        nav.view.frame = CGRect(x: 0, y: 0, width: 402, height: height)
        nav.view.layoutIfNeeded()
        manage.view.layoutIfNeeded()
        let list = try #require(manage.children.first?.view)
        let card = try #require(manage.view.subviews.first { $0 is UIButton })
        #expect(card.frame.height < 120)
        #expect(list.frame.height > card.frame.height)
        #expect(list.frame.maxY <= card.frame.minY)
    }
}
