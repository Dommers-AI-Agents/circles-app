import UIKit

/// The row of tiles under a place's photo (Wes, 2026-12-04): Order, the
/// line, rewards and Check in at a store; Check in, Directions and Call
/// anywhere else. What shows is Logic/PlaceActionBarPlan; this draws it and
/// says which tile was tapped.
final class PlaceActionBarView: UIView {
    var onTap: ((PlaceActionTile) -> Void)?

    private let stack = UIStackView()
    private(set) var tiles: [PlaceActionTile] = []
    private var buttons: [UIButton] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .horizontal
        stack.distribution = .fillEqually
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.heightAnchor.constraint(greaterThanOrEqualToConstant: 66)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(tiles: [PlaceActionTile]) {
        guard tiles != self.tiles else { return }
        self.tiles = tiles
        buttons.forEach { $0.removeFromSuperview() }
        buttons = tiles.map { tile in
            let button = UIButton.actionTile()
            let look = tile.look
            let colors = Self.colors(for: look.style)
            button.styleActionTile(symbol: look.symbol, title: look.title, subtitle: look.subtitle,
                                   background: colors.background, foreground: colors.foreground)
            button.addAction(UIAction { [weak self] _ in self?.onTap?(tile) }, for: .touchUpInside)
            stack.addArrangedSubview(button)
            return button
        }
    }

    /// The tile of this kind on screen (guides point at it)
    func tileView(kind: String) -> UIView? {
        guard let index = tiles.firstIndex(where: { $0.kind == kind }), buttons.indices.contains(index) else { return nil }
        return buttons[index]
    }

    private static func colors(for style: PlaceActionTile.Style) -> (background: UIColor, foreground: UIColor) {
        let blue = Constants.Colors.primary
        switch style {
        case .primary:
            return (blue, .white)
        case .gold:
            return (UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.36, green: 0.29, blue: 0.08, alpha: 1) : UIColor(red: 1, green: 0.965, blue: 0.85, alpha: 1) },
                    UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.98, green: 0.82, blue: 0.35, alpha: 1) : UIColor(red: 0.54, green: 0.38, blue: 0, alpha: 1) })
        case .green:
            return (UIColor.systemGreen.withAlphaComponent(0.16), .systemGreen)
        case .plain:
            return (blue.withAlphaComponent(0.12), blue)
        case .dim:
            return (.secondarySystemBackground, .label)
        }
    }
}
