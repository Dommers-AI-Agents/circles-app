import UIKit

/// "👤👤 Followed by Ann Lee, Bob Ray + 3 more you know": the faces of people
/// you know who follow this person, then their names in bold. The line that
/// makes a stranger worth following (Wes, 2026-12-09).
final class RichKnownByView: UIView {
    private let faces = UIStackView()
    private let label = UILabel()
    private var pictureURLs: [String?] = []
    private let stacked: Bool

    /// - Parameter stacked: faces centered over centered text, for narrow
    ///   tiles (People you might know); otherwise faces beside the text
    init(stacked: Bool = false) {
        self.stacked = stacked
        super.init(frame: .zero)
        faces.axis = .horizontal
        faces.spacing = -7
        faces.alignment = .center
        faces.setContentHuggingPriority(.required, for: .horizontal)
        faces.setContentCompressionResistancePriority(.required, for: .horizontal)

        label.numberOfLines = 2
        label.lineBreakMode = .byTruncatingTail
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let row = UIStackView(arrangedSubviews: [faces, label])
        row.axis = stacked ? .vertical : .horizontal
        row.spacing = stacked ? 4 : 7
        row.alignment = .center
        if stacked { label.textAlignment = .center }
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: topAnchor),
            row.bottomAnchor.constraint(equalTo: bottomAnchor),
            row.leadingAnchor.constraint(equalTo: leadingAnchor),
            row.trailingAnchor.constraint(equalTo: trailingAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Shows the line, or hides itself when there is nobody to name
    func configure(people: [KnownPerson]?, total: Int?) {
        let people = people ?? []
        // Narrow tiles name people by first name ("Austin and Salvatore")
        let names = people.map { stacked ? KnownByCopy.firstName($0.displayName) : $0.displayName }
        guard let line = KnownByCopy.line(names: names, total: total) else {
            isHidden = true
            return
        }
        isHidden = false

        let text = NSMutableAttributedString(string: line.text, attributes: [
            .font: UIFont.systemFont(ofSize: stacked ? 12 : 13, weight: .regular),
            .foregroundColor: Constants.Colors.secondaryLabel
        ])
        let whole = line.text as NSString
        var searchFrom = 0
        for name in line.names {
            let range = whole.range(of: name, options: [], range: NSRange(location: searchFrom, length: whole.length - searchFrom))
            guard range.location != NSNotFound else { continue }
            text.addAttributes([
                .font: UIFont.systemFont(ofSize: stacked ? 12 : 13, weight: .semibold),
                .foregroundColor: Constants.Colors.label
            ], range: range)
            searchFrom = range.location + range.length
        }
        label.attributedText = text
        accessibilityLabel = line.text

        faces.arrangedSubviews.forEach { $0.removeFromSuperview() }
        pictureURLs = people.prefix(3).map(\.profilePicture)
        for (index, person) in people.prefix(3).enumerated() {
            let face = UIImageView()
            face.contentMode = .scaleAspectFill
            face.clipsToBounds = true
            face.layer.cornerRadius = 11
            face.layer.borderWidth = 1.5
            face.layer.borderColor = Constants.Colors.secondaryBackground.resolvedColor(with: traitCollection).cgColor
            face.backgroundColor = Constants.Colors.tertiaryBackground
            face.image = AvatarPlaceholder.image(name: person.displayName, seed: person.id, diameter: 22)
            face.translatesAutoresizingMaskIntoConstraints = false
            face.widthAnchor.constraint(equalToConstant: 22).isActive = true
            face.heightAnchor.constraint(equalToConstant: 22).isActive = true
            let url = person.profilePicture
            RichCardCell.load(url, into: face, check: { [weak self] in
                guard let self, index < self.pictureURLs.count else { return false }
                return self.pictureURLs[index] == url
            })
            faces.addArrangedSubview(face)
        }
        faces.isHidden = faces.arrangedSubviews.isEmpty
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        for face in faces.arrangedSubviews {
            face.layer.borderColor = Constants.Colors.secondaryBackground.resolvedColor(with: traitCollection).cgColor
        }
    }
}
