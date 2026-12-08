import UIKit

/// The look every list screen shares (Wes, 2026-12-08: "we want to have a
/// rule that all screen views are pretty and rich"; Saved by is the model).
/// A brand wash behind the table (and a photo across the top when the screen
/// is about one place), a big header that says what the screen is, and a
/// small nav title that comes in only once that header scrolls away.
///
/// Use: keep one as a property, call `install(in:tableView:)` once the table
/// is in the view, `layout()` from viewDidLayoutSubviews and `didScroll(_:)`
/// from scrollViewDidScroll.
final class RichListChrome {
    let backdrop = FirstRunBackdropView()
    let hero = RichHeroHeaderView()

    /// The nav title once the header is gone (and the back button's words)
    var compactTitle: String? {
        didSet { controller?.navigationItem.backButtonTitle = compactTitle }
    }

    private weak var controller: UIViewController?
    private weak var tableView: UITableView?
    private let showsHero: Bool
    /// The plain look when the switch is off (RichScreensPreference)
    let isRich = RichScreensPreference.isOn

    /// - Parameter showsHero: false for screens with a search bar or large
    ///   title on top; they still get the wash and the cards
    init(compactTitle: String?, showsHero: Bool = true) {
        self.compactTitle = compactTitle
        self.showsHero = showsHero
    }

    /// Puts the backdrop behind `tableView` and the header on top of it. A
    /// table that is the controller's own view (UITableViewController) gets
    /// the backdrop as its background view instead.
    func install(in controller: UIViewController, tableView: UITableView) {
        self.controller = controller
        self.tableView = tableView
        controller.view.backgroundColor = Constants.Colors.background
        guard isRich else {
            // Switched off: the plain list with its title, as before
            controller.title = compactTitle
            controller.navigationItem.backButtonTitle = compactTitle
            return
        }
        tableView.backgroundColor = .clear
        if tableView.style == .plain { tableView.separatorStyle = .none }

        if controller.view === tableView {
            if let base = controller as? BaseTableViewController {
                base.richBackdrop = backdrop
            } else {
                tableView.backgroundView = backdrop
            }
        } else {
            backdrop.translatesAutoresizingMaskIntoConstraints = false
            controller.view.insertSubview(backdrop, at: 0)
            NSLayoutConstraint.activate([
                backdrop.topAnchor.constraint(equalTo: controller.view.topAnchor),
                backdrop.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor),
                backdrop.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor),
                backdrop.bottomAnchor.constraint(equalTo: controller.view.bottomAnchor)
            ])
        }

        controller.navigationItem.backButtonTitle = compactTitle
        if showsHero {
            controller.title = nil
            tableView.tableHeaderView = hero
        } else {
            controller.title = compactTitle
        }
    }

    /// Sizes the header to its content; call from viewDidLayoutSubviews
    /// and after `hero.configure`
    func layout() {
        guard isRich, showsHero, let tableView, tableView.tableHeaderView === hero else { return }
        let width = tableView.bounds.width
        guard width > 0 else { return }
        let size = hero.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        )
        if hero.frame.size != CGSize(width: width, height: size.height) {
            hero.frame.size = CGSize(width: width, height: size.height)
            tableView.tableHeaderView = hero
        }
    }

    /// The header changed: re-measure it
    func heroDidChange() {
        tableView?.setNeedsLayout()
        controller?.view.setNeedsLayout()
        layout()
    }

    /// The photo drifts and fades; the small title comes in once the big one
    /// has scrolled under the nav bar
    func didScroll(_ scrollView: UIScrollView) {
        guard isRich else { return }
        let offset = scrollView.contentOffset.y + scrollView.adjustedContentInset.top
        backdrop.follow(scrollOffset: offset)
        guard showsHero, let controller else { return }
        let wanted: String? = offset > hero.bounds.height - 40 ? compactTitle : nil
        if controller.title != wanted { controller.title = wanted }
    }
}

// MARK: - Header

/// The top of a rich list: an optional row of faces or an icon tile, a big
/// rounded title and a line saying what's below
final class RichHeroHeaderView: UIView {
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let faces = UIStackView()
    private let tile = UIImageView()
    private let stack = UIStackView()
    private var topConstraint: NSLayoutConstraint!

