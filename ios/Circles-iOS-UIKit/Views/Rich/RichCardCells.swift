import UIKit

/// A table cell drawn as a floating card over the rich backdrop. Subclasses
/// put their content in `card` (inset by `contentInsets`).
class RichCardCell: UITableViewCell {
    let card = UIView()

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        let selected = UIView()
        selected.backgroundColor = .clear
        selectedBackgroundView = selected

        RichStyle.styleCard(card)
        card.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(card)
        // Switched off (RichScreensPreference): edge to edge with a hairline
        let rich = RichScreensPreference.isOn
        let gap: CGFloat = rich ? 6 : 0
        let side: CGFloat = rich ? 16 : 0
        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: contentView.topAnchor, constant: gap),
            card.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -gap),
            card.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: side),
            card.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -side)
        ])
        if !rich {
            let line = UIView()
            line.backgroundColor = .separator
            line.translatesAutoresizingMaskIntoConstraints = false
            contentView.addSubview(line)
            NSLayoutConstraint.activate([
                line.heightAnchor.constraint(equalToConstant: 1 / UIScreen.main.scale),
                line.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
                line.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
                line.trailingAnchor.constraint(equalTo: contentView.trailingAnchor)
            ])
        }
    }

    /// The selection mark for picker rows: a filled check or an empty ring
    static func checkImage(_ selected: Bool) -> UIImage? {
        UIImage(systemName: selected ? "checkmark.circle.fill" : "circle",
                withConfiguration: UIImage.SymbolConfiguration(pointSize: 24, weight: .semibold))
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Pins `content` inside the card with the standard padding
    func embed(_ content: UIView, padding: CGFloat = 14) {
        content.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(content)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: card.topAnchor, constant: padding),
            content.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -padding),
            content.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: padding),
            content.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -padding)
        ])
    }

    override func setHighlighted(_ highlighted: Bool, animated: Bool) {
        super.setHighlighted(highlighted, animated: animated)
        guard selectionStyle != .none else { return }
        UIView.animate(withDuration: 0.15) {
            self.card.transform = highlighted ? CGAffineTransform(scaleX: 0.98, y: 0.98) : .identity
        }
    }

    /// A picked row: a brand-blue outline around the card
    var emphasized = false { didSet { applyCardStyle() } }

    private func applyCardStyle() {
        RichStyle.styleCard(card)
        guard emphasized, RichScreensPreference.isOn else { return }
        card.layer.borderWidth = 2
        card.layer.borderColor = Constants.Colors.primary.cgColor
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        applyCardStyle()
    }

    /// Loads `url` into `imageView` unless the cell moved on to another row
    static func load(_ url: String?, into imageView: UIImageView, check: @escaping () -> Bool,
                     failed: (() -> Void)? = nil) {
        guard let url, !url.isEmpty else { failed?(); return }
        ImageService.shared.loadImage(from: url) { image in
            DispatchQueue.main.async {
                guard check() else { return }
                if let image { imageView.image = image } else { failed?() }
            }
        }
    }
}

// MARK: - Person card

/// Everything a person's card can show. Fill what the screen knows; empty
/// parts fold away.
struct RichPersonCard {
    enum Ring { case none, you, connected, custom(UIColor) }
    enum ActionStyle { case primary, secondary, muted, destructive }
    struct Action {
        var title: String
        var style: ActionStyle
        var enabled: Bool = true
    }

    var name: String
    var pictureURL: String?
    var ring: Ring = .none
    /// A small pill after the name ("CONNECTED", "FOLLOWS YOU")
    var badge: (text: String, tint: UIColor)?
    /// "Charlotte, NC · 142 places"
    var meta: String?
    var bio: String?
    var chips: [RichChip] = []
    /// A pill at the start of the bottom line ("★ 9/10")
    var pill: (text: String, tint: UIColor)?
    /// The quiet last line ("Saved 2 days ago")
    var footnote: String?
    /// A photo on the card's right ("a photo they took there")
    var thumbnailURL: String?
    var action: Action?
    var secondaryAction: Action?
    /// Picker rows: nil = no mark, true = checked, false = an empty ring
    var check: Bool?

    init(name: String, pictureURL: String?) {
        self.name = name
        self.pictureURL = pictureURL
    }

