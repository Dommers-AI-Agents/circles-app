import UIKit

/// Someone's spot in a store's line, as its own card (Wes, 2026-12-01: the
/// one white line "blends in too much"; "a square with different color
/// background that implies you're in line and waiting").
///
/// Waiting: an amber card, their number in a gold badge, a dot that pulses
/// while they wait. Called: the card turns green with a check and where to
/// go. The words come from `ClipWaitlistCopy`.
final class ClipWaitlistCard: UIView {

    private static let waitingFill = UIColor(red: 0.36, green: 0.25, blue: 0.05, alpha: 0.88)   // deep amber
    private static let readyFill = UIColor(red: 0.20, green: 0.42, blue: 0.16, alpha: 0.94)     // the pin's green, deepened

    private let badge = UIView()
    private let badgeLabel = UILabel()
    private let badgeIcon = UIImageView()
    private let dot = UIView()
    private let headingLabel = ClipTheme.label(.systemFont(ofSize: 12, weight: .heavy), color: ClipTheme.gold, lines: 1)
    private let headlineLabel = ClipTheme.label(.systemFont(ofSize: 22, weight: .bold))
    private let noteLabel = ClipTheme.label(.systemFont(ofSize: 14, weight: .medium), color: UIColor.white.withAlphaComponent(0.88))

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        layer.cornerRadius = 18
        layer.cornerCurve = .continuous
        layer.borderWidth = 1.5

        badge.translatesAutoresizingMaskIntoConstraints = false
        badge.layer.cornerRadius = 30
        badgeLabel.font = ClipTheme.serif(26)
        badgeLabel.textColor = ClipTheme.ink
        badgeLabel.textAlignment = .center
        badgeLabel.adjustsFontSizeToFitWidth = true
        badgeLabel.minimumScaleFactor = 0.6
        badgeIcon.image = UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 26, weight: .heavy))
        badgeIcon.tintColor = Self.readyFill.withAlphaComponent(1)
        badgeIcon.contentMode = .center
        for view in [badgeLabel, badgeIcon] {
            view.translatesAutoresizingMaskIntoConstraints = false
            badge.addSubview(view)
            NSLayoutConstraint.activate([
                view.centerXAnchor.constraint(equalTo: badge.centerXAnchor),
                view.centerYAnchor.constraint(equalTo: badge.centerYAnchor),
                view.widthAnchor.constraint(lessThanOrEqualTo: badge.widthAnchor, constant: -10)
            ])
        }

        dot.translatesAutoresizingMaskIntoConstraints = false
        dot.backgroundColor = ClipTheme.gold
        dot.layer.cornerRadius = 4
        let headingRow = UIStackView(arrangedSubviews: [dot, headingLabel])
        headingRow.axis = .horizontal
        headingRow.alignment = .center
        headingRow.spacing = 7

        let words = UIStackView(arrangedSubviews: [headingRow, headlineLabel, noteLabel])
        words.axis = .vertical
        words.alignment = .leading
        words.spacing = 3
        words.setCustomSpacing(5, after: headlineLabel)

        let row = UIStackView(arrangedSubviews: [badge, words])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 14
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            badge.widthAnchor.constraint(equalToConstant: 60),
            badge.heightAnchor.constraint(equalToConstant: 60),
            dot.widthAnchor.constraint(equalToConstant: 8),
            dot.heightAnchor.constraint(equalToConstant: 8),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 16),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -16),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16)
        ])
        isAccessibilityElement = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func show(_ entry: ClipWaitlistEntry, canNotify: Bool) {
        let called = ClipWaitlistCopy.isCalled(entry)
        backgroundColor = called ? Self.readyFill : Self.waitingFill
        layer.borderColor = (called ? UIColor.white.withAlphaComponent(0.55) : ClipTheme.gold.withAlphaComponent(0.8)).cgColor
        badge.backgroundColor = called ? .white : ClipTheme.gold
        badgeLabel.isHidden = called
        badgeIcon.isHidden = !called
        badgeLabel.text = ClipWaitlistCopy.badge(entry)
        headingLabel.text = ClipWaitlistCopy.cardHeading(entry)
        headingLabel.textColor = called ? .white : ClipTheme.gold
        headlineLabel.text = ClipWaitlistCopy.cardHeadline(entry)
        noteLabel.text = ClipWaitlistCopy.cardNote(entry, canNotify: canNotify)
        dot.isHidden = called
        accessibilityLabel = ClipWaitlistCopy.status(entry, canNotify: canNotify)
        pulse(!called)
    }

    /// The dot breathes while they wait; still once they're called
    private func pulse(_ on: Bool) {
        dot.layer.removeAnimation(forKey: "pulse")
        guard on, !UIAccessibility.isReduceMotionEnabled else { return }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1
        fade.toValue = 0.25
        fade.duration = 0.9
        fade.autoreverses = true
        fade.repeatCount = .infinity
        dot.layer.add(fade, forKey: "pulse")
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // Layer animations are dropped when the view leaves the window
        if window != nil { pulse(!dot.isHidden) }
    }
}
