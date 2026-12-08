import CoreGraphics
import Foundation
import Testing
@testable import Circles_iOS

/// Chat photos and videos: what the + menu offers and says
struct ChatMediaPlanTests {
    private func allowance(premium: Bool, photosLeft: Int, videosLeft: Int = 0, enabled: Bool? = true) -> ChatMediaAllowance {
        let photoLimit = premium ? 300 : 15
        let videoLimit = premium ? 60 : 0
        return ChatMediaAllowance(
            isPremium: premium,
            photos: .init(used: photoLimit - photosLeft, limit: photoLimit, left: photosLeft),
            videos: .init(used: videoLimit - videosLeft, limit: videoLimit, left: videosLeft),
            videoMaxSeconds: 15, premium: .init(photos: 300, videos: 60), enabled: enabled)
    }

    @Test func freeSendsPhotosButVideosArePremium() {
        let free = allowance(premium: false, photosLeft: 3)
        #expect(ChatMediaPlan.photoGate(free) == .allowed)
        #expect(ChatMediaPlan.videoGate(free) == .premiumRequired)
        #expect(ChatMediaPlan.allowanceLine(free) == "3 of 15 photos left this month")
    }

    @Test func freeOutOfPhotosIsOfferedPremium() {
        #expect(ChatMediaPlan.photoGate(allowance(premium: false, photosLeft: 0)) == .premiumRequired)
    }

    @Test func premiumSendsBothUntilUsedUp() {
        let p = allowance(premium: true, photosLeft: 10, videosLeft: 2)
        #expect(ChatMediaPlan.photoGate(p) == .allowed)
        #expect(ChatMediaPlan.videoGate(p) == .allowed)
        #expect(ChatMediaPlan.allowanceLine(p) == "10 of 300 photos, 2 of 60 videos left this month")
        #expect(ChatMediaPlan.videoGate(allowance(premium: true, photosLeft: 1, videosLeft: 0)) == .usedUp)
        #expect(ChatMediaPlan.photoGate(allowance(premium: true, photosLeft: 0, videosLeft: 1)) == .usedUp)
    }

    @Test func pausedOrUnknownOffersNothing() {
        #expect(ChatMediaPlan.photoGate(nil) == .unavailable)
        #expect(ChatMediaPlan.videoGate(allowance(premium: true, photosLeft: 5, videosLeft: 5, enabled: false)) == .unavailable)
        #expect(ChatMediaPlan.allowanceLine(nil) == nil)
    }

    @Test func photosShrinkToFitAndNeverGrow() {
        #expect(ChatMediaPlan.fittedSize(CGSize(width: 4032, height: 3024), maxSide: 1600) == CGSize(width: 1600, height: 1200))
        #expect(ChatMediaPlan.fittedSize(CGSize(width: 800, height: 600), maxSide: 1600) == CGSize(width: 800, height: 600))
        #expect(ChatMediaPlan.fittedSize(.zero, maxSide: 1600) == .zero)
    }

    @Test func durationReadsLikeAClock() {
        #expect(ChatMediaPlan.durationText(14.8) == "0:15")
        #expect(ChatMediaPlan.durationText(3) == "0:03")
    }

    @Test func allowanceDecodesFromTheServer() throws {
        let json = """
        {"month":"2026-12","isPremium":false,"photos":{"used":2,"limit":15,"left":13},
         "videos":{"used":0,"limit":0,"left":0},"videoMaxSeconds":15,"premium":{"photos":300,"videos":60},"enabled":true}
        """
        let a = try JSONDecoder().decode(ChatMediaAllowance.self, from: Data(json.utf8))
        #expect(a.photos.left == 13)
        #expect(ChatMediaPlan.videoGate(a) == .premiumRequired)
    }
}