    /// The standard card for a user: "You" for yourself, a blue ring and
    /// CONNECTED for a connection, their bio
    static func standard(for user: User) -> RichPersonCard {
        let isSelf = user.connectionStatus == "self"
        var card = RichPersonCard(name: isSelf ? "You" : user.displayName, pictureURL: user.profilePicture)
        if isSelf {
            card.ring = .you
        } else if user.connectionStatus == "accepted" || user.connectionStatus == "connected" {
            card.ring = .connected
            card.badge = ("CONNECTED", Constants.Colors.primary)
        }
        let bio = user.bio?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        card.bio = bio.isEmpty ? nil : bio
        return card
    }

    /// Connect / Pending, or nothing when you already are
    static func connectAction(for status: String?) -> Action? {
        switch status {
        case "self", "accepted", "connected": return nil
        case "pending": return Action(title: "Pending", style: .muted, enabled: false)
        default: return Action(title: "Connect", style: .primary)
        }
    }
}

/// A person as a card: a ringed face, their name and a pill, a line about
/// them, their bio, chips, a bottom line and an optional photo
class RichPersonCardCell: RichCardCell {
    static let reuseId = "RichPersonCardCell"

    var onAction: (() -> Void)?
    var onSecondaryAction: (() -> Void)?

    private let avatarRing = UIView()
    private let avatar = UIImageView()
    private let nameLabel = UILabel()
    private let badgeLabel = PaddedPillLabel()
    private let metaLabel = UILabel()
    private let bioLabel = UILabel()
    private let chips = UIStackView()
    private let pillLabel = PaddedPillLabel()
    private let footnoteLabel = UILabel()
    private let footer = UIStackView()
    private let photoView = UIImageView()
    private let bottom = UIStackView()
    private let buttons = UIStackView()
    private let checkView = UIImageView()
    private lazy var actionButton = Self.makeButton(target: self, action: #selector(actionTapped))
    private lazy var secondaryButton = Self.makeButton(target: self, action: #selector(secondaryTapped))

    private var avatarURL: String?
    private var photoURL: String?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)

        avatarRing.translatesAutoresizingMaskIntoConstraints = false
        avatarRing.layer.cornerRadius = 29
        avatar.contentMode = .scaleAspectFill
        avatar.clipsToBounds = true
        avatar.backgroundColor = Constants.Colors.tertiaryBackground
        avatar.layer.cornerRadius = 25
        avatar.tintColor = Constants.Colors.primary
        avatar.translatesAutoresizingMaskIntoConstraints = false
        avatarRing.addSubview(avatar)

        nameLabel.font = UIFont.systemFont(ofSize: 17, weight: .bold)
        nameLabel.textColor = Constants.Colors.label
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        metaLabel.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        metaLabel.textColor = Constants.Colors.secondaryLabel
        metaLabel.numberOfLines = 2

        bioLabel.font = UIFont.systemFont(ofSize: 14)
        bioLabel.textColor = Constants.Colors.secondaryLabel
        bioLabel.numberOfLines = 2

        chips.axis = .horizontal
        chips.spacing = 6
        chips.alignment = .center

        footnoteLabel.font = UIFont.systemFont(ofSize: 12, weight: .medium)
        footnoteLabel.textColor = Constants.Colors.tertiaryLabel
        footnoteLabel.numberOfLines = 2

        let nameRow = UIStackView(arrangedSubviews: [nameLabel, badgeLabel])
        nameRow.spacing = 8
        nameRow.alignment = .center

        let identity = UIStackView(arrangedSubviews: [nameRow, metaLabel])
        identity.axis = .vertical
        identity.spacing = 3

        buttons.axis = .vertical
        buttons.spacing = 6
        buttons.alignment = .fill
        buttons.addArrangedSubview(actionButton)
        buttons.addArrangedSubview(secondaryButton)
        buttons.setContentHuggingPriority(.required, for: .horizontal)
        buttons.setContentCompressionResistancePriority(.required, for: .horizontal)

        checkView.setContentHuggingPriority(.required, for: .horizontal)
        checkView.setContentCompressionResistancePriority(.required, for: .horizontal)

        let top = UIStackView(arrangedSubviews: [avatarRing, identity, buttons, checkView])
        top.spacing = 12
        top.alignment = .center

        footer.addArrangedSubview(pillLabel)
        footer.addArrangedSubview(footnoteLabel)
        footer.addArrangedSubview(UIView())
        footer.spacing = 8
        footer.alignment = .center

        let story = UIStackView(arrangedSubviews: [bioLabel, chips, footer])
        story.axis = .vertical
        story.spacing = 10

        photoView.contentMode = .scaleAspectFill
        photoView.clipsToBounds = true
        photoView.layer.cornerRadius = 14
        photoView.layer.cornerCurve = .continuous
        photoView.backgroundColor = Constants.Colors.tertiaryBackground
        photoView.translatesAutoresizingMaskIntoConstraints = false

        bottom.addArrangedSubview(story)
        bottom.addArrangedSubview(photoView)
        bottom.spacing = 12
        bottom.alignment = .top

        let column = UIStackView(arrangedSubviews: [top, bottom])
        column.axis = .vertical
        column.spacing = 12
        embed(column)

        NSLayoutConstraint.activate([
            avatarRing.widthAnchor.constraint(equalToConstant: 58),
            avatarRing.heightAnchor.constraint(equalToConstant: 58),
            avatar.centerXAnchor.constraint(equalTo: avatarRing.centerXAnchor),
            avatar.centerYAnchor.constraint(equalTo: avatarRing.centerYAnchor),
            avatar.widthAnchor.constraint(equalToConstant: 50),
            avatar.heightAnchor.constraint(equalToConstant: 50),
            photoView.widthAnchor.constraint(equalToConstant: 76),
            photoView.heightAnchor.constraint(equalToConstant: 76)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(_ model: RichPersonCard) {
        nameLabel.text = model.name

        switch model.ring {
        case .none: avatarRing.backgroundColor = .clear
        case .you: avatarRing.backgroundColor = Constants.Colors.accent
        case .connected: avatarRing.backgroundColor = Constants.Colors.primary
        case .custom(let color): avatarRing.backgroundColor = color
        }

        if let badge = model.badge {
            RichStyle.stylePill(badgeLabel, text: badge.text, tint: badge.tint)
            badgeLabel.isHidden = false
        } else {
            badgeLabel.isHidden = true
        }

        metaLabel.text = model.meta
        metaLabel.isHidden = (model.meta ?? "").isEmpty
        bioLabel.text = model.bio
        bioLabel.isHidden = (model.bio ?? "").isEmpty

        chips.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for chip in model.chips {
            if chip.text.hasPrefix("+") && chip.symbol == nil {
                chips.addArrangedSubview(RichStyle.moreChip(chip.text))
            } else {
                chips.addArrangedSubview(RichStyle.chip(chip.text, symbol: chip.symbol, tint: chip.tint))
            }
        }
        chips.addArrangedSubview(UIView())
        chips.isHidden = model.chips.isEmpty

        if let pill = model.pill {
            RichStyle.stylePill(pillLabel, text: pill.text, tint: pill.tint, size: 13)
            pillLabel.insets = UIEdgeInsets(top: 4, left: 9, bottom: 4, right: 9)
            pillLabel.isHidden = false
        } else {
            pillLabel.isHidden = true
        }
        footnoteLabel.text = model.footnote
        footnoteLabel.isHidden = (model.footnote ?? "").isEmpty
        footer.isHidden = pillLabel.isHidden && footnoteLabel.isHidden

        Self.style(actionButton, model.action)
        Self.style(secondaryButton, model.secondaryAction)
        buttons.isHidden = model.action == nil && model.secondaryAction == nil

        checkView.isHidden = model.check == nil
        if let checked = model.check {
            checkView.image = Self.checkImage(checked)
            checkView.tintColor = checked ? Constants.Colors.primary : Constants.Colors.tertiaryLabel
        }
        emphasized = model.check == true

        avatarURL = model.pictureURL
        avatar.image = UIImage(systemName: "person.crop.circle.fill")
        let pictureURL = model.pictureURL
        Self.load(pictureURL, into: avatar, check: { [weak self] in self?.avatarURL == pictureURL })

        photoURL = model.thumbnailURL
        photoView.image = nil
        photoView.isHidden = model.thumbnailURL == nil
        let thumb = model.thumbnailURL
        Self.load(thumb, into: photoView, check: { [weak self] in self?.photoURL == thumb },
                  failed: { [weak self] in
                      guard let self, self.photoURL == thumb else { return }
                      self.photoView.isHidden = true
                  })

        let storyEmpty = bioLabel.isHidden && chips.isHidden && footer.isHidden
        bottom.isHidden = storyEmpty && photoView.isHidden
    }

    private static func makeButton(target: Any, action: Selector) -> UIButton {
        let button = UIButton.smallActionButton(title: "", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
        button.addTarget(target, action: action, for: .touchUpInside)
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        return button
    }

    private static func style(_ button: UIButton, _ action: RichPersonCard.Action?) {
        guard let action else { button.isHidden = true; return }
        button.isHidden = false
        button.isEnabled = action.enabled
        button.setTitle(action.title, for: .normal)
        button.layer.borderWidth = 0
        switch action.style {
        case .primary:
            button.setTitleColor(.white, for: .normal)
            button.backgroundColor = Constants.Colors.primary
        case .secondary:
            button.setTitleColor(Constants.Colors.primary, for: .normal)
            button.backgroundColor = Constants.Colors.primary.withAlphaComponent(0.14)
        case .muted:
            button.setTitleColor(.systemGray, for: .normal)
            button.backgroundColor = .systemGray5
        case .destructive:
            button.setTitleColor(.systemRed, for: .normal)
            button.backgroundColor = UIColor.systemRed.withAlphaComponent(0.12)
        }
    }

    @objc private func actionTapped() { onAction?() }
    @objc private func secondaryTapped() { onSecondaryAction?() }

    override func prepareForReuse() {
        super.prepareForReuse()
        avatar.image = nil
        photoView.image = nil
        avatarURL = nil
        photoURL = nil
        onAction = nil
        onSecondaryAction = nil
    }
}

// MARK: - Row card

/// Everything a non-person row can show: a place, a store, an order, a tool
struct RichRowCard {
    enum Leading {
        case none
        /// A colored tile with a white symbol
        case symbol(String, UIColor)
        /// A photo, rounded square (places, orders) or round (people, logos)
        case image(url: String?, placeholder: String, tint: UIColor, round: Bool)
    }
    enum Trailing {
        case none
        case chevron
        /// A bold value on the right ("+25", "$12.40", "3")
        case value(String, UIColor)
        case button(title: String, style: RichPersonCard.ActionStyle)
        /// Picker rows: a filled check or an empty ring
        case check(Bool)
        /// A switch; changes come back through `onToggle`
        case toggle(Bool)
    }

    var title: String
    var leading: Leading = .none
    var subtitle: String?
    /// A small pill after the title ("OPEN", "NEW")
    var badge: (text: String, tint: UIColor)?
    var chips: [RichChip] = []
    var footnote: String?
    var trailing: Trailing = .chevron
    /// Dimmed (a used code, a hidden order)
    var muted = false

    init(title: String) { self.title = title }
}

/// A place, store, order or tool as a card: a tile or photo, a title and
/// pill, a line or two, chips, and a value, button or chevron on the right
class RichRowCardCell: RichCardCell {
    static let reuseId = "RichRowCardCell"

    var onButton: (() -> Void)?
    var onToggle: ((Bool) -> Void)?

    private let toggle = UISwitch()
    private let checkView = UIImageView()
    private let leadingView = UIImageView()
    private var leadingSize: NSLayoutConstraint!
    private let titleLabel = UILabel()
    private let badgeLabel = PaddedPillLabel()
    private let subtitleLabel = UILabel()
    private let chips = UIStackView()
    private let footnoteLabel = UILabel()
    private let valueLabel = UILabel()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)))
    private lazy var button: UIButton = {
        let button = UIButton.smallActionButton(title: "", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
        button.addTarget(self, action: #selector(buttonTapped), for: .touchUpInside)
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        return button
    }()
    private var imageURL: String?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)

        leadingView.contentMode = .scaleAspectFill
        leadingView.clipsToBounds = true
        leadingView.translatesAutoresizingMaskIntoConstraints = false
        leadingSize = leadingView.widthAnchor.constraint(equalToConstant: 52)

        titleLabel.font = UIFont.systemFont(ofSize: 16, weight: .bold)
        titleLabel.textColor = Constants.Colors.label
        titleLabel.numberOfLines = 2
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        subtitleLabel.font = UIFont.systemFont(ofSize: 14)
        subtitleLabel.textColor = Constants.Colors.secondaryLabel
        subtitleLabel.numberOfLines = 3

        chips.axis = .horizontal
        chips.spacing = 6
        chips.alignment = .center

        footnoteLabel.font = UIFont.systemFont(ofSize: 12, weight: .medium)
        footnoteLabel.textColor = Constants.Colors.tertiaryLabel
        footnoteLabel.numberOfLines = 2

        valueLabel.font = RichStyle.roundedFont(size: 17, weight: .heavy)
        valueLabel.setContentHuggingPriority(.required, for: .horizontal)
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)

        chevron.tintColor = Constants.Colors.tertiaryLabel
        chevron.setContentHuggingPriority(.required, for: .horizontal)

        let titleRow = UIStackView(arrangedSubviews: [titleLabel, badgeLabel])
        titleRow.spacing = 8
        titleRow.alignment = .center

        let text = UIStackView(arrangedSubviews: [titleRow, subtitleLabel, chips, footnoteLabel])
        text.axis = .vertical
        text.spacing = 4
        text.setCustomSpacing(8, after: subtitleLabel)
        text.setCustomSpacing(8, after: chips)

        toggle.onTintColor = Constants.Colors.primary
        toggle.addTarget(self, action: #selector(toggled), for: .valueChanged)
        checkView.setContentHuggingPriority(.required, for: .horizontal)

        let row = UIStackView(arrangedSubviews: [leadingView, text, valueLabel, button, toggle, checkView, chevron])
        row.spacing = 12
        row.alignment = .center
        embed(row, padding: 12)

        NSLayoutConstraint.activate([
            leadingSize,
            leadingView.heightAnchor.constraint(equalTo: leadingView.widthAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(_ model: RichRowCard) {
        titleLabel.text = model.title
        subtitleLabel.text = model.subtitle
        subtitleLabel.isHidden = (model.subtitle ?? "").isEmpty
        footnoteLabel.text = model.footnote
        footnoteLabel.isHidden = (model.footnote ?? "").isEmpty

        if let badge = model.badge {
            RichStyle.stylePill(badgeLabel, text: badge.text, tint: badge.tint)
            badgeLabel.isHidden = false
        } else {
            badgeLabel.isHidden = true
        }

        chips.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for chip in model.chips {
            chips.addArrangedSubview(RichStyle.chip(chip.text, symbol: chip.symbol, tint: chip.tint))
        }
        chips.addArrangedSubview(UIView())
        chips.isHidden = model.chips.isEmpty

        imageURL = nil
        leadingView.layer.cornerCurve = .continuous
        switch model.leading {
        case .none:
            leadingView.isHidden = true
        case .symbol(let symbol, let tint):
            leadingView.isHidden = false
            leadingSize.constant = 44
            leadingView.layer.cornerRadius = 0
            leadingView.backgroundColor = .clear
            leadingView.contentMode = .center
            leadingView.image = RichStyle.iconTile(symbol: symbol, tint: tint, size: 44)
        case .image(let url, let placeholder, let tint, let round):
            leadingView.isHidden = false
            leadingSize.constant = 56
            leadingView.layer.cornerRadius = round ? 28 : 14
            leadingView.backgroundColor = tint.withAlphaComponent(0.16)
            leadingView.contentMode = .center
            leadingView.tintColor = tint
            leadingView.image = UIImage(systemName: placeholder, withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold))
            imageURL = url
            if let url, !url.isEmpty {
                ImageService.shared.loadImage(from: url) { [weak self] image in
                    DispatchQueue.main.async {
                        guard let self, self.imageURL == url, let image else { return }
                        self.leadingView.contentMode = .scaleAspectFill
                        self.leadingView.image = image
                    }
                }
            }
        }

        valueLabel.isHidden = true
        button.isHidden = true
        chevron.isHidden = true
        toggle.isHidden = true
        checkView.isHidden = true
        var checked = false
        switch model.trailing {
        case .none: break
        case .check(let isOn):
            checked = isOn
            checkView.isHidden = false
            checkView.image = Self.checkImage(isOn)
            checkView.tintColor = isOn ? Constants.Colors.primary : Constants.Colors.tertiaryLabel
        case .toggle(let isOn):
            toggle.isHidden = false
            toggle.isOn = isOn
        case .chevron: chevron.isHidden = false
        case .value(let text, let tint):
            valueLabel.text = text
            valueLabel.textColor = tint
            valueLabel.isHidden = false
        case .button(let title, let style):
            button.isHidden = false
            button.setTitle(title, for: .normal)
            switch style {
            case .primary:
                button.setTitleColor(.white, for: .normal)
                button.backgroundColor = Constants.Colors.primary
            case .secondary:
                button.setTitleColor(Constants.Colors.primary, for: .normal)
                button.backgroundColor = Constants.Colors.primary.withAlphaComponent(0.14)
            case .muted:
                button.setTitleColor(.systemGray, for: .normal)
                button.backgroundColor = .systemGray5
            case .destructive:
                button.setTitleColor(.systemRed, for: .normal)
                button.backgroundColor = UIColor.systemRed.withAlphaComponent(0.12)
            }
        }

        card.alpha = model.muted ? 0.6 : 1
        emphasized = checked
    }

    @objc private func buttonTapped() { onButton?() }
    @objc private func toggled() { onToggle?(toggle.isOn) }

    override func prepareForReuse() {
        super.prepareForReuse()
        imageURL = nil
        leadingView.image = nil
        onButton = nil
        onToggle = nil
    }
}
