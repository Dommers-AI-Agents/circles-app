import UIKit

/// Who saved a place (Wes, 2026-12-08: "make it pretty? Richer?"). The
/// place's photo fades into the brand wash behind a header with everyone's
/// faces; each saver is a card: their city and place count, the circles they
/// put it in, their rating, a photo they took and when they saved it.
class PlaceSaversViewController: BaseViewController {

    // MARK: - Properties
    var placeId: String?
    var placeName: String?

    /// One saver: who they are and what their saves say
    private struct Row {
        var user: User
        let story: PlaceSaverStory
    }

    private var sections: [(title: String?, symbol: String, rows: [Row])] = []

    // MARK: - UI Elements
    private let backdrop = FirstRunBackdropView()
    private let header = PlaceSaversHeaderView()

    private let tableView: UITableView = {
        let tableView = UITableView(frame: .zero, style: .grouped)
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.separatorStyle = .none
        tableView.backgroundColor = .clear
        tableView.rowHeight = UITableView.automaticDimension
        tableView.estimatedRowHeight = 150
        tableView.sectionFooterHeight = 4
        tableView.contentInset.bottom = 24
        return tableView
    }()

    // MARK: - Configuration
    override var emptyStateMessage: String? { "No savers to show yet\n\nWhen people save this place to their circles, they'll appear here." }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        sizeHeaderToFit()
    }

    // MARK: - Setup
    private func setupUI() {
        title = nil
        navigationItem.backButtonTitle = "Saved by"
        view.backgroundColor = Constants.Colors.background

        backdrop.translatesAutoresizingMaskIntoConstraints = false
        view.insertSubview(backdrop, at: 0)
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        header.configure(placeName: placeName, summary: nil, faces: [])
        tableView.tableHeaderView = header

        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(PlaceSaverCardCell.self, forCellReuseIdentifier: PlaceSaverCardCell.reuseId)
    }

    private func sizeHeaderToFit() {
        guard let header = tableView.tableHeaderView else { return }
        let width = tableView.bounds.width
        guard width > 0 else { return }
        let size = header.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        )
        if header.frame.size != CGSize(width: width, height: size.height) {
            header.frame.size = CGSize(width: width, height: size.height)
            tableView.tableHeaderView = header
        }
    }

    // MARK: - Data Loading
    override func loadData(completion: (() -> Void)?) {
        guard let placeId = placeId else {
            completion?()
            return
        }

        PlaceService.shared.fetchPlaceSavers(id: placeId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { completion?(); return }
                switch result {
                case .success(let response):
                    self.apply(response)
                case .failure(let error):
                    self.showError(error)
                    self.updateEmptyState()
                }
                completion?()
            }
        }
    }

    private func apply(_ response: PlaceSaversResponse) {
        let rows = zip(response.savers, response.stories).map { Row(user: $0, story: $1) }
        let isNetwork: (Row) -> Bool = { $0.user.connectionStatus == "accepted" || $0.user.connectionStatus == "self" }
        let inNetwork = rows.filter(isNetwork)
        let others = rows.filter { !isNetwork($0) }

        if inNetwork.isEmpty || others.isEmpty {
            sections = [(title: nil, symbol: "", rows: inNetwork + others)]
        } else {
            sections = [
                (title: "In your network", symbol: "person.2.fill", rows: inNetwork),
                (title: "Others who saved it", symbol: "sparkles", rows: others)
            ]
        }

        let friends = rows.filter { $0.user.connectionStatus == "accepted" }.count
        let includesYou = rows.contains { $0.user.connectionStatus == "self" }
        let summary = rows.isEmpty ? nil : PlaceSaverCopy.summary(total: rows.count, inNetwork: friends, includesYou: includesYou)
        header.configure(placeName: response.place?.name ?? placeName,
                         summary: summary,
                         faces: rows.prefix(6).map(\.user.profilePicture))
        backdrop.showPhoto(from: response.place?.photoUrl)

        tableView.reloadData()
        view.setNeedsLayout()
        updateEmptyState()
    }

    private func updateEmptyState() {
        if sections.allSatisfy({ $0.rows.isEmpty }) {
            showEmptyState()
        } else {
            hideEmptyState()
        }
    }

    // MARK: - Actions
    private func sendConnectionRequest(to user: User, at indexPath: IndexPath) {
        NetworkManager.shared.sendConnectionRequest(to: user.id) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    guard let self = self,
                          indexPath.section < self.sections.count,
                          indexPath.row < self.sections[indexPath.section].rows.count else { return }
                    // Connecting implies following (the server auto-follows on connect)
                    self.sections[indexPath.section].rows[indexPath.row].user = user.copy(
                        connectionStatus: "pending",
                        isFollowing: true
                    )
                    self.tableView.reloadRows(at: [indexPath], with: .none)
                case .failure(let error):
                    self?.showError(error)
                }
            }
        }
    }
}

