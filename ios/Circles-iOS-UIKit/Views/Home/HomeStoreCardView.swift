import UIKit

/// "Your store" on Home for a store's team (Wes, 2026-12-14): the store's
/// name, what's happening (orders waiting first), and Manage Store. The whole
/// card opens it.
final class HomeStoreCardView: UIView {
    var onOpen: (() -> Void)?

    private let tile = UIImageView()
    private let eyebrow = UILabel()
    private let nameLabel = UILabel()
    private let lineLabel = UILabel()
    private lazy var button = UIButton.smallActionButton(title: HomeStoreCardCopy.button, style: .primary)

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        RichStyle.styleCard(self, cornerRadius: 18)
        // The owner's color edge, like the store card on their place page
        backgroundColor = Constants.Colors.secondaryBackground
        layer.cornerRadius = 18
        layer.cornerCurve = .continuous
        layer.borderWidth = 1.5
        layer.borderColor = Constants.Colors.primary.withAlphaComponent(0.35).cgColor

        tile.image = RichStyle.iconTile(symbol: "storefront.fill", tint: Constants.Colors.primary, size: 44)
        tile.translatesAutoresizingMaskIntoConstraints = false
        tile.setContentHuggingPriority(.required, for: .horizontal)

        eyebrow.text = HomeStoreCardCopy.title.uppercased()
        eyebrow.font = .systemFont(ofSize: 12, weight: .bold)
        eyebrow.textColor = Constants.Colors.primary
        nameLabel.font = RichStyle.roundedFont(size: 18, weight: .bold)
        nameLabel.textColor = Constants.Colors.label
        nameLabel.adjustsFontSizeToFitWidth = true
        nameLabel.minimumScaleFactor = 0.8
        lineLabel.font = .systemFont(ofSize: 14, weight: .medium)
        lineLabel.textColor = Constants.Colors.secondaryLabel
        lineLabel.numberOfLines = 2

        let words = UIStackView(arrangedSubviews: [eyebrow, nameLabel, lineLabel])
        words.axis = .vertical
        words.spacing = 2

        button.addTarget(self, action: #selector(openTapped), for: .touchUpInside)
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)

        let row = UIStackView(arrangedSubviews: [tile, words, button])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 12
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: 44),
            tile.heightAnchor.constraint(equalToConstant: 44),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14)
        ])
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(openTapped)))
        isAccessibilityElement = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(_ store: OwnedStoreCache.Store) {
        nameLabel.text = store.name
        lineLabel.text = HomeStoreCardCopy.line(newOrders: store.newOrders, saves: store.saves, visits: store.visits, followers: store.followers)
        lineLabel.textColor = store.newOrders > 0 ? .systemRed : Constants.Colors.secondaryLabel
        button.accessibilityLabel = "Manage \(store.name)"
    }

    @objc private func openTapped() { onOpen?() }
}
