import Testing
import UIKit
@testable import Circles_iOS

/// The check-in figure walks in with the bar at his right (Wes, 2026-12-09).
/// Drawn to pixels, so a tint or resize that loses the mirroring fails here.
@MainActor
struct CheckInIconTests {

    /// The bar is the tallest inked column; it must sit in the right half
    private func barIsOnTheRight(_ image: UIImage?) -> Bool {
        guard let image else { return false }
        let size = CGSize(width: 60, height: 60)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.withTintColor(.black, renderingMode: .alwaysOriginal).draw(in: CGRect(origin: .zero, size: size))
        }
        guard let cg = drawn.cgImage, let data = cg.dataProvider?.data,
              let bytes = CFDataGetBytePtr(data) else { return false }
        let perRow = cg.bytesPerRow, perPixel = cg.bitsPerPixel / 8
        var tallest = (column: 0, count: 0)
        for x in 0..<cg.width {
            var count = 0
            for y in 0..<cg.height where bytes[y * perRow + x * perPixel + 3] > 128 { count += 1 }
            if count > tallest.count { tallest = (x, count) }
        }
        return tallest.column > cg.width / 2
    }

    @Test func checkInIconHasTheBarOnTheRight() {
        #expect(barIsOnTheRight(.checkInIcon))
        #expect(barIsOnTheRight(UIImage.appSymbol(CheckInSymbol.name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold))))
        #expect(barIsOnTheRight(UIImage.appSymbol(CheckInSymbol.name, tint: .white)))
        // Bar buttons and image views resize it after it's made
        #expect(barIsOnTheRight(UIImage.checkInIcon?.withConfiguration(UIImage.SymbolConfiguration(pointSize: 22, weight: .bold))))
        #expect(barIsOnTheRight(UIImage.checkInIcon?.applyingSymbolConfiguration(UIImage.SymbolConfiguration(scale: .large))))
    }

    @Test func appleSymbolAloneHasItOnTheLeft() {
        // Guards the test itself: the unmirrored symbol must fail it
        #expect(!barIsOnTheRight(UIImage(systemName: CheckInSymbol.name)))
    }

    @Test func checkInIconIsARealSymbol() {
        // A symbol image takes the size and weight of the text beside it
        #expect(UIImage.checkInIcon?.isSymbolImage == true)
    }

    @Test func sameHeightAsApplesFigure() {
        // Centered by its alignment rect in bars and buttons: same height as
        // Apple's, so it lines up with the icons beside it
        let config = UIImage.SymbolConfiguration(pointSize: 22)
        func alignedHeight(_ image: UIImage?) -> CGFloat {
            guard let image else { return 0 }
            return image.size.height - image.alignmentRectInsets.top - image.alignmentRectInsets.bottom
        }
        let ours = alignedHeight(UIImage.appSymbol(CheckInSymbol.name, withConfiguration: config))
        let apples = alignedHeight(UIImage(systemName: CheckInSymbol.name, withConfiguration: config))
        #expect(abs(ours - apples) <= 0.5, "ours \(ours) apple \(apples)")
    }

    @Test func homeScreenAssetExists() {
        #expect(UIImage(named: CheckInSymbol.shortcutAssetName) != nil)
    }
}
