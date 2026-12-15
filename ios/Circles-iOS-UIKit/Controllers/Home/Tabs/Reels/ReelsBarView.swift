import UIKit

/// The bar at the top of Activity (Reels for You, Wes 2026-12-15). In
/// Activity it opens the reels; in the reels it reads "Back to Activity",
/// with Modify beside it.
final class ReelsBarView: UIView {
    var onOpen: (() -> Void)?
    var onBack: (() -> Void)?
    var onModify: (() -> Void)?

    private let icon = UIImageView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
    private lazy var modifyButton: UIButton = {
        let button = UIButton.smallActionButton(title: "Modify", style: .following)
        button.setImage(UIImage(systemName: "slider.horizontal.3"), for: .normal)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
        button.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 12)
        button.addTarget(self, action: #selector(modifyTapped), for: .touchUpInside)
        button.accessibilityLabel = "Modify your reel interests"
        return button
    }()
    private let gradient = CAGradientLayer()
    private(set) var state: ReelBarState = .off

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

        let text = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel])
        text.axis = .vertical
        text.spacing = 1
        let row = UIStackView(arrangedSubviews: [icon, text, UIView(), modifyButton, chevron])
        row.alignment = .center
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            icon.widthAnchor.constraint(equalToConstant: 30),
            icon.heightAnchor.constraint(equalToConstant: 30),
            chevron.widthAnchor.constraint(equalToConstant: 12)
        ])
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(barTapped)))
        isAccessibilityElement = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradient.frame = bounds
    }

    func apply(_ next: ReelBarState) {
        state = next
        switch next {
        case .off:
            isHidden = true
        case .activity(let subtitle):
            isHidden = false
            icon.image = UIImage(systemName: "play.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold))
            icon.tintColor = .white
            icon.backgroundColor = Constants.Colors.primary
            titleLabel.text = "Reels for You"
            subtitleLabel.text = subtitle
            subtitleLabel.isHidden = false
            subtitleLabel.textColor = .secondaryLabel
            modifyButton.isHidden = true
            chevron.isHidden = false
            gradient.colors = [Constants.Colors.primary.withAlphaComponent(0.22).cgColor,
                               UIColor.systemPurple.withAlphaComponent(0.18).cgColor]
            backgroundColor = Constants.Colors.secondaryBackground
            accessibilityLabel = "Reels for You. \(subtitle)"
        case .reels:
            isHidden = false
            icon.image = UIImage(systemName: "chevron.left", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
            icon.tintColor = Constants.Colors.primary
            icon.backgroundColor = .clear
            titleLabel.text = "Back to Activity"
            subtitleLabel.isHidden = true
            modifyButton.isHidden = false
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
            return modifyButton.isHidden ? [bar] : [bar, modifyButton]
        }
        set { }
    }
}
