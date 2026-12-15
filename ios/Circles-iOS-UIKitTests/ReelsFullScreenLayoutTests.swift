import Testing
import UIKit
@testable import Circles_iOS

/// Reels full screen (Wes, 2026-12-15: "Each reel is not taking up the full
/// screen. And when I scroll the previous video played"): moving the same
/// reels from the Activity card into the full-screen cover must resize every
/// reel to the new frame and keep the same reel in view.
@MainActor
struct ReelsFullScreenLayoutTests {

    private func items(_ count: Int) throws -> [ReelItem] {
        try (0..<count).map { i in
            let id = String(format: "AAAAAAAAA%02d", i)
            let json = #"{"key":"yt:\#(id)","kind":"youtube","interests":[],"videoId":"\#(id)","title":"Clip \#(i)","channel":"Chan"}"#
            return try JSONDecoder().decode(ReelItem.self, from: Data(json.utf8))
        }
    }

    private func window() throws -> UIWindow {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        return window
    }

    @Test func reelsFillTheFullScreenAndKeepTheirPlace() throws {
        let window = try window()
        let host = UIViewController()
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }

        // In Activity: a 470 pt card
        let reels = ReelsForYouViewController()
        host.addChild(reels)
        reels.view.frame = CGRect(x: 8, y: 100, width: 386, height: 470)
        host.view.addSubview(reels.view)
        reels.didMove(toParent: host)
        reels.showItemsForTesting(try items(6))
        reels.view.layoutIfNeeded()
        let cardFrames = reels.pageFramesForTesting
        #expect(!cardFrames.isEmpty)
        #expect(cardFrames.allSatisfy { $0.height == 470 })

        reels.scrollToPageForTesting(2)
        reels.view.layoutIfNeeded()

        // Into the full-screen cover (what the expand button does)
        reels.willMove(toParent: nil)
        reels.view.removeFromSuperview()
        reels.removeFromParent()
        let full = ReelsFullScreenViewController(reels: reels)
        let nav = UINavigationController(rootViewController: full)
        window.rootViewController = nav
        nav.view.layoutIfNeeded()
        full.view.layoutIfNeeded()

        let height = reels.view.bounds.height
        #expect(height > 470)
        let fullFrames = reels.pageFramesForTesting
        #expect(!fullFrames.isEmpty)
        #expect(fullFrames.allSatisfy { $0.height == height && $0.width == reels.view.bounds.width })
        let fullOffset = reels.scrollOffsetForTesting
        #expect(fullOffset == 2 * height, "offset \(fullOffset), page \(height)")

        // And back to the card (X)
        full.releaseReels()
        window.rootViewController = host
        host.addChild(reels)
        reels.view.translatesAutoresizingMaskIntoConstraints = true   // the cover pinned it with constraints
        reels.view.frame = CGRect(x: 8, y: 100, width: 386, height: 470)
        host.view.addSubview(reels.view)
        reels.didMove(toParent: host)
        window.layoutIfNeeded()
        reels.view.setNeedsLayout()
        reels.view.layoutIfNeeded()
        #expect(!reels.pageFramesForTesting.isEmpty)
        #expect(reels.pageFramesForTesting.allSatisfy { $0.height == 470 })
        let backOffset = reels.scrollOffsetForTesting
        #expect(backOffset == 940, "offset \(backOffset) view \(reels.view.frame) cv \(reels.collectionBoundsForTesting)")
    }

    /// The real path: presented as a full-screen cover (cross-dissolve, the
    /// safe area arriving late), then dismissed — after the animations every
    /// reel fills its frame and the view sits exactly on the reel that was
    /// current, not between two.
    @Test func presentedCoverLandsOnOneReel() async throws {
        let window = try window()
        let host = UIViewController()
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        let reels = ReelsForYouViewController()
        host.addChild(reels)
        reels.view.frame = CGRect(x: 8, y: 100, width: 386, height: 470)
        host.view.addSubview(reels.view)
        reels.didMove(toParent: host)
        reels.showItemsForTesting(try items(6))
        reels.view.layoutIfNeeded()
        reels.scrollToPageForTesting(3)
        reels.view.layoutIfNeeded()

        reels.willMove(toParent: nil)
        reels.view.removeFromSuperview()
        reels.removeFromParent()
        let full = ReelsFullScreenViewController(reels: reels)
        let nav = UINavigationController(rootViewController: full)
        nav.modalPresentationStyle = .fullScreen
        nav.modalTransitionStyle = .crossDissolve
        host.present(nav, animated: true)
        try await Task.sleep(for: .seconds(1.5))

        let height = reels.view.bounds.height
        #expect(height > 470)
        let frames = reels.pageFramesForTesting
        let offset = reels.scrollOffsetForTesting
        #expect(offset == 3 * height, "offset \(offset), page \(height)")
        #expect(!frames.isEmpty && frames.allSatisfy { $0.height == height })
        // Exactly one reel on screen
        let onScreen = frames.filter { $0.maxY > offset + 1 && $0.minY < offset + height - 1 }
        #expect(onScreen.count == 1, "\(onScreen)")
        host.dismiss(animated: false)
    }
}