    /// Room above the text, for a photo band to show (Saved by: 96)
    var topInset: CGFloat = 20 { didSet { topConstraint.constant = topInset } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear

        titleLabel.font = RichStyle.roundedFont(size: 30, weight: .heavy)
        titleLabel.textColor = Constants.Colors.label
        titleLabel.numberOfLines = 2
        titleLabel.adjustsFontSizeToFitWidth = true
        titleLabel.minimumScaleFactor = 0.7
        titleLabel.layer.shadowColor = UIColor.black.cgColor
        titleLabel.layer.shadowOpacity = 0.35
        titleLabel.layer.shadowRadius = 6
        titleLabel.layer.shadowOffset = .zero

        subtitleLabel.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        subtitleLabel.textColor = Constants.Colors.label.withAlphaComponent(0.85)
        subtitleLabel.numberOfLines = 0

        faces.axis = .horizontal
        faces.spacing = -12
        faces.alignment = .center

        tile.contentMode = .center
        tile.translatesAutoresizingMaskIntoConstraints = false
        tile.isHidden = true
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: 52),
            tile.heightAnchor.constraint(equalToConstant: 52)
        ])

        [tile, faces, titleLabel, subtitleLabel].forEach(stack.addArrangedSubview)
        stack.axis = .vertical
        stack.spacing = 8
        stack.setCustomSpacing(14, after: faces)
        stack.setCustomSpacing(14, after: tile)
        stack.alignment = .leading
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        topConstraint = stack.topAnchor.constraint(equalTo: topAnchor, constant: topInset)
        NSLayoutConstraint.activate([
            topConstraint,
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -20),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// - Parameters:
    ///   - symbol: an SF Symbol shown in a tinted tile above the title
    ///   - faces: profile picture URLs (nil = placeholder), up to six shown
    func configure(title: String?, subtitle: String?, symbol: String? = nil,
                   tint: UIColor = Constants.Colors.primary, faces pictures: [String?] = []) {
        titleLabel.text = title
        titleLabel.isHidden = (title ?? "").isEmpty
        subtitleLabel.text = subtitle
        subtitleLabel.isHidden = (subtitle ?? "").isEmpty

        if let symbol {
            tile.image = RichStyle.iconTile(symbol: symbol, tint: tint, size: 52)
            tile.isHidden = false
        } else {
            tile.isHidden = true
        }

        faces.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for picture in pictures.prefix(6) {
            let face = UIImageView()
            face.contentMode = .scaleAspectFill
            face.clipsToBounds = true
            face.layer.cornerRadius = 22
            face.layer.borderWidth = 3
            face.layer.borderColor = Constants.Colors.background.cgColor
            face.backgroundColor = Constants.Colors.tertiaryBackground
            face.tintColor = Constants.Colors.primary
            face.image = UIImage(systemName: "person.crop.circle.fill")
            face.translatesAutoresizingMaskIntoConstraints = false
            face.widthAnchor.constraint(equalToConstant: 44).isActive = true
            face.heightAnchor.constraint(equalToConstant: 44).isActive = true
            if let picture, !picture.isEmpty {
                ImageService.shared.loadImage(from: picture) { [weak face] image in
                    DispatchQueue.main.async { if let image { face?.image = image } }
                }
            }
            faces.addArrangedSubview(face)
        }
        faces.isHidden = faces.arrangedSubviews.isEmpty
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        for face in faces.arrangedSubviews {
            face.layer.borderColor = Constants.Colors.background.resolvedColor(with: traitCollection).cgColor
        }
    }
}

/// "👥 IN YOUR NETWORK" over a group of cards
final class RichSectionHeader: UIView {
    init(title: String, symbol: String? = nil, tint: UIColor = Constants.Colors.primary) {
        super.init(frame: .zero)
        let label = UILabel()
        let text = NSMutableAttributedString()
        if let symbol, let image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)) {
            text.append(NSAttributedString(attachment: NSTextAttachment(image: image.withTintColor(tint, renderingMode: .alwaysOriginal))))
            text.append(NSAttributedString(string: "  "))
        }
        text.append(NSAttributedString(string: title.uppercased(), attributes: [
            .font: UIFont.systemFont(ofSize: 13, weight: .bold),
            .foregroundColor: Constants.Colors.secondaryLabel,
            .kern: 0.8
        ]))
        label.attributedText = text
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 22),
            label.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -22),
            label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// The height a table should give it
    static let height: CGFloat = 40
}