// MARK: - UITableViewDataSource
extension PlaceSaversViewController: UITableViewDataSource {
    func numberOfSections(in tableView: UITableView) -> Int {
        return sections.count
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return sections[section].rows.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: PlaceSaverCardCell.reuseId, for: indexPath) as! PlaceSaverCardCell
        let row = sections[indexPath.section].rows[indexPath.row]
        cell.configure(with: row.user, story: row.story)
        cell.onConnectTapped = { [weak self] in
            self?.sendConnectionRequest(to: row.user, at: indexPath)
        }
        return cell
    }
}

// MARK: - UITableViewDelegate
extension PlaceSaversViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let user = sections[indexPath.section].rows[indexPath.row].user

        let profileVC = ProfileViewController(user: user)
        navigationController?.pushViewController(profileVC, animated: true)
    }

    func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard let title = sections[section].title else { return nil }
        return PlaceSaversSectionHeader(title: title, symbol: sections[section].symbol)
    }

    func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        sections[section].title == nil ? 4 : 40
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let offset = scrollView.contentOffset.y + scrollView.adjustedContentInset.top
        backdrop.follow(scrollOffset: offset)
        // The big place name says it at the top; over the photo a small
        // title is hard to read, so it comes in once the header scrolls away
        let wanted: String? = offset > header.bounds.height - 40 ? "Saved by" : nil
        if title != wanted { title = wanted }
    }
}

// MARK: - Header

/// The place's name, how many saved it, and a row of their faces
final class PlaceSaversHeaderView: UIView {
    private let nameLabel = UILabel()
    private let summaryLabel = UILabel()
    private let faces = UIStackView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear

        nameLabel.font = {
            let base = UIFont.systemFont(ofSize: 30, weight: .heavy)
            guard let rounded = base.fontDescriptor.withDesign(.rounded) else { return base }
            return UIFont(descriptor: rounded, size: 30)
        }()
        nameLabel.textColor = Constants.Colors.label
        nameLabel.numberOfLines = 2
        nameLabel.adjustsFontSizeToFitWidth = true
        nameLabel.minimumScaleFactor = 0.7
        nameLabel.layer.shadowColor = UIColor.black.cgColor
        nameLabel.layer.shadowOpacity = 0.35
        nameLabel.layer.shadowRadius = 6
        nameLabel.layer.shadowOffset = .zero

        summaryLabel.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        summaryLabel.textColor = Constants.Colors.label.withAlphaComponent(0.85)
        summaryLabel.numberOfLines = 0

        faces.axis = .horizontal
        faces.spacing = -12
        faces.alignment = .center

