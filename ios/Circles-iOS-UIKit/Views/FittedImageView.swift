import UIKit

/// A photo that is never cut off (Wes, 2026-12-15: "Is there a way to make it
/// fit in the frame fully? … not cut off in the smaller frames"). The whole
/// picture shows at its own shape; the rest of the frame is the same photo,
/// filled and blurred, so a tall photo in a wide frame has soft edges in its
/// own colours instead of bars (no flat blank backgrounds).
///
/// A drop-in UIImageView: set `image` as usual. When the photo's shape is
/// close to the frame's (within ~12%) it simply fills, as before; symbol
/// placeholders are drawn plainly.
final class FittedImageView: UIImageView {
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
    private let fitted = UIImageView()

    override var image: UIImage? {
        didSet {
            fitted.image = image
            setNeedsLayout()
        }
    }

    convenience init() { self.init(frame: .zero) }

    override init(frame: CGRect) {
        super.init(frame: frame)
        setUp()
    }

    override init(image: UIImage?) {
        super.init(image: image)
        setUp()
        fitted.image = image
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setUp()
    }

    private func setUp() {
        contentMode = .scaleAspectFill
        clipsToBounds = true
        fitted.contentMode = .scaleAspectFit
        fitted.clipsToBounds = true
        blur.isUserInteractionEnabled = false
        fitted.isUserInteractionEnabled = false
        addSubview(blur)
        addSubview(fitted)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        blur.frame = bounds
        fitted.frame = bounds
        let show = Self.needsFitting(image: image, in: bounds.size)
        blur.isHidden = !show
        fitted.isHidden = !show
    }

    /// Whether the photo would lose a noticeable part by filling this frame. Pure.
    static func needsFitting(image: UIImage?, in frame: CGSize) -> Bool {
        guard let image, !image.isSymbolImage, image.size.width > 0, image.size.height > 0,
              frame.width > 0, frame.height > 0 else { return false }
        return needsFitting(imageAspect: image.size.width / image.size.height, frameAspect: frame.width / frame.height)
    }

    static func needsFitting(imageAspect: CGFloat, frameAspect: CGFloat) -> Bool {
        guard imageAspect > 0, frameAspect > 0 else { return false }
        return abs(imageAspect - frameAspect) / frameAspect > 0.12
    }
}
