import UIKit

/// The bar at the top of Activity (Reels for You, Wes 2026-12-15). In
/// Activity it opens the reels; in the reels it reads "Back to Activity",
/// with Modify beside it.
final class ReelsBarView: UIView {
    var onOpen: (() -> Void)?
    var onBack: (() -> Void)?
    var onModify: (() -> Void)?
    /// Full screen (Wes, 2026-12-15: "scroll for a while … and x out when ready")
    var onExpand: (() -> Void)?
    /// Liked reels (the clips this person hearted)
    var onLiked: (() -> Void)?
    /// Hold the bar: "Home opens on" Activity or Reels (the switcher look only)
    var onSetHomeDefault: ((_ reels: Bool) -> Void)?
    var homeOpensOnReels: (() -> Bool)?

    // The two sides of the switcher, the current one lit
    private let activitySide = SwitcherSide(title: "Activity", symbol: "person.2.fill")
    private let reelsSide = SwitcherSide(title: "Reels", symbol: "play.fill")
    private lazy var switcher: UIStackView = {
        let stack = UIStackView(arrangedSubviews: [activitySide, reelsSide])
        stack.spacing = 2
        stack.isLayoutMarginsRelativeArrangement = true
        stack.layoutMargins = UIEdgeInsets(top: 2, left: 2, bottom: 2, right: 2)
        stack.backgroundColor = UIColor.tertiarySystemFill
        stack.layer.cornerRadius = 10
        stack.layer.cornerCurve = .continuous
        stack.setContentHuggingPriority(.required, for: .horizontal)
        stack.setContentCompressionResistancePriority(.required, for: .horizontal)
        stack.isHidden = true
        return stack
    }()
    static let switcherHeight: CGFloat = 40

