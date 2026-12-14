import UIKit

class BubbleView: UIView {
    
    // MARK: - Arrow Direction
    enum ArrowDirection {
        case top
        case bottom
        case left
        case right
    }
    
    // MARK: - Properties
    private var arrowDirection: ArrowDirection = .bottom
    private let arrowSize: CGSize = CGSize(width: 20, height: 10)
    private let bubbleCornerRadius: CGFloat = 12
    private let bubblePadding: CGFloat = 16
    private let maxWidth: CGFloat = 280
    
    // Callbacks
    var onNext: (() -> Void)?
    var onSkip: (() -> Void)?
    /// Tour extras (Wes, 2026-11-01): back a step, jump to the feature, the video
    var onBack: (() -> Void)?
    var onLearnMore: (() -> Void)?
    var onVideo: (() -> Void)?
    
    // MARK: - UI Elements
    private let containerView: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.primary
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let titleLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 18, weight: .semibold)
        label.textColor = .white
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let descriptionLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 14)
        label.textColor = .white.withAlphaComponent(0.9)
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let buttonStackView: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 12
        // Back and Skip share a width (setupView); the main button takes what
        // its title needs, so "Keep exploring" is never cut to "Kee…oring"
        stack.distribution = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()
    
    /// Back as wide as Skip. Off while Back is hidden: a hidden Back is zero
    /// wide, and this pulled Skip down to nothing on every first bubble
    /// (2026-12-14: "They can click skip" — the first bubble had no Skip).
    private var backLikeSkip: NSLayoutConstraint?

    private let skipButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Skip", for: .normal)
        button.setTitleColor(.white.withAlphaComponent(0.8), for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .medium)
        button.backgroundColor = .white.withAlphaComponent(0.2)
        button.layer.cornerRadius = 6
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let nextButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Next", for: .normal)
        button.setTitleColor(Constants.Colors.primary, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        button.backgroundColor = .white
        button.layer.cornerRadius = 6
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    /// "2 of 4" above the title
    private let stepLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 12, weight: .semibold)
        label.textColor = .white.withAlphaComponent(0.75)
        label.isHidden = true
        return label
    }()

    private let backButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Back", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .medium)
        button.backgroundColor = .white.withAlphaComponent(0.2)
        button.layer.cornerRadius = 6
        button.isHidden = true
        return button
    }()

    /// "Show me ›" and "▶ Watch the video" under the description
    private let linksStack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 16
        stack.alignment = .leading
        stack.isHidden = true
        return stack
    }()

    private static func linkButton(_ title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        button.contentHorizontalAlignment = .leading
        return button
    }
    private let learnMoreButton = BubbleView.linkButton("Show me \u{203A}")
    private let videoButton = BubbleView.linkButton("\u{25B6}\u{FE0E} Watch the video")

    private let arrowView: UIView = {
        let view = UIView()
        // Clear: only the triangle drawn in it shows. Filled, it was a solid
        // box that covered words whenever it landed on the bubble
        view.backgroundColor = .clear
        // Positioned by frame (updateArrowPosition), like the bubble itself
        return view
    }()
    
    private var titleTop: NSLayoutConstraint!
    private var buttonsTop: NSLayoutConstraint!

    // MARK: - Initialization
    override init(frame: CGRect) {
        super.init(frame: frame)
        setupView()
    }
    
    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setupView()
    }
    
    // MARK: - Setup
    private func setupView() {
        // The bubble is positioned by FRAME (pointTo/centerInView compute and
        // clamp it manually). translatesAutoresizingMaskIntoConstraints must
        // stay true: with it false, Auto Layout discarded the set frame on
        // the next layout pass and resolved the view to origin (0,0) — every
        // coach bubble rendered over the status bar in the top-left corner.
        alpha = 0
        
        // Add shadow
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.2
        layer.shadowOffset = CGSize(width: 0, height: 4)
        layer.shadowRadius = 12
        
        // Setup container
        addSubview(containerView)
        containerView.layer.cornerRadius = bubbleCornerRadius
        containerView.clipsToBounds = true
        
        // Add arrow
        addSubview(arrowView)
        
        // Setup content
        containerView.addSubview(titleLabel)
        containerView.addSubview(descriptionLabel)
        containerView.addSubview(buttonStackView)
        
        buttonStackView.addArrangedSubview(backButton)
        buttonStackView.addArrangedSubview(skipButton)
        buttonStackView.addArrangedSubview(nextButton)
        backButton.heightAnchor.constraint(equalToConstant: 36).isActive = true
        // Widths: the main button fits its title (with room around it) and is
        // never narrower than the others; Back and Skip split what's left
        nextButton.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
        nextButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        skipButton.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        backButton.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        // Equal widths, as before, until the main title needs more
        let sameAsSkip = backButton.widthAnchor.constraint(equalTo: skipButton.widthAnchor)
        sameAsSkip.priority = .defaultHigh
        let nextLikeSkip = nextButton.widthAnchor.constraint(equalTo: skipButton.widthAnchor)
        nextLikeSkip.priority = UILayoutPriority(740)
        NSLayoutConstraint.activate([sameAsSkip, nextLikeSkip])
        backLikeSkip = sameAsSkip
        linksStack.addArrangedSubview(learnMoreButton)
        linksStack.addArrangedSubview(videoButton)
        let filler = UIView()
        filler.setContentHuggingPriority(.defaultLow, for: .horizontal)
        linksStack.addArrangedSubview(filler)
        stepLabel.translatesAutoresizingMaskIntoConstraints = false
        linksStack.translatesAutoresizingMaskIntoConstraints = false
        containerView.addSubview(stepLabel)
        containerView.addSubview(linksStack)
        learnMoreButton.addTarget(self, action: #selector(learnMoreTapped), for: .touchUpInside)
        videoButton.addTarget(self, action: #selector(videoTapped), for: .touchUpInside)
        backButton.addTarget(self, action: #selector(backTapped), for: .touchUpInside)
        
        // Title and buttons move down when the step count / links show
        titleTop = titleLabel.topAnchor.constraint(equalTo: containerView.topAnchor, constant: bubblePadding)
        buttonsTop = buttonStackView.topAnchor.constraint(equalTo: descriptionLabel.bottomAnchor, constant: 16)

        // Setup constraints
        NSLayoutConstraint.activate([
            // Container constraints
            containerView.topAnchor.constraint(equalTo: topAnchor),
            containerView.leadingAnchor.constraint(equalTo: leadingAnchor),
            containerView.trailingAnchor.constraint(equalTo: trailingAnchor),
            containerView.bottomAnchor.constraint(equalTo: bottomAnchor),
            containerView.widthAnchor.constraint(lessThanOrEqualToConstant: maxWidth),
            
            // Step count, then title
            stepLabel.topAnchor.constraint(equalTo: containerView.topAnchor, constant: bubblePadding),
            stepLabel.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: bubblePadding),
            titleTop,
            titleLabel.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: bubblePadding),
            titleLabel.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -bubblePadding),
            
            // Description
            descriptionLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 8),
            descriptionLabel.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: bubblePadding),
            descriptionLabel.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -bubblePadding),
            
            // Links, then buttons
            linksStack.topAnchor.constraint(equalTo: descriptionLabel.bottomAnchor, constant: 10),
            linksStack.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: bubblePadding),
            linksStack.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -bubblePadding),
            buttonsTop,
            buttonStackView.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: bubblePadding),
            buttonStackView.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -bubblePadding),
            buttonStackView.bottomAnchor.constraint(equalTo: containerView.bottomAnchor, constant: -bubblePadding),
            
            skipButton.heightAnchor.constraint(equalToConstant: 36),
            nextButton.heightAnchor.constraint(equalToConstant: 36)
        ])
        
        // Add button actions
        skipButton.addTarget(self, action: #selector(skipTapped), for: .touchUpInside)
        nextButton.addTarget(self, action: #selector(nextTapped), for: .touchUpInside)
    }
    
    // MARK: - Configuration
    func configure(title: String, description: String, arrowDirection: ArrowDirection) {
        titleLabel.text = title
        descriptionLabel.text = description
        self.arrowDirection = arrowDirection
        
        // Update arrow shape based on direction
        updateArrowShape()
        
        // Show arrow by default (will be hidden in centerInView if needed)
        arrowView.isHidden = false
    }

    /// A home-tour step (2026-11-01): "2 of 4", Back after the first step,
    /// "Show me" when the step has a place to go, the video when offered.
    /// `nextTitle` is "Next", or "Done"/"Keep going" on the last of a run.
    func configureTour(title: String, description: String, arrowDirection: ArrowDirection,
                       stepText: String?, canGoBack: Bool, learnMore: Bool, video: Bool,
                       skipTitle: String = "Skip", nextTitle: String = "Next", learnMoreTitle: String? = nil) {
        configure(title: title, description: description, arrowDirection: arrowDirection)
        stepLabel.text = stepText
        stepLabel.isHidden = stepText == nil
        titleTop.isActive = false
        titleTop = stepText == nil
            ? titleLabel.topAnchor.constraint(equalTo: containerView.topAnchor, constant: bubblePadding)
            : titleLabel.topAnchor.constraint(equalTo: stepLabel.bottomAnchor, constant: 4)
        titleTop.isActive = true
        backButton.isHidden = !canGoBack
        backLikeSkip?.isActive = canGoBack
        learnMoreButton.isHidden = !learnMore
        // A screen guide's next step reads as itself ("Add a place you love ›")
        if let learnMoreTitle { learnMoreButton.setTitle("\(learnMoreTitle) \u{203A}", for: .normal) }
        videoButton.isHidden = !video
        linksStack.isHidden = !learnMore && !video
        buttonsTop.isActive = false
        buttonsTop = linksStack.isHidden
            ? buttonStackView.topAnchor.constraint(equalTo: descriptionLabel.bottomAnchor, constant: 16)
            : buttonStackView.topAnchor.constraint(equalTo: linksStack.bottomAnchor, constant: 12)
        buttonsTop.isActive = true
        skipButton.setTitle(skipTitle, for: .normal)
        nextButton.setTitle(nextTitle, for: .normal)
    }

    /// Configure as a standalone one-off hint with a single dismiss button
    /// (no Skip/Next tutorial flow). The dismiss button fires `onNext`.
    func configureHint(title: String, description: String, buttonTitle: String = "Got it", arrowDirection: ArrowDirection) {
        configure(title: title, description: description, arrowDirection: arrowDirection)
        skipButton.isHidden = true
        nextButton.setTitle(buttonTitle, for: .normal)
    }

    // MARK: - Positioning
    func pointTo(_ targetView: UIView?, in parentView: UIView) {
        // If no target view, center the bubble
        guard let targetView = targetView else {
            centerInView(parentView)
            return
        }
        
        // Get target frame in parent coordinates
        let targetFrame = targetView.convert(targetView.bounds, to: parentView)

        // Calculate bubble position based on arrow direction
        var bubbleX: CGFloat = 0
        var bubbleY: CGFloat = 0
        var arrowX: CGFloat = 0
        var arrowY: CGFloat = 0

        // Measure the content-driven size (the view is frame-positioned, so
        // layoutIfNeeded at a zero frame would measure zero)
        let bubbleSize = measuredSize(in: parentView)
        
        switch arrowDirection {
        case .top:
            // Bubble below target
            bubbleX = targetFrame.midX - bubbleSize.width / 2
            bubbleY = targetFrame.maxY + arrowSize.height + 8
            arrowX = targetFrame.midX - arrowSize.width / 2
            arrowY = targetFrame.maxY + 4
            
        case .bottom:
            // Bubble above target
            bubbleX = targetFrame.midX - bubbleSize.width / 2
            bubbleY = targetFrame.minY - bubbleSize.height - arrowSize.height - 8
            arrowX = targetFrame.midX - arrowSize.width / 2
            arrowY = targetFrame.minY - arrowSize.height - 4
            
        case .left:
            // Bubble to the right of target
            bubbleX = targetFrame.maxX + arrowSize.height + 8
            bubbleY = targetFrame.midY - bubbleSize.height / 2
            arrowX = targetFrame.maxX + 4
            arrowY = targetFrame.midY - arrowSize.width / 2
            
        case .right:
            // Bubble to the left of target
            bubbleX = targetFrame.minX - bubbleSize.width - arrowSize.height - 8
            bubbleY = targetFrame.midY - bubbleSize.height / 2
            arrowX = targetFrame.minX - arrowSize.height - 4
            arrowY = targetFrame.midY - arrowSize.width / 2
        }
        
        // Ensure bubble stays within parent bounds, below the status bar /
        // notch and above the home indicator
        let safeInsets = parentView.safeAreaInsets
        let parentBounds = parentView.bounds.inset(by: UIEdgeInsets(
            top: safeInsets.top + 8,
            left: max(16, safeInsets.left),
            bottom: safeInsets.bottom + 8,
            right: max(16, safeInsets.right)
        ))
        // No room on the asked side (a target low on the screen with the
        // bubble under it): go to the other side of the target instead of
        // sliding over it, where the pointer landed on the words (Wes,
        // 2026-12-08: "some of the words are missing")
        if arrowDirection == .top, bubbleY + bubbleSize.height > parentBounds.maxY,
           targetFrame.minY - bubbleSize.height - arrowSize.height - 8 >= parentBounds.minY {
            arrowDirection = .bottom
            updateArrowShape()
            bubbleY = targetFrame.minY - bubbleSize.height - arrowSize.height - 8
            arrowY = targetFrame.minY - arrowSize.height - 4
        } else if arrowDirection == .bottom, bubbleY < parentBounds.minY,
                  targetFrame.maxY + arrowSize.height + 8 + bubbleSize.height <= parentBounds.maxY {
            arrowDirection = .top
            updateArrowShape()
            bubbleY = targetFrame.maxY + arrowSize.height + 8
            arrowY = targetFrame.maxY + 4
        }
        bubbleX = max(parentBounds.minX, min(bubbleX, parentBounds.maxX - bubbleSize.width))
        bubbleY = max(parentBounds.minY, min(bubbleY, parentBounds.maxY - bubbleSize.height))
        
        // Position bubble
        frame = CGRect(origin: CGPoint(x: bubbleX, y: bubbleY), size: bubbleSize)

        // Still pushed over its target (no room either side): no pointer,
        // rather than one sitting on the text
        let arrowFrame = CGRect(origin: CGPoint(x: arrowX, y: arrowY), size: arrowView.frame.size)
        arrowView.isHidden = frame.intersects(arrowFrame.insetBy(dx: 2, dy: 2))
        
        // Position arrow relative to bubble
        let relativeArrowX = arrowX - bubbleX
        let relativeArrowY = arrowY - bubbleY
        
        // Update arrow constraints
        updateArrowPosition(x: relativeArrowX, y: relativeArrowY)
    }
    
    private func updateArrowShape() {
        // Remove existing sublayers
        arrowView.layer.sublayers?.forEach { $0.removeFromSuperlayer() }
        
        // Create arrow shape
        let arrowPath = UIBezierPath()
        let shapeLayer = CAShapeLayer()
        
        switch arrowDirection {
        case .top:
            arrowPath.move(to: CGPoint(x: 0, y: arrowSize.height))
            arrowPath.addLine(to: CGPoint(x: arrowSize.width / 2, y: 0))
            arrowPath.addLine(to: CGPoint(x: arrowSize.width, y: arrowSize.height))
            arrowView.frame.size = arrowSize
            
        case .bottom:
            arrowPath.move(to: CGPoint(x: 0, y: 0))
            arrowPath.addLine(to: CGPoint(x: arrowSize.width / 2, y: arrowSize.height))
            arrowPath.addLine(to: CGPoint(x: arrowSize.width, y: 0))
            arrowView.frame.size = arrowSize
            
        case .left:
            arrowPath.move(to: CGPoint(x: arrowSize.height, y: 0))
            arrowPath.addLine(to: CGPoint(x: 0, y: arrowSize.width / 2))
            arrowPath.addLine(to: CGPoint(x: arrowSize.height, y: arrowSize.width))
            arrowView.frame.size = CGSize(width: arrowSize.height, height: arrowSize.width)
            
        case .right:
            arrowPath.move(to: CGPoint(x: 0, y: 0))
            arrowPath.addLine(to: CGPoint(x: arrowSize.height, y: arrowSize.width / 2))
            arrowPath.addLine(to: CGPoint(x: 0, y: arrowSize.width))
            arrowView.frame.size = CGSize(width: arrowSize.height, height: arrowSize.width)
        }
        
        arrowPath.close()
        shapeLayer.path = arrowPath.cgPath
        shapeLayer.fillColor = Constants.Colors.primary.cgColor
        arrowView.layer.addSublayer(shapeLayer)
    }
    
    private func updateArrowPosition(x: CGFloat, y: CGFloat) {
        arrowView.frame.origin = CGPoint(x: x, y: y)
    }
    
    private func centerInView(_ parentView: UIView) {
        // Hide arrow when centered
        arrowView.isHidden = true

        let bubbleSize = measuredSize(in: parentView)

        // Center in parent view
        let centerX = (parentView.bounds.width - bubbleSize.width) / 2
        let centerY = (parentView.bounds.height - bubbleSize.height) / 2

        frame = CGRect(origin: CGPoint(x: centerX, y: centerY), size: bubbleSize)
    }

    /// Content-driven size at the width the parent allows. The bubble is
    /// frame-positioned, so sizing must come from the constraint system
    /// directly rather than from a layout pass at whatever frame it has.
    private func measuredSize(in parentView: UIView) -> CGSize {
        let fittingWidth = min(maxWidth, parentView.bounds.width - 32)
        let size = systemLayoutSizeFitting(
            CGSize(width: fittingWidth, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        )
        return CGSize(width: fittingWidth, height: size.height)
    }
    
    // MARK: - Animations
    func show() {
        UIView.animate(withDuration: 0.3, delay: 0, options: .curveEaseOut) {
            self.alpha = 1
            self.transform = CGAffineTransform(scaleX: 1.05, y: 1.05)
        } completion: { _ in
            UIView.animate(withDuration: 0.1) {
                self.transform = .identity
            }
        }
    }
    
    func dismiss(completion: (() -> Void)? = nil) {
        UIView.animate(withDuration: 0.2, delay: 0, options: .curveEaseIn) {
            self.alpha = 0
            self.transform = CGAffineTransform(scaleX: 0.95, y: 0.95)
        } completion: { _ in
            completion?()
        }
    }
    
    // MARK: - Actions
    @objc private func skipTapped() {
        onSkip?()
    }
    
    @objc private func backTapped() {
        onBack?()
    }

    @objc private func learnMoreTapped() {
        onLearnMore?()
    }

    @objc private func videoTapped() {
        onVideo?()
    }

    @objc private func nextTapped() {
        onNext?()
    }
}