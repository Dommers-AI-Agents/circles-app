import UIKit
import MapKit

/// The practical row (check in, add to circle) and the like/comment/send/follow bar.
extension PlaceDetailViewFactory {
    static func practicalButtonsStackView() -> UIStackView {
        let stackView = UIStackView()
        stackView.axis = .horizontal
        stackView.distribution = .fillEqually
        stackView.spacing = 10
        stackView.translatesAutoresizingMaskIntoConstraints = false
        return stackView
    }

    // MARK: - Check-in strip (directly under the photo)

    /// The row that sits between the photo and the info card: either your
    /// history here, or an invitation to start one, plus an "i" that says
    /// what a check-in is. A stack so the unused half collapses.
    static func checkInStripView() -> UIStackView {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = Constants.Spacing.small
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }

    static func checkInHistoryLabel() -> UILabel {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .medium)
        label.textColor = Constants.Colors.secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }

    /// Shown only to someone who has never checked in here.
    static func checkInHereButton() -> UIButton {
        // "Check In" (Wes, 2026-10-28): shorter, so Rewards and Order fit beside it,
        // and it never gives up width to its neighbours
        let button = UIButton.smallActionButton(title: "Check In", style: .primary)
        button.setImage(.checkInIcon, for: .normal)
        button.tintColor = .white
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        return button
    }

    /// Shown beside the check-in control at stores that give rewards —
    /// including to regulars, who need it most.
    static func getRewardsButton() -> UIButton {
        // "Rewards", not "Get Rewards" (Wes, 2026-10-28): the row was squeezing Check In
        let button = UIButton.smallActionButton(title: "Rewards", style: .secondary)
        button.setImage(UIImage(systemName: "gift"), for: .normal)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        button.isHidden = true
        return button
    }

    /// "Order" beside Get Rewards at a store that takes orders in the app:
    /// the same menu the store card's "Order ahead" button opens, one
    /// screen higher (Wes, 2026-10-28).
    static func orderButton() -> UIButton {
        let button = UIButton.smallActionButton(title: "Order", style: .secondary)
        button.setImage(UIImage(systemName: "bag"), for: .normal)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
        button.contentEdgeInsets = UIEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        button.isHidden = true
        return button
    }

    static func checkInInfoButton() -> UIButton {
        let button = UIButton.iconButton(systemName: "info.circle", pointSize: 17)
        button.tintColor = Constants.Colors.secondaryLabel
        button.accessibilityLabel = "What is a check-in?"
        button.setContentHuggingPriority(.required, for: .horizontal)
        // Never squeezed narrower than its icon by the buttons beside it
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        return button
    }

    static func addToCircleButton() -> UIButton {
        // "Save", the word the rest of the app uses: "Add to My Circle" clipped to
        // "Add to My Circ" beside the heart, comment, info, bell and Follow (Wes, 2026-12-09)
        let button = UIButton.smallActionButton(title: "Save", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
        // The action row is tight inside the iPhone Duo's folded safe area (~366 pt):
        // shrink the title a little rather than truncating it to "Add t…Circle".
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.8
        button.titleLabel?.lineBreakMode = .byClipping
        // When the row is full it gives up width (its title shrinks), never the counts
        button.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        button.isHidden = true // Hidden until eligibility is known
        return button
    }

    static func actionButtonsContainer() -> UIView {
        let view = UIView()
        view.backgroundColor = Constants.Colors.background
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }

    static func likeButton() -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "heart", withConfiguration: PlaceDetailViewController.actionIconConfig), for: .normal)
        button.tintColor = .label
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    static func likeCountLabel() -> UILabel {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
        label.textColor = Constants.Colors.gray
        label.text = ""
        label.translatesAutoresizingMaskIntoConstraints = false
        // Never squeezed out by the buttons on the right of the row (Wes,
        // 2026-11-12: a place with one comment showed no count next to the bubble)
        label.setContentCompressionResistancePriority(.required, for: .horizontal)
        label.setContentHuggingPriority(.required, for: .horizontal)
        label.isUserInteractionEnabled = true
        return label
    }

    static func commentButton() -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "bubble.left", withConfiguration: PlaceDetailViewController.actionIconConfig), for: .normal)
        button.tintColor = .label
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    static func commentCountLabel() -> UILabel {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
        label.textColor = Constants.Colors.gray
        label.text = ""
        label.translatesAutoresizingMaskIntoConstraints = false
        // Never squeezed out by the buttons on the right of the row (Wes,
        // 2026-11-12: a place with one comment showed no count next to the bubble)
        label.setContentCompressionResistancePriority(.required, for: .horizontal)
        label.setContentHuggingPriority(.required, for: .horizontal)
        return label
    }

    static func followButton() -> UIButton {
        let button = UIButton.smallActionButton(title: "Follow", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
        return button
    }

}
