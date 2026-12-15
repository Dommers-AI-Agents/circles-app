import Testing
import UIKit
@testable import Circles_iOS

/// Photos are never cut off in frames (Wes, 2026-12-15): a tall photo in a wide
/// frame is fitted over a blurred fill; a photo the frame's shape just fills.
struct FittedImageViewTests {
    @Test func fitsOnlyWhenTheShapesDiffer() {
        // Computed first: #expect's call decomposition mis-evaluated these inline
        let fourThree: CGFloat = 4.0 / 3.0
        let portraitInActivity = FittedImageView.needsFitting(imageAspect: 0.75, frameAspect: 1.6)
        let portraitInStrip = FittedImageView.needsFitting(imageAspect: 0.75, frameAspect: fourThree)
        let sameShape = FittedImageView.needsFitting(imageAspect: fourThree, frameAspect: fourThree)
        let nearlySame = FittedImageView.needsFitting(imageAspect: 1.5, frameAspect: 1.6)
        let noShape = FittedImageView.needsFitting(imageAspect: 0, frameAspect: 1.6)
        #expect(portraitInActivity == true)
        #expect(portraitInStrip == true)
        #expect(sameShape == false)
        #expect(nearlySame == false)
        #expect(noShape == false)
    }

    @Test func placeholdersAndEmptyFramesAreDrawnPlainly() {
        #expect(!FittedImageView.needsFitting(image: UIImage(systemName: "photo"), in: CGSize(width: 300, height: 180)))
        #expect(!FittedImageView.needsFitting(image: nil, in: CGSize(width: 300, height: 180)))
        let tall = UIGraphicsImageRenderer(size: CGSize(width: 30, height: 40)).image { _ in }
        #expect(FittedImageView.needsFitting(image: tall, in: CGSize(width: 300, height: 180)))
        #expect(!FittedImageView.needsFitting(image: tall, in: .zero))
    }
}
