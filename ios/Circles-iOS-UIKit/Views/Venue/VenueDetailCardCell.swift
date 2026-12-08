import UIKit

/// A rich card that never cuts its words short, for rows the store's team
/// acts on in full: an order's every item and note, a customer's whole
/// feedback note. RichRowCardCell caps its lines; this one wraps them all.
final class VenueDetailCardCell: RichCardCell {
    static let reuseId = "VenueDetailCardCell"

    enum Leading {
        case symbol(String, UIColor)
        /// A round face (a customer)
        case face(String?)
    }

    struct Model {
        var title: String
        var leading: Leading
        var pill: (text: String, tint: UIColor)?
        /// At most two short ones; they don't wrap
        var chips: [RichChip] = []
        /// Every line in full
        var body: String?
        var bodyColor: UIColor = Constants.Colors.label
        var footnote: String?
        var value: (text: String, tint: UIColor)?
    }

    private let leadingView = UIImageView()
    private let titleLabel = UILabel()
    private let pillLabel = PaddedPillLabel()
    private let valueLabel = UILabel()
    private let chips = UIStackView()
    private let bodyLabel = UILabel()
    private let footnoteLabel = UILabel()
    private var faceURL: String?

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        leadingView.contentMode = .scaleAspectFill
        leadingView.clipsToBounds = true
        leadingView.translatesAutoresizingMaskIntoConstraints = false
        leadingView.tintColor = Constants.Colors.primary

        titleLabel.font = UIFont.systemFont(ofSize: 16, weight: .bold)
        titleLabel.textColor = Constants.Colors.label
        titleLabel.numberOfLines = 2
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        valueLabel.font = RichStyle.roundedFont(size: 17, weight: .heavy)
        valueLabel.setContentHuggingPriority(.required, for: .horizontal)
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)

        chips.axis = .horizontal
        chips.spacing = 6
        chips.alignment = .center

        bodyLabel.font = UIFont.systemFont(ofSize: 15)
        bodyLabel.numberOfLines = 0

        footnoteLabel.font = UIFont.systemFont(ofSize: 12, weight: .medium)
        footnoteLabel.textColor = Constants.Colors.secondaryLabel
        footnoteLabel.numberOfLines = 0

        let titleRow = UIStackView(arrangedSubviews: [titleLabel, pillLabel, UIView(), valueLabel])
        titleRow.spacing = 8
        titleRow.alignment = .center

        let text = UIStackView(arrangedSubviews: [titleRow, chips, bodyLabel, footnoteLabel])
        text.axis = .vertical
        text.spacing = 6

        let row = UIStackView(arrangedSubviews: [leadingView, text])
        row.spacing = 12
        row.alignment = .top
        embed(row, padding: 12)

        NSLayoutConstraint.activate([
            leadingView.widthAnchor.constraint(equalToConstant: 44),
            leadingView.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(_ model: Model) {
        titleLabel.text = model.title
        if let pill = model.pill {
            RichStyle.stylePill(pillLabel, text: pill.text, tint: pill.tint)
            pillLabel.isHidden = false
        } else {
            pillLabel.isHidden = true
        }
        valueLabel.text = model.value?.text
        valueLabel.textColor = model.value?.tint
        valueLabel.isHidden = model.value == nil

        chips.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for chip in model.chips.prefix(2) {
            chips.addArrangedSubview(RichStyle.chip(chip.text, symbol: chip.symbol, tint: chip.tint))
        }
        chips.addArrangedSubview(UIView())
        chips.isHidden = model.chips.isEmpty

        bodyLabel.text = model.body
        bodyLabel.textColor = model.bodyColor
        bodyLabel.isHidden = (model.body ?? "").isEmpty
        footnoteLabel.text = model.footnote
        footnoteLabel.isHidden = (model.footnote ?? "").isEmpty

        faceURL = nil
        switch model.leading {
        case .symbol(let symbol, let tint):
            leadingView.layer.cornerRadius = 0
            leadingView.backgroundColor = .clear
            leadingView.contentMode = .center
            leadingView.image = RichStyle.iconTile(symbol: symbol, tint: tint, size: 44)
        case .face(let url):
            leadingView.layer.cornerRadius = 22
            leadingView.backgroundColor = Constants.Colors.tertiaryBackground
            leadingView.contentMode = .scaleAspectFill
            leadingView.image = UIImage(systemName: "person.crop.circle.fill")
            faceURL = url
            Self.load(url, into: leadingView, check: { [weak self] in self?.faceURL == url })
        }
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        faceURL = nil
        leadingView.image = nil
    }
}
