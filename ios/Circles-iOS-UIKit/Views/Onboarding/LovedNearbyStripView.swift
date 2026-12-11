import UIKit

/// A sideways row of places people near you saved, each a photo card you tap
/// to save (the first run's "place you love most", 2026-12-11). Hidden by its
/// host when there's nothing to show.
final class LovedNearbyStripView: UIView {
    var onSelect: ((NetworkDiscoverService.LovedPlace) -> Void)?

    private let captionLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 12, weight: .bold)
        label.textColor = Constants.Colors.secondaryLabel
        return label
    }()
    private let scrollView: UIScrollView = {
        let scroll = UIScrollView()
        scroll.showsHorizontalScrollIndicator = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        return scroll
    }()
    private let stack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()

    static let cardWidth: CGFloat = 132
    static let photoHeight: CGFloat = 84

    override init(frame: CGRect) {
        super.init(frame: frame)
        let column = UIStackView(arrangedSubviews: [captionLabel, scrollView])
        column.axis = .vertical
        column.spacing = 8
        column.translatesAutoresizingMaskIntoConstraints = false
        addSubview(column)
        scrollView.addSubview(stack)
        NSLayoutConstraint.activate([
            column.topAnchor.constraint(equalTo: topAnchor),
            column.leadingAnchor.constraint(equalTo: leadingAnchor),
            column.trailingAnchor.constraint(equalTo: trailingAnchor),
            column.bottomAnchor.constraint(equalTo: bottomAnchor),
            scrollView.heightAnchor.constraint(equalToConstant: Self.photoHeight + 52),
            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            stack.heightAnchor.constraint(equalTo: scrollView.frameLayoutGuide.heightAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func show(_ places: [NetworkDiscoverService.LovedPlace], caption: String) {
        captionLabel.text = caption
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for place in places {
            stack.addArrangedSubview(card(for: place))
        }
    }

    private func card(for place: NetworkDiscoverService.LovedPlace) -> UIView {
        let card = UIControl()
        card.backgroundColor = Constants.Colors.secondaryBackground
        card.layer.cornerRadius = 12
        card.clipsToBounds = true
        card.accessibilityLabel = "\(place.name), \(FirstFavoriteCopy.savedByLine(count: place.saverCount))"
        card.accessibilityTraits = .button
        card.isAccessibilityElement = true

        let photo = UIImageView()
        photo.contentMode = .scaleAspectFill
        photo.clipsToBounds = true
        photo.backgroundColor = Constants.Colors.tertiaryBackground
        photo.image = UIImage(systemName: "mappin.circle.fill")
        photo.tintColor = Constants.Colors.primary.withAlphaComponent(0.5)
        if let url = place.photo {
            ImageService.shared.loadImage(from: url) { [weak photo] image in
                DispatchQueue.main.async {
                    guard let image else { return }
                    photo?.contentMode = .scaleAspectFill
                    photo?.image = image
                }
            }
        }
        let name = UILabel()
        name.text = place.name
        name.font = .systemFont(ofSize: 13, weight: .semibold)
        name.textColor = Constants.Colors.label
        name.numberOfLines = 1
        let saved = UILabel()
        saved.text = FirstFavoriteCopy.savedByLine(count: place.saverCount)
        saved.font = .systemFont(ofSize: 11)
        saved.textColor = Constants.Colors.secondaryLabel

        [photo, name, saved].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; $0.isUserInteractionEnabled = false; card.addSubview($0) }
        NSLayoutConstraint.activate([
            card.widthAnchor.constraint(equalToConstant: Self.cardWidth),
            photo.topAnchor.constraint(equalTo: card.topAnchor),
            photo.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            photo.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            photo.heightAnchor.constraint(equalToConstant: Self.photoHeight),
            name.topAnchor.constraint(equalTo: photo.bottomAnchor, constant: 8),
            name.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 10),
            name.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -10),
            saved.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 2),
            saved.leadingAnchor.constraint(equalTo: name.leadingAnchor),
            saved.trailingAnchor.constraint(equalTo: name.trailingAnchor)
        ])
        card.addAction(UIAction { [weak self] _ in self?.onSelect?(place) }, for: .touchUpInside)
        return card
    }
}
