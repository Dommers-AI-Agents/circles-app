import UIKit

/// The place page's "On tap now" section (Brew Journal, 2026-12-07): the count,
/// the first few beers, and "See all". Sits inside the About card's stack and
/// stays hidden until the place has a tap list. Copy lives in TapListFormat.
final class PlaceTapListView: UIView {

    /// "See all" (and a tap on any beer) opens the full list
    var onSeeAll: (() -> Void)?

    private let titleLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 11, weight: .bold)
        label.textColor = Constants.Colors.secondaryLabel
        label.text = "ON TAP NOW"
        return label
    }()

    private let countLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
        label.textColor = Constants.Colors.secondaryLabel
        label.textAlignment = .right
        return label
    }()

    private let rowsStack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 8
        return stack
    }()

    private let seeAllButton: UIButton = UIButton.captionLinkButton()

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        isHidden = true

        let header = UIStackView(arrangedSubviews: [titleLabel, countLabel])
        header.axis = .horizontal
        header.spacing = 8
        titleLabel.setContentHuggingPriority(.required, for: .horizontal)

        seeAllButton.setTitleColor(Constants.Colors.primary, for: .normal)
        seeAllButton.addTarget(self, action: #selector(seeAllTapped), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [header, rowsStack, seeAllButton])
        stack.axis = .vertical
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -2)
        ])

        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(seeAllTapped)))
        isAccessibilityElement = false
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Shows the list, or hides the section when nothing is on tap
    func configure(taps: [TapBeer]) {
        rowsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        guard !taps.isEmpty else {
            isHidden = true
            return
        }
        countLabel.text = TapListFormat.countLine(taps.count)
        let preview = TapListFormat.preview(taps)
        for beer in preview.shown { rowsStack.addArrangedSubview(row(for: beer)) }
        seeAllButton.setTitle(preview.more > 0 ? "See all \(taps.count)" : "See the list", for: .normal)
        isHidden = false
    }

    private func row(for beer: TapBeer) -> UIView {
        let name = UILabel()
        name.font = UIFont.systemFont(ofSize: Constants.FontSize.small, weight: .semibold)
        name.textColor = .label
        name.text = beer.name
        name.numberOfLines = 1

        let detail = UILabel()
        detail.font = UIFont.systemFont(ofSize: 12)
        detail.textColor = Constants.Colors.secondaryLabel
        detail.text = TapListFormat.subtitle(beer, showMenu: false)
        detail.numberOfLines = 1
        detail.isHidden = detail.text == nil

        let stack = UIStackView(arrangedSubviews: [name, detail])
        stack.axis = .vertical
        stack.spacing = 1
        stack.isAccessibilityElement = true
        stack.accessibilityLabel = [beer.name, detail.text].compactMap { $0 }.joined(separator: ", ")
        return stack
    }

    @objc private func seeAllTapped() {
        onSeeAll?()
    }
}