        let stack = UIStackView(arrangedSubviews: [faces, nameLabel, summaryLabel])
        stack.axis = .vertical
        stack.spacing = 8
        stack.setCustomSpacing(14, after: faces)
        stack.alignment = .leading
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 96),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -20),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(placeName: String?, summary: String?, faces pictures: [String?]) {
        nameLabel.text = placeName
        nameLabel.isHidden = (placeName ?? "").isEmpty
        summaryLabel.text = summary
        summaryLabel.isHidden = summary == nil

        faces.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for picture in pictures {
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
        faces.isHidden = pictures.isEmpty
    }
}

/// "👥 In your network" over a group of cards
final class PlaceSaversSectionHeader: UIView {
    init(title: String, symbol: String) {
        super.init(frame: .zero)
        let label = UILabel()
        let text = NSMutableAttributedString()
        if let image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)) {
            text.append(NSAttributedString(attachment: NSTextAttachment(image: image.withTintColor(Constants.Colors.primary, renderingMode: .alwaysOriginal))))
            text.append(NSAttributedString(string: "  "))
        }
        text.append(NSAttributedString(string: title.uppercased(), attributes: [
            .font: UIFont.systemFont(ofSize: 13, weight: .bold),
            .foregroundColor: Constants.Colors.secondaryLabel,
            .kern: 0.8
        ]))
        label.attributedText = text
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 22),
            label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}

// MARK: - Saver card

class PlaceSaverCardCell: UITableViewCell {
    static let reuseId = "PlaceSaverCardCell"

    var onConnectTapped: (() -> Void)?

