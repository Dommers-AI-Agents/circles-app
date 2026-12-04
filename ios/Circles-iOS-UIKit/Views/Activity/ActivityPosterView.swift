import UIKit

/// The card for an Activity row with nothing else to show (Wes, 2026-11-19:
/// "I want every activity to have a full pretty card"): the actor's photo
/// blown up and blurred as the wash, the kind's colour over it, a big symbol,
/// and the thing's name in large type. Never a flat blank rectangle.
final class ActivityPosterView: UIView {
    private let backdrop: UIImageView = {
        let view = UIImageView()
        view.contentMode = .scaleAspectFill
        view.clipsToBounds = true
        view.alpha = 0.9
        return view
    }()
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
    private let wash = CAGradientLayer()
    private let symbolView: UIImageView = {
        let view = UIImageView()
        view.contentMode = .scaleAspectFit
        view.tintColor = UIColor.white.withAlphaComponent(0.92)
        view.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 46, weight: .semibold)
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    private let titleLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 24, weight: .bold)
        label.textColor = .white
        label.numberOfLines = 3
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.7
        label.translatesAutoresizingMaskIntoConstraints = false
        label.layer.shadowColor = UIColor.black.cgColor
        label.layer.shadowOpacity = 0.35
        label.layer.shadowRadius = 4
        label.layer.shadowOffset = CGSize(width: 0, height: 1)
        return label
    }()
    private let detailLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        label.textColor = UIColor.white.withAlphaComponent(0.9)
        label.numberOfLines = 2
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    /// The poster's symbol again, huge and faint, behind a list of lines
    private let watermark: UIImageView = {
        let view = UIImageView()
        view.contentMode = .scaleAspectFit
        view.tintColor = UIColor.white.withAlphaComponent(0.13)
        view.isHidden = true
        return view
    }()
    /// A workout's exercises: name on the left, best set on the right
    private let linesView = UIView()
    private var lineRows: [(name: UILabel, value: UILabel)] = []
    private let moreLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        label.textColor = UIColor.white.withAlphaComponent(0.75)
        return label
    }()
    private var lines: [ActivityRowStyle.Line] = []
    private var moreCount = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        isUserInteractionEnabled = false
        backdrop.frame = bounds
        backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        blur.frame = bounds
        blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(backdrop)
        addSubview(blur)
        wash.startPoint = CGPoint(x: 0, y: 0)
        wash.endPoint = CGPoint(x: 1, y: 1)
        layer.addSublayer(wash)
        addSubview(watermark)
        addSubview(linesView)
        linesView.addSubview(moreLabel)
        addSubview(symbolView)
        addSubview(titleLabel)
        addSubview(detailLabel)
        NSLayoutConstraint.activate([
            symbolView.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
            symbolView.topAnchor.constraint(equalTo: topAnchor, constant: 16),
            symbolView.widthAnchor.constraint(equalToConstant: 56),
            symbolView.heightAnchor.constraint(equalToConstant: 56),
            detailLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            detailLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            detailLabel.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -14),
            titleLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            titleLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            titleLabel.bottomAnchor.constraint(equalTo: detailLabel.topAnchor, constant: -2),
            titleLabel.topAnchor.constraint(greaterThanOrEqualTo: symbolView.bottomAnchor, constant: 8)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wash.frame = bounds
        CATransaction.commit()
        layoutLines()
    }

    /// Lines start under the chip and stop above the title; the ones that
    /// don't fit on a small phone are counted into "+ N more".
    private func layoutLines() {
        guard !lines.isEmpty else { return }
        let side = bounds.height * 0.9
        watermark.transform = .identity
        watermark.frame = CGRect(x: bounds.width - side * 0.72, y: bounds.height - side * 0.80, width: side, height: side)
        watermark.transform = CGAffineTransform(rotationAngle: -.pi / 10)
        let top: CGFloat = 50
        let bottom = titleLabel.frame.minY - 8
        linesView.frame = CGRect(x: 16, y: top, width: bounds.width - 32, height: max(0, bottom - top))
        let plan = ActivityPosterLines.plan(lines: lines.count, more: moreCount, height: linesView.bounds.height)
        for (index, row) in lineRows.enumerated() {
            let shown = index < plan.shown
            row.name.isHidden = !shown
            row.value.isHidden = !shown
            guard shown else { continue }
            let y = CGFloat(index) * ActivityPosterLines.rowHeight
            let valueWidth = min(row.value.intrinsicContentSize.width, linesView.bounds.width * 0.5)
            row.value.frame = CGRect(x: linesView.bounds.width - valueWidth, y: y, width: valueWidth, height: ActivityPosterLines.rowHeight)
            row.name.frame = CGRect(x: 0, y: y, width: max(0, linesView.bounds.width - valueWidth - 10), height: ActivityPosterLines.rowHeight)
        }
        moreLabel.isHidden = plan.more == 0
        moreLabel.text = "+ \(plan.more) more"
        moreLabel.frame = CGRect(x: 0, y: CGFloat(plan.shown) * ActivityPosterLines.rowHeight, width: linesView.bounds.width, height: ActivityPosterLines.rowHeight)
    }

    private func setLines(_ newLines: [ActivityRowStyle.Line], more: Int, symbol: String) {
        lines = newLines
        moreCount = more
        lineRows.forEach { $0.name.removeFromSuperview(); $0.value.removeFromSuperview() }
        lineRows = newLines.map { line in
            let name = UILabel()
            let text = NSMutableAttributedString(string: line.name, attributes: [
                .font: UIFont.systemFont(ofSize: 16, weight: .semibold), .foregroundColor: UIColor.white])
            if line.highlighted {
                text.append(NSAttributedString(string: "  PR", attributes: [
                    .font: UIFont.systemFont(ofSize: 12, weight: .heavy),
                    .foregroundColor: UIColor(red: 1, green: 0.84, blue: 0.30, alpha: 1)]))
            }
            name.attributedText = text
            name.lineBreakMode = .byTruncatingTail
            let value = UILabel()
            value.text = line.value
            value.font = UIFont.monospacedDigitSystemFont(ofSize: 15, weight: .medium)
            value.textColor = UIColor.white.withAlphaComponent(0.88)
            value.textAlignment = .right
            linesView.addSubview(name)
            linesView.addSubview(value)
            return (name, value)
        }
        let listed = !newLines.isEmpty
        linesView.isHidden = !listed
        watermark.isHidden = !listed
        watermark.image = listed ? UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 160, weight: .bold)) : nil
        // The list takes the corner the symbol sat in, and the room a long title would wrap into
        symbolView.isHidden = listed
        titleLabel.numberOfLines = listed ? 1 : 3
        setNeedsLayout()
    }

    /// `listsLines: false` for a card that is about to show a real photo
    func configure(_ poster: ActivityRowStyle.Poster, listsLines: Bool = true) {
        photoLoadId = nil
        symbolView.image = UIImage(systemName: poster.symbol)
        symbolView.isHidden = false
        setLines(listsLines ? poster.lines : [], more: listsLines ? poster.more : 0, symbol: poster.symbol)
        titleLabel.text = poster.title
        detailLabel.text = poster.detail
        detailLabel.isHidden = poster.detail == nil
        let (a, b) = Self.colors(poster.tint)
        wash.startPoint = CGPoint(x: 0, y: 0)
        wash.endPoint = CGPoint(x: 1, y: 1)
        wash.locations = nil
        wash.colors = [a.withAlphaComponent(0.92).cgColor, b.withAlphaComponent(0.78).cgColor]
        backgroundColor = a
    }

    private var photoLoadId: String?

    /// A real picture (a workout's gym) instead of the colour: sharp, no
    /// symbol, darkened toward the bottom so the white type reads. The
    /// colour shows until the photo arrives.
    func showPhoto(url: String) {
        let loadId = UUID().uuidString
        photoLoadId = loadId
        ImageService.shared.loadImageWithKey(from: url, cacheKey: "activity_hero_\(url)") { [weak self] image in
            DispatchQueue.main.async {
                guard let self, self.photoLoadId == loadId, let image else { return }
                self.backdrop.image = image
                self.backdrop.alpha = 1
                self.blur.isHidden = true
                self.symbolView.isHidden = true
                self.wash.startPoint = CGPoint(x: 0.5, y: 0)
                self.wash.endPoint = CGPoint(x: 0.5, y: 1)
                self.wash.locations = [0.35, 1]
                self.wash.colors = [UIColor.clear.cgColor, UIColor.black.withAlphaComponent(0.72).cgColor]
            }
        }
    }

    /// The actor's photo under the wash; nil leaves the colour alone
    func setBackdrop(_ image: UIImage?) {
        backdrop.image = image
        backdrop.alpha = 0.9
        blur.isHidden = image == nil
    }

    func reset() {
        photoLoadId = nil
        backdrop.image = nil
        symbolView.image = nil
        setLines([], more: 0, symbol: "")
        titleLabel.text = nil
        detailLabel.text = nil
    }

    /// Two colours per kind, the brand's blue for anything about a place
    static func colors(_ tint: ActivityRowStyle.Tint) -> (UIColor, UIColor) {
        switch tint {
        case .brand: return (UIColor(red: 0.10, green: 0.42, blue: 0.86, alpha: 1), UIColor(red: 0.25, green: 0.70, blue: 0.95, alpha: 1))
        case .like: return (UIColor(red: 0.85, green: 0.18, blue: 0.38, alpha: 1), UIColor(red: 0.98, green: 0.45, blue: 0.40, alpha: 1))
        case .comment: return (UIColor(red: 0.05, green: 0.55, blue: 0.56, alpha: 1), UIColor(red: 0.20, green: 0.78, blue: 0.70, alpha: 1))
        case .circle: return (UIColor(red: 0.42, green: 0.25, blue: 0.80, alpha: 1), UIColor(red: 0.66, green: 0.45, blue: 0.95, alpha: 1))
        case .workout: return (UIColor(red: 0.19, green: 0.51, blue: 0.81, alpha: 1), UIColor(red: 0.30, green: 0.70, blue: 0.90, alpha: 1))
        case .run: return (UIColor(red: 0.87, green: 0.42, blue: 0.13, alpha: 1), UIColor(red: 0.98, green: 0.62, blue: 0.25, alpha: 1))
        case .mail: return (UIColor(red: 0.78, green: 0.45, blue: 0.20, alpha: 1), UIColor(red: 0.95, green: 0.70, blue: 0.40, alpha: 1))
        case .people: return (UIColor(red: 0.30, green: 0.36, blue: 0.52, alpha: 1), UIColor(red: 0.50, green: 0.58, blue: 0.75, alpha: 1))
        case .store: return (UIColor(red: 0.16, green: 0.50, blue: 0.36, alpha: 1), UIColor(red: 0.30, green: 0.72, blue: 0.52, alpha: 1))
        }
    }
}
