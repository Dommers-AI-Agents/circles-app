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
    /// Shared by your network (2026-12-19)
    var onNetworkShared: (() -> Void)?
    /// Hold the bar: "Home opens on" Activity or Reels (the switcher look only)
    var onSetHomeDefault: ((_ reels: Bool) -> Void)?
    var homeOpensOnReels: (() -> Bool)?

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
        button.accessibilityLabel = "Liked reels"
        // With reels shared by the network on (2026-12-19), the heart offers
        // both lists; otherwise it opens Liked reels as before
        if ReelsForYouPreference.sharedOnServer {
            button.menu = UIMenu(children: [
                UIAction(title: "Liked reels", image: UIImage(systemName: "heart")) { [weak self] _ in self?.onLiked?() },
                UIAction(title: "Shared by your network", image: UIImage(systemName: "person.2")) { [weak self] _ in self?.onNetworkShared?() }
            ])
            button.showsMenuAsPrimaryAction = true
            button.accessibilityLabel = "Liked reels and reels shared by your network"
        } else {
            button.addAction(UIAction { [weak self] _ in self?.onLiked?() }, for: .touchUpInside)
        }
        return button
    }()
    private let gradient = CAGradientLayer()
    private(set) var state: ReelBarState = .off
    /// Activity: one slim line (Wes, 2026-12-15: "make the reels for you bar
    /// half the size"); the reels' Back bar keeps room for Modify.
    static let slimHeight: CGFloat = 28
    static let fullHeight: CGFloat = 52
    private let text = UIStackView()
    private let row = UIStackView()
    private let spacer = UIView()
    private let divider: UIView = {
        let line = UIView()
        line.backgroundColor = UIColor.secondaryLabel.withAlphaComponent(0.45)
        line.widthAnchor.constraint(equalToConstant: 1).isActive = true
        line.heightAnchor.constraint(equalToConstant: 20).isActive = true
        return line
    }()
    private var buttonsAreFirst: Bool?

    /// The usual order is name, then the reel buttons. When the reels ARE the
    /// Home view, their buttons lead and "My network activity ›" sits at the
    /// right with its arrow (Wes, 2026-12-17: "the reels configurations should
    /// be to the left and the My network activity should be to the right
    /// along with the arrow to the right of it").
    private func arrange(buttonsFirst: Bool) {
        guard buttonsAreFirst != buttonsFirst else { return }
        buttonsAreFirst = buttonsFirst
        row.arrangedSubviews.forEach { row.removeArrangedSubview($0) }
        let order: [UIView] = buttonsFirst
            ? [likedButton, expandButton, modifyButton, spacer, divider, text, chevron]
            : [icon, text, spacer, likedButton, expandButton, modifyButton, chevron]
        // A thin line instead of an icon: left of it is the reels' own
        // buttons, right of it is only the way out (Wes, 2026-12-17: "put
        // something like a | to separate the two")
        for view in [icon, divider] where !order.contains(view) { view.removeFromSuperview() }
        order.forEach { row.addArrangedSubview($0) }
        if buttonsFirst { row.setCustomSpacing(12, after: divider) }
    }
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
        row.alignment = .center
        row.spacing = 10
        arrange(buttonsFirst: false)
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
        switch next {
        case .off:
            isHidden = true
        case .switcher(let showingReels, let subtitle, let isWayBack):
            arrange(buttonsFirst: showingReels && !isWayBack)
            // One bar, one look: it names where a tap takes you (Wes,
            // 2026-12-17: "no need to show activity when you are in the
            // activity … just have the reels info when you're in your network
            // activity and the my network activity when you are in the reels")
            isHidden = false
            setSlim(true)
            titleLabel.font = .systemFont(ofSize: 14, weight: .bold)
            layer.cornerRadius = 12
            if isWayBack {
                // Away from the Home view the bar is the way back: a back arrow
                // on the left, drawn exactly like the forward one (Wes,
                // 2026-12-17: "don't put the back arrow in a blue square. Keep
                // all the navigation arrows the same")
                icon.image = UIImage(systemName: "chevron.left")
                icon.contentMode = .scaleAspectFit
                icon.tintColor = .secondaryLabel
                icon.backgroundColor = .clear
                iconWidth.constant = 12
                iconHeight.constant = 18
                icon.layer.cornerRadius = 0
            } else {
                icon.image = UIImage(systemName: showingReels ? "person.2.fill" : "play.fill",
                                     withConfiguration: UIImage.SymbolConfiguration(pointSize: 10, weight: .bold))
                icon.contentMode = .center
                icon.tintColor = .white
                icon.backgroundColor = Constants.Colors.primary
                iconWidth.constant = 24
                iconHeight.constant = 24
                icon.layer.cornerRadius = 6
            }
            titleLabel.text = showingReels ? "My network activity" : "Reels for You"
            subtitleLabel.text = subtitle
            subtitleLabel.textColor = .secondaryLabel
            subtitleLabel.isHidden = showingReels
            modifyButton.isHidden = !showingReels
            expandButton.isHidden = !showingReels
            likedButton.isHidden = !showingReels
            chevron.isHidden = isWayBack
            gradient.colors = [Constants.Colors.primary.withAlphaComponent(0.22).cgColor,
                               UIColor.systemPurple.withAlphaComponent(0.18).cgColor]
            backgroundColor = Constants.Colors.secondaryBackground
            accessibilityLabel = showingReels ? "My network activity. Tap to leave the reels" : "Reels for You. \(subtitle)"
        case .activity(let subtitle):
            isHidden = false
            arrange(buttonsFirst: false)
            setSlim(true)
            icon.contentMode = .center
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
            arrange(buttonsFirst: false)
            setSlim(false)
            icon.contentMode = .center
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
        case .switcher(let showingReels, _, _): showingReels ? onBack?() : onOpen?()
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
