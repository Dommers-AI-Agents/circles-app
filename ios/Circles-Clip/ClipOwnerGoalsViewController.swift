import UIKit

// A store owner's last step in the clip (Wes, 2026-12-12: "have them select a
// few things that are important to them like 'know my top customers', 'bring
// in more customers', 'keep existing customers', 'regulars - word of
// mouth'"). Tap any that matter; they're saved on the store, and the app's
// owner tour marks the steps that serve them. Then the last page: the app.
final class ClipOwnerGoalsViewController: ClipStepViewController {

    private var picked: [String] = []
    private var cards: [(id: String, button: UIButton)] = []
    private var busy = false

    init(flow: ClipOnboardingFlow) {
        super.init(flow: flow, step: nil, primary: "That's what matters")
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Its own label: the base class reads ALL SET for a step-less screen
        let count = flow.ownerStepCount
        stepLabel.text = count > 1 ? "\(count) OF \(count) · OPTIONAL" : "ONE QUESTION · OPTIONAL"
        skipButton.isHidden = false

        let storeName = flow.store?.name ?? "your store"
        hookLabel.attributedText = ClipTheme.hookText("What matters", "most to you?", size: 44)
        detailLabel.text = "Tap all that fit \(storeName). The app starts with what helps most."

        let goals = flow.owner?.intro.goals ?? []
        for goal in goals {
            let button = card(goal.title, symbol: Self.symbol(for: goal.id))
            button.addAction(UIAction { [weak self] _ in self?.toggle(goal.id) }, for: .touchUpInside)
            cards.append((goal.id, button))
            stack.addArrangedSubview(button)
        }
        stack.addArrangedSubview(errorLabel)
        setPrimaryEnabled(false)
        ClipTheme.animateIn([stepLabel, hookLabel, detailLabel] + cards.map(\.button) + [primaryButton])
    }

    static func symbol(for id: String) -> String {
        switch id {
        case "topCustomers": return "star.fill"
        case "newCustomers": return "person.badge.plus"
        case "keepCustomers": return "arrow.triangle.2.circlepath"
        case "wordOfMouth": return "bubble.left.and.bubble.right.fill"
        default: return "checkmark"
        }
    }

    private func card(_ title: String, symbol: String) -> UIButton {
        var config = UIButton.Configuration.filled()
        config.baseBackgroundColor = UIColor.white.withAlphaComponent(0.12)
        config.baseForegroundColor = .white
        config.cornerStyle = .large
        config.background.strokeColor = UIColor.white.withAlphaComponent(0.3)
        config.background.strokeWidth = 1
        config.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
        config.imagePadding = 12
        config.contentInsets = NSDirectionalEdgeInsets(top: 16, leading: 18, bottom: 16, trailing: 18)
        config.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: UIFont.systemFont(ofSize: 18, weight: .semibold)]))
        let button = UIButton(configuration: config)
        button.contentHorizontalAlignment = .leading
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 58).isActive = true
        return button
    }

    private func toggle(_ id: String) {
        if let index = picked.firstIndex(of: id) { picked.remove(at: index) } else { picked.append(id) }
        UISelectionFeedbackGenerator().selectionChanged()
        for entry in cards {
            let on = picked.contains(entry.id)
            entry.button.configuration?.baseBackgroundColor = on ? ClipTheme.gold : UIColor.white.withAlphaComponent(0.12)
            entry.button.configuration?.baseForegroundColor = on ? ClipTheme.ink : .white
            entry.button.configuration?.background.strokeColor = on ? ClipTheme.gold : UIColor.white.withAlphaComponent(0.3)
        }
        setPrimaryEnabled(!picked.isEmpty)
    }

    override func primaryTapped() {
        guard !busy, !picked.isEmpty else { return }
        busy = true
        setPrimaryBusy(true)
        // In the list's order (the server keeps that order too)
        let ordered = (flow.owner?.intro.goals ?? []).map(\.id).filter { picked.contains($0) }
        flow.ownerGoals = ordered
        ClipHandoff.updateStoreOwnerGoals(ordered)
        let token = flow.session.token
        let venueId = flow.owner?.venueId
        Task { @MainActor in
            // Saved on the store; the hand-off carries them to the app either way
            if let venueId { try? await ClipAPIClient.shared.updateOwnerGoals(venueId: venueId, goals: ordered, bearer: token) }
            setPrimaryBusy(false)
            advance()
        }
    }

    override func nextScreen() -> UIViewController { flow.ownerReadyScreen() }
}