    // MARK: - UI Elements
    private let card: UIView = {
        let view = UIView()
        view.backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.88)
        view.layer.cornerRadius = 20
        view.layer.cornerCurve = .continuous
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor.white.withAlphaComponent(0.06).cgColor
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private let avatarRing = UIView()
    private let profileImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.backgroundColor = Constants.Colors.tertiaryBackground
        imageView.layer.cornerRadius = 25
        imageView.translatesAutoresizingMaskIntoConstraints = false
        return imageView
    }()

    private let nameLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 17, weight: .bold)
        label.textColor = Constants.Colors.label
        return label
    }()

    private let badgeLabel = PaddedPillLabel()

    private let metaLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = Constants.Colors.secondaryLabel
        return label
    }()

    private let bioLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 14)
        label.textColor = Constants.Colors.secondaryLabel
        label.numberOfLines = 2
        return label
    }()

    private let chips: UIStackView = {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 6
        stack.alignment = .center
        return stack
    }()

    private let ratingLabel = PaddedPillLabel()

    private let savedLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 12, weight: .medium)
        label.textColor = Constants.Colors.tertiaryLabel
        return label
    }()

    private let photoView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.layer.cornerRadius = 14
        imageView.layer.cornerCurve = .continuous
        imageView.backgroundColor = Constants.Colors.tertiaryBackground
        imageView.translatesAutoresizingMaskIntoConstraints = false
        return imageView
    }()

    private lazy var connectButton: UIButton = {
        let button = UIButton.smallActionButton(title: "Connect", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 6, left: 14, bottom: 6, right: 14)
        button.addTarget(self, action: #selector(connectTapped), for: .touchUpInside)
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        return button
    }()

    private var photoURL: String?
    private var avatarURL: String?

    // MARK: - Init
    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        setupUI()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Setup
    private func setupUI() {
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        let selected = UIView()
        selected.backgroundColor = .clear
        selectedBackgroundView = selected

        contentView.addSubview(card)

        avatarRing.translatesAutoresizingMaskIntoConstraints = false
        avatarRing.layer.cornerRadius = 29
        avatarRing.addSubview(profileImageView)

        badgeLabel.font = UIFont.systemFont(ofSize: 11, weight: .bold)
        badgeLabel.insets = UIEdgeInsets(top: 3, left: 8, bottom: 3, right: 8)
        badgeLabel.setContentHuggingPriority(.required, for: .horizontal)

        let nameRow = UIStackView(arrangedSubviews: [nameLabel, badgeLabel])
        nameRow.spacing = 8
        nameRow.alignment = .center
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let identity = UIStackView(arrangedSubviews: [nameRow, metaLabel])
        identity.axis = .vertical
        identity.spacing = 3

        let top = UIStackView(arrangedSubviews: [avatarRing, identity, connectButton])
        top.spacing = 12
        top.alignment = .center

        ratingLabel.font = UIFont.systemFont(ofSize: 13, weight: .heavy)
        ratingLabel.textColor = UIColor.systemYellow
        ratingLabel.backgroundColor = UIColor.systemYellow.withAlphaComponent(0.16)
        ratingLabel.insets = UIEdgeInsets(top: 4, left: 9, bottom: 4, right: 9)
        ratingLabel.setContentHuggingPriority(.required, for: .horizontal)

        let footer = UIStackView(arrangedSubviews: [ratingLabel, savedLabel, UIView()])
        footer.spacing = 8
        footer.alignment = .center

        let story = UIStackView(arrangedSubviews: [bioLabel, chips, footer])
        story.axis = .vertical
        story.spacing = 10
        story.alignment = .fill

        let bottom = UIStackView(arrangedSubviews: [story, photoView])
        bottom.spacing = 12
        bottom.alignment = .top

        let column = UIStackView(arrangedSubviews: [top, bottom])
        column.axis = .vertical
        column.spacing = 12
        column.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(column)

        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 6),
            card.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
            card.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
            card.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16),

            column.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            column.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14),
            column.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            column.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),

            avatarRing.widthAnchor.constraint(equalToConstant: 58),
            avatarRing.heightAnchor.constraint(equalToConstant: 58),
            profileImageView.centerXAnchor.constraint(equalTo: avatarRing.centerXAnchor),
            profileImageView.centerYAnchor.constraint(equalTo: avatarRing.centerYAnchor),
            profileImageView.widthAnchor.constraint(equalToConstant: 50),
            profileImageView.heightAnchor.constraint(equalToConstant: 50),

            photoView.widthAnchor.constraint(equalToConstant: 76),
            photoView.heightAnchor.constraint(equalToConstant: 76)
        ])
    }

    override func setHighlighted(_ highlighted: Bool, animated: Bool) {
        super.setHighlighted(highlighted, animated: animated)
        UIView.animate(withDuration: 0.15) {
            self.card.transform = highlighted ? CGAffineTransform(scaleX: 0.98, y: 0.98) : .identity
        }
    }

    // MARK: - Configuration
    func configure(with user: User, story: PlaceSaverStory) {
        let isSelf = user.connectionStatus == "self"
        let isConnected = user.connectionStatus == "accepted" || user.connectionStatus == "connected"
        nameLabel.text = isSelf ? "You" : user.displayName

        // A ring and a chip say how they're related to you
        switch (isSelf, isConnected) {
        case (true, _):
            // "You" already says it; the teal ring marks it
            avatarRing.backgroundColor = Constants.Colors.accent
            badgeLabel.isHidden = true
        case (_, true):
            avatarRing.backgroundColor = Constants.Colors.primary
            setBadge("CONNECTED", color: Constants.Colors.primary)
        default:
            avatarRing.backgroundColor = .clear
            badgeLabel.isHidden = true
        }

        metaLabel.text = PlaceSaverCopy.metaLine(story)
        metaLabel.isHidden = metaLabel.text == nil

        let bio = user.bio?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        bioLabel.text = bio
        bioLabel.isHidden = bio.isEmpty

        chips.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let chipNames = PlaceSaverCopy.circleChips(story)
        for name in chipNames {
            chips.addArrangedSubview(Self.chip(name, isMore: name.hasPrefix("+")))
        }
        chips.addArrangedSubview(UIView())
        chips.isHidden = chipNames.isEmpty

        if let rating = PlaceSaverCopy.ratingText(story) {
            ratingLabel.text = "★ \(rating)"
            ratingLabel.isHidden = false
        } else {
            ratingLabel.isHidden = true
        }
        savedLabel.text = PlaceSaverCopy.savedLine(story)
        savedLabel.isHidden = savedLabel.text == nil
        let footerEmpty = ratingLabel.isHidden && savedLabel.isHidden
        ratingLabel.superview?.isHidden = footerEmpty

        configureConnectButton(for: user.connectionStatus)

        avatarURL = user.profilePicture
        profileImageView.image = UIImage(systemName: "person.crop.circle.fill")
        profileImageView.tintColor = Constants.Colors.primary
        if let profilePicture = user.profilePicture, !profilePicture.isEmpty {
            ImageService.shared.loadImage(from: profilePicture) { [weak self] image in
                DispatchQueue.main.async {
                    guard let self, self.avatarURL == profilePicture, let image else { return }
                    self.profileImageView.image = image
                }
            }
        }

        photoURL = story.photoUrl
        photoView.image = nil
        photoView.isHidden = story.photoUrl == nil
        if let url = story.photoUrl {
            ImageService.shared.loadImage(from: url) { [weak self] image in
                DispatchQueue.main.async {
                    guard let self, self.photoURL == url else { return }
                    if let image { self.photoView.image = image } else { self.photoView.isHidden = true }
                }
            }
        }

        // The bottom block can end up with nothing in it
        let storyEmpty = bioLabel.isHidden && chips.isHidden && footerEmpty
        photoView.superview?.isHidden = storyEmpty && photoView.isHidden
    }

    private func setBadge(_ text: String, color: UIColor) {
        badgeLabel.text = text
        badgeLabel.textColor = color
        badgeLabel.backgroundColor = color.withAlphaComponent(0.16)
        badgeLabel.isHidden = false
    }

    /// A tinted capsule naming one circle
    private static func chip(_ name: String, isMore: Bool) -> UIView {
        let label = PaddedPillLabel()
        label.insets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)
        label.font = UIFont.systemFont(ofSize: 12, weight: .semibold)
        label.lineBreakMode = .byTruncatingTail
        if isMore {
            label.text = name
            label.textColor = Constants.Colors.secondaryLabel
            label.backgroundColor = Constants.Colors.tertiaryBackground
            label.setContentCompressionResistancePriority(.required, for: .horizontal)
        } else {
            let text = NSMutableAttributedString()
            if let icon = UIImage(systemName: "circle.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 10, weight: .bold)) {
                text.append(NSAttributedString(attachment: NSTextAttachment(image: icon.withTintColor(Constants.Colors.primary, renderingMode: .alwaysOriginal))))
                text.append(NSAttributedString(string: " "))
            }
            text.append(NSAttributedString(string: name))
            label.attributedText = text
            label.textColor = Constants.Colors.label
            label.backgroundColor = Constants.Colors.primary.withAlphaComponent(0.14)
        }
        return label
    }

    private func configureConnectButton(for connectionStatus: String?) {
        connectButton.isHidden = false
        connectButton.isEnabled = false
        connectButton.layer.borderWidth = 0

        switch connectionStatus {
        case "self", "accepted", "connected":
            // The ring and chip already say it
            connectButton.isHidden = true
        case "pending":
            connectButton.setTitle("Pending", for: .normal)
            connectButton.setTitleColor(.systemGray, for: .normal)
            connectButton.backgroundColor = .systemGray5
        default:
            connectButton.isEnabled = true
            connectButton.setTitle("Connect", for: .normal)
            connectButton.setTitleColor(.white, for: .normal)
            connectButton.backgroundColor = Constants.Colors.primary
        }
    }

    @objc private func connectTapped() {
        onConnectTapped?()
    }

    // MARK: - Reuse
    override func prepareForReuse() {
        super.prepareForReuse()
        profileImageView.image = nil
        photoView.image = nil
        avatarURL = nil
        photoURL = nil
        nameLabel.text = nil
        bioLabel.text = nil
        onConnectTapped = nil
    }
}