    private let icon = UIImageView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
    private lazy var modifyButton: UIButton = {
        // An icon beside ♡ and full screen: with the words the bar ran out of
        // room and showed "…" (Wes's screenshot, 2026-12-15)
        let button = UIButton.iconButton(systemName: "slider.horizontal.3", pointSize: 16)
        button.tintColor = Constants.Colors.primary
        button.widthAnchor.constraint(equalToConstant: 34).isActive = true
        button.heightAnchor.constraint(equalToConstant: 34).isActive = true
        button.addTarget(self, action: #selector(modifyTapped), for: .touchUpInside)
        button.accessibilityLabel = "Modify your reel interests"
        return button
    }()
    private lazy var expandButton: UIButton = {
        let button = UIButton.iconButton(systemName: "arrow.up.left.and.arrow.down.right", pointSize: 15)
        button.tintColor = Constants.Colors.primary
        button.addAction(UIAction { [weak self] _ in self?.onExpand?() }, for: .touchUpInside)
        button.accessibilityLabel = "Full screen"
        return button
    }()
    private lazy var likedButton: UIButton = {
        let button = UIButton.iconButton(systemName: "heart", pointSize: 16)
        button.tintColor = Constants.Colors.primary
        button.addAction(UIAction { [weak self] _ in self?.onLiked?() }, for: .touchUpInside)
        button.accessibilityLabel = "Liked reels"
        return button
    }()
    private let gradient = CAGradientLayer()
    private(set) var state: ReelBarState = .off
    /// Activity: one slim line (Wes, 2026-12-15: "make the reels for you bar
    /// half the size"); the reels' Back bar keeps room for Modify.
    static let slimHeight: CGFloat = 28
    static let fullHeight: CGFloat = 52
    private let text = UIStackView()
    private var iconWidth: NSLayoutConstraint!
    private var iconHeight: NSLayoutConstraint!
    private var rowTop: NSLayoutConstraint!
    private var rowBottom: NSLayoutConstraint!

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = 14
        layer.cornerCurve = .continuous
        clipsToBounds = true
        layer.insertSublayer(gradient, at: 0)
        gradient.startPoint = CGPoint(x: 0, y: 0.5)
        gradient.endPoint = CGPoint(x: 1, y: 0.5)

        icon.contentMode = .center
        icon.layer.cornerRadius = 8
        icon.clipsToBounds = true
        titleLabel.font = .systemFont(ofSize: 15, weight: .bold)
        subtitleLabel.font = .systemFont(ofSize: 12)
        subtitleLabel.numberOfLines = 1
        chevron.tintColor = .secondaryLabel
        chevron.contentMode = .scaleAspectFit

        text.addArrangedSubview(titleLabel)
        text.addArrangedSubview(subtitleLabel)
        text.axis = .vertical
        text.spacing = 1
        titleLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        subtitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let row = UIStackView(arrangedSubviews: [switcher, icon, text, UIView(), likedButton, expandButton, modifyButton, chevron])
        row.alignment = .center
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        iconWidth = icon.widthAnchor.constraint(equalToConstant: 30)
        iconHeight = icon.heightAnchor.constraint(equalToConstant: 30)
        rowTop = row.topAnchor.constraint(equalTo: topAnchor, constant: 8)
        rowBottom = row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8)
        NSLayoutConstraint.activate([
            rowTop, rowBottom,
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            iconWidth, iconHeight,
            chevron.widthAnchor.constraint(equalToConstant: 12),
            likedButton.widthAnchor.constraint(equalToConstant: 34),
            likedButton.heightAnchor.constraint(equalToConstant: 34),
            expandButton.widthAnchor.constraint(equalToConstant: 34),
            expandButton.heightAnchor.constraint(equalToConstant: 34)
        ])
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(barTapped)))
        addInteraction(UIContextMenuInteraction(delegate: self))
        isAccessibilityElement = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradient.frame = bounds
    }

    /// Slim = one line: "▶ Reels for You · Food & recipes · …"
    private func setSlim(_ slim: Bool) {
        text.axis = slim ? .horizontal : .vertical
        text.spacing = slim ? 6 : 1
        text.alignment = slim ? .firstBaseline : .fill
        titleLabel.font = .systemFont(ofSize: slim ? 13 : 15, weight: .bold)
        subtitleLabel.font = .systemFont(ofSize: slim ? 11 : 12)
        iconWidth.constant = slim ? 20 : 30
        iconHeight.constant = slim ? 20 : 30
        icon.layer.cornerRadius = slim ? 5 : 8
        rowTop.constant = slim ? 4 : 8
        rowBottom.constant = slim ? -4 : -8
        layer.cornerRadius = slim ? 10 : 14
    }

    /// The height the feed gives the bar for a state.
    static func height(for state: ReelBarState) -> CGFloat {
        switch state {
        case .off: return 0
        case .activity: return slimHeight
        case .reels: return fullHeight
        case .switcher: return switcherHeight
        }
    }

    func apply(_ next: ReelBarState) {
        state = next
        if case .switcher = next {} else {
            switcher.isHidden = true
            icon.isHidden = false
            titleLabel.isHidden = false
        }
        switch next {
        case .off:
            isHidden = true
        case .switcher(let showingReels, let subtitle):
            // The same bar in both views: only the lit side and the right end change
            isHidden = false
            setSlim(true)
            rowTop.constant = 4
            rowBottom.constant = -4
            layer.cornerRadius = 12
            switcher.isHidden = false
            icon.isHidden = true
            titleLabel.isHidden = true
            chevron.isHidden = true
            activitySide.setSelected(!showingReels)
            reelsSide.setSelected(showingReels)
            subtitleLabel.text = subtitle
            subtitleLabel.textColor = .secondaryLabel
            subtitleLabel.isHidden = showingReels
            modifyButton.isHidden = !showingReels
            expandButton.isHidden = !showingReels
            likedButton.isHidden = !showingReels
            gradient.colors = nil
            backgroundColor = Constants.Colors.secondaryBackground
            accessibilityLabel = showingReels ? "Reels. Tap for your network's activity" : "Activity. Tap for your reels"
        case .activity(let subtitle):
            isHidden = false
            setSlim(true)
            icon.image = UIImage(systemName: "play.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 9, weight: .bold))
            icon.tintColor = .white
            icon.backgroundColor = Constants.Colors.primary
            titleLabel.text = "Reels for You"
            subtitleLabel.text = subtitle
            subtitleLabel.isHidden = false
            subtitleLabel.textColor = .secondaryLabel
            modifyButton.isHidden = true
            expandButton.isHidden = true
            likedButton.isHidden = true
            chevron.isHidden = false
            gradient.colors = [Constants.Colors.primary.withAlphaComponent(0.22).cgColor,
                               UIColor.systemPurple.withAlphaComponent(0.18).cgColor]
            backgroundColor = Constants.Colors.secondaryBackground
            accessibilityLabel = "Reels for You. \(subtitle)"
        case .reels:
            isHidden = false
            setSlim(false)
            icon.image = UIImage(systemName: "chevron.left", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
            icon.tintColor = Constants.Colors.primary
            icon.backgroundColor = .clear
            titleLabel.text = "Back to Activity"
            subtitleLabel.isHidden = true
            modifyButton.isHidden = false
            expandButton.isHidden = false
            likedButton.isHidden = false
            chevron.isHidden = true
            gradient.colors = nil
            backgroundColor = Constants.Colors.secondaryBackground
            accessibilityLabel = "Back to Activity"
        }
    }

    @objc private func barTapped() {
        switch state {
        case .activity: onOpen?()
        case .reels: onBack?()
        case .switcher(let showingReels, _): showingReels ? onBack?() : onOpen?()
        case .off: break
        }
    }

    @objc private func modifyTapped() { onModify?() }

    // VoiceOver: the bar is one button, Modify another
    override var accessibilityElements: [Any]? {
        get {
            let bar = UIAccessibilityElement(accessibilityContainer: self)
            bar.accessibilityLabel = accessibilityLabel
            bar.accessibilityTraits = .button
            bar.accessibilityFrameInContainerSpace = bounds
            return modifyButton.isHidden ? [bar] : [bar, likedButton, expandButton, modifyButton]
        }
        set { }
    }
}

// Hold the bar to choose which view Home opens on
extension ReelsBarView: UIContextMenuInteractionDelegate {
    func contextMenuInteraction(_ interaction: UIContextMenuInteraction,
                                configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard case .switcher = state else { return nil }
        let onReels = homeOpensOnReels?() ?? false
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            let activity = UIAction(title: "Activity", image: UIImage(systemName: "person.2"),
                                    state: onReels ? .off : .on) { _ in self?.onSetHomeDefault?(false) }
            let reels = UIAction(title: "Reels", image: UIImage(systemName: "play.rectangle"),
                                 state: onReels ? .on : .off) { _ in self?.onSetHomeDefault?(true) }
            return UIMenu(title: "Home opens on", children: [activity, reels])
        }
    }
}

/// One side of the switcher: a symbol and a word, lit when it's the view on screen.
private final class SwitcherSide: UIView {
    private let label = UILabel()
    private let symbol = UIImageView()

    init(title: String, symbol name: String) {
        super.init(frame: .zero)
        layer.cornerRadius = 8
        layer.cornerCurve = .continuous
        symbol.image = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 10, weight: .bold))
        symbol.contentMode = .center
        label.text = title
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        let stack = UIStackView(arrangedSubviews: [symbol, label])
        stack.spacing = 5
        stack.alignment = .center
        stack.isUserInteractionEnabled = false
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 5),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -5),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10)
        ])
        setSelected(false)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func setSelected(_ selected: Bool) {
        backgroundColor = selected ? Constants.Colors.primary : .clear
        label.textColor = selected ? .white : .secondaryLabel
        symbol.tintColor = selected ? .white : .secondaryLabel
    }
}
