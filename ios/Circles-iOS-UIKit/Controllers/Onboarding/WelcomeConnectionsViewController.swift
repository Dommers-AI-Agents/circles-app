import UIKit

/// "Explore other people's maps" — the first-session moment for following
/// people. Section 1 (only if any): connection requests waiting, each with
/// an inline Accept button ON the row (a bottom "Accept All" read as
/// unrelated to the people above it — Wes, 2026-08-19). Section 2: people
/// with maps worth exploring, each with an inline Follow button. New users
/// no longer get an automatic request from Wes (2026-10-09): they follow
/// Wes and Brittany, so this always shows for a new account.
///
/// Launch-night 2026-08-15 taught us nobody finds requests behind the
/// Requests segment; this sheet is a step in the first-session chain
/// (SceneDelegate-owned) rather than a discoverable surface.
final class WelcomeConnectionsViewController: BaseViewController {

    override var loadsDataOnViewDidLoad: Bool { false }

    private let requests: [Connection]
    /// The store or favorite they just saved, across the top of the wash
    private let photoUrl: String?
    private let backdrop = FirstRunBackdropView()
    private var recommendations: [User] = []
    private var followedIds = Set<String>()
    private var acceptedRequestIds = Set<String>()

    /// Fired exactly once when the sheet leaves the screen, however it left
    /// (Continue, swipe-down). The first-session chain continues from it.
    var onDismiss: (() -> Void)?
    private var didFireDismiss = false

    init(requests: [Connection], photoUrl: String? = nil) {
        self.requests = requests
        self.photoUrl = photoUrl
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .formSheet
        if let sheet = sheetPresentationController {
            sheet.detents = [.large()]
            sheet.prefersGrabberVisible = true
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: - Presentation gate

    private static func seenKey(for userId: String) -> String { "welcomeConnectionsShown_\(userId)" }

    /// Another first-session step already introduced their people (the
    /// first-favorite result screen), so this sheet stays away
    static func markShown(for userId: String) {
        UserDefaults.standard.set(true, forKey: seenKey(for: userId))
    }

    /// Presents over `presenter` when the account is young (<48h) and this
    /// account hasn't seen it. Requests waiting (if any) lead the sheet.
    @discardableResult
    static func presentIfNeeded(from presenter: UIViewController, photoUrl: String? = nil, onDismiss: (() -> Void)? = nil) -> Bool {
        guard let me = AuthService.shared.currentUser,
              let created = me.createdAt,
              Date().timeIntervalSince(created) < 48 * 3600,
              !UserDefaults.standard.bool(forKey: seenKey(for: me.id)) else { return false }

        let currentUserId = AuthService.shared.getUserId()
        let incoming = NetworkManager.shared.pendingConnections.filter {
            $0.status == .pending && $0.connectedUserId == currentUserId
        }

        UserDefaults.standard.set(true, forKey: seenKey(for: me.id))
        let sheet = WelcomeConnectionsViewController(requests: incoming, photoUrl: photoUrl)
        sheet.onDismiss = onDismiss
        presenter.present(sheet, animated: true)
        return true
    }

    // MARK: - UI

    private let scrollView: UIScrollView = {
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        return scroll
    }()

    private let titleLabel: UILabel = {
        let label = UILabel()
        label.text = "Explore other people's maps 🗺️"
        label.font = .systemFont(ofSize: 26, weight: .bold)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let subtitleLabel: UILabel = {
        let label = UILabel()
        label.text = "Everyone on FavCircles has a personal map of their favorite places. Follow people and their favorites show up on yours."
        label.font = .systemFont(ofSize: 15)
        label.textColor = Constants.Colors.secondaryLabel
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let contentStack: UIStackView = {
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        return stack
    }()

    // Continue is the ONLY bottom action — accepting happens on each row
    private lazy var continueButton = UIButton.primaryButton(title: "Continue")

    private static func sectionHeader(_ text: String) -> UILabel {
        let label = UILabel()
        label.text = text.uppercased()
        label.font = .systemFont(ofSize: 12, weight: .bold)
        label.textColor = Constants.Colors.secondaryLabel
        return label
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        NextStepService.shared.recordFirstRun(.people, .shown)
        view.backgroundColor = Constants.Colors.background
        // The brand wash, with their store's photo melting into it, not a
        // flat dark page (Wes, 2026-11-12: "ugly blank boring")
        backdrop.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(backdrop)
        backdrop.showPhoto(from: photoUrl)
        scrollView.backgroundColor = .clear
        scrollView.delegate = self
        if photoUrl != nil {
            titleLabel.textColor = .white
            titleLabel.layer.shadowColor = UIColor.black.cgColor
            titleLabel.layer.shadowOpacity = 0.35
            titleLabel.layer.shadowRadius = 6
            titleLabel.layer.shadowOffset = .zero
        }

        view.addSubview(scrollView)
        scrollView.addSubview(titleLabel)
        scrollView.addSubview(subtitleLabel)
        scrollView.addSubview(contentStack)
        view.addSubview(continueButton)

        if !requests.isEmpty {
            contentStack.addArrangedSubview(Self.sectionHeader("Waiting for you"))
            for request in requests {
                contentStack.addArrangedSubview(requestRow(for: request))
            }
        }

        continueButton.addTarget(self, action: #selector(continueTapped), for: .touchUpInside)

        let guide = scrollView.contentLayoutGuide
        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: continueButton.topAnchor, constant: -8),

            titleLabel.topAnchor.constraint(equalTo: guide.topAnchor, constant: 24),
            titleLabel.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 28),
            titleLabel.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -28),
            titleLabel.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor, constant: -56),

            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 8),
            subtitleLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            subtitleLabel.trailingAnchor.constraint(equalTo: titleLabel.trailingAnchor),

            contentStack.topAnchor.constraint(equalTo: subtitleLabel.bottomAnchor, constant: 22),
            contentStack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 24),
            contentStack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -24),
            contentStack.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor, constant: -48),
            contentStack.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -16),

            continueButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
            continueButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            continueButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24)
        ])

        loadRecommendations()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if !didFireDismiss {
            didFireDismiss = true
            onDismiss?()
        }
    }

    // MARK: - Rows

    private func avatarView(for user: User?) -> UIImageView {
        let avatar = UIImageView()
        avatar.layer.cornerRadius = 22
        avatar.clipsToBounds = true
        avatar.contentMode = .scaleAspectFill
        avatar.image = UIImage(systemName: "person.crop.circle.fill")?
            .withTintColor(Constants.Colors.primary, renderingMode: .alwaysOriginal)
        avatar.translatesAutoresizingMaskIntoConstraints = false
        if let user = user, let url = user.profilePicture, !url.isEmpty {
            ImageService.shared.loadProfileImage(for: user.id, from: url) { image in
                DispatchQueue.main.async { if let image = image { avatar.image = image } }
            }
        }
        return avatar
    }

    private func personRow(user: User?, title: String, detail: String, accessory: UIView?) -> UIView {
        let container = UIView()
        container.backgroundColor = UIColor.secondarySystemGroupedBackground.withAlphaComponent(0.94)
        container.layer.cornerRadius = 14

        let avatar = avatarView(for: user)

        let name = UILabel()
        name.text = title
        name.font = .systemFont(ofSize: 16, weight: .semibold)

        let detailLabel = UILabel()
        detailLabel.text = detail
        detailLabel.font = .systemFont(ofSize: 13)
        detailLabel.textColor = Constants.Colors.secondaryLabel
        detailLabel.numberOfLines = 2

        let textStack = UIStackView(arrangedSubviews: [name, detailLabel])
        textStack.axis = .vertical
        textStack.spacing = 2
        textStack.translatesAutoresizingMaskIntoConstraints = false

        container.addSubview(avatar)
        container.addSubview(textStack)
        var constraints = [
            container.heightAnchor.constraint(greaterThanOrEqualToConstant: 66),
            avatar.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 12),
            avatar.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            avatar.widthAnchor.constraint(equalToConstant: 44),
            avatar.heightAnchor.constraint(equalToConstant: 44),
            textStack.leadingAnchor.constraint(equalTo: avatar.trailingAnchor, constant: 12),
            textStack.centerYAnchor.constraint(equalTo: container.centerYAnchor)
        ]
        if let accessory = accessory {
            accessory.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(accessory)
            constraints += [
                accessory.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -12),
                accessory.centerYAnchor.constraint(equalTo: container.centerYAnchor),
                textStack.trailingAnchor.constraint(lessThanOrEqualTo: accessory.leadingAnchor, constant: -8)
            ]
        } else {
            constraints.append(textStack.trailingAnchor.constraint(lessThanOrEqualTo: container.trailingAnchor, constant: -12))
        }
        NSLayoutConstraint.activate(constraints)
        return container
    }

    /// A sentence in the list's own card style, for the states with no rows
    private func noteRow(_ text: String) -> UIView {
        let container = UIView()
        container.backgroundColor = UIColor.secondarySystemGroupedBackground.withAlphaComponent(0.94)
        container.layer.cornerRadius = 14
        let label = UILabel()
        label.text = text
        label.font = .systemFont(ofSize: 15)
        label.textColor = Constants.Colors.secondaryLabel
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(label)
        NSLayoutConstraint.activate([
            label.topAnchor.constraint(equalTo: container.topAnchor, constant: 18),
            label.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -18),
            label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -16)
        ])
        return container
    }

    private func requestRow(for request: Connection) -> UIView {
        personRow(
            user: request.connectedUser,
            title: request.connectedUser?.displayName ?? "A FavCircles member",
            detail: "wants to connect with you",
            accessory: acceptButton(for: request)
        )
    }

    /// The Accept action lives ON the person's row — mirroring the Follow
    /// buttons below, so "who am I saying yes to" is never ambiguous
    private func acceptButton(for request: Connection) -> UIButton {
        let button = UIButton.smallActionButton(title: "Accept", style: .primary)
        button.addAction(UIAction { [weak self, weak button] _ in
            guard let self = self, let button = button else { return }
            self.accept(request: request, button: button)
        }, for: .touchUpInside)
        return button
    }

    private func followButton(for user: User) -> UIButton {
        let button = UIButton.smallActionButton(title: "Follow", style: .primary)
        button.addAction(UIAction { [weak self, weak button] _ in
            guard let self = self, let button = button else { return }
            self.follow(user: user, button: button)
        }, for: .touchUpInside)
        return button
    }

    // MARK: - Recommendations

    private func loadRecommendations() {
        APIService.shared.request(
            // Most relevant first (Wes, 2026-11-07: it showed one person):
            // people who saved a place they saved, then nearby, then the
            // biggest maps — never anyone they already follow
            endpoint: "users/contacts/discover?type=welcome&limit=20",
            method: .get
        ) { [weak self] (result: Result<DiscoveryUsersResponse, APIError>) in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard case .success(let response) = result else {
                    // Never a blank middle (Wes, 2026-11-12)
                    self.contentStack.addArrangedSubview(self.noteRow(WelcomePeopleCopy.loadFailed))
                    return
                }
                // People already in section 1 don't repeat below it — and the
                // popular endpoint includes the caller, so never suggest
                // following yourself
                let requestSenderIds = Set(self.requests.map { $0.userId })
                let myId = AuthService.shared.getUserId()
                // Already followed (Wes and Brittany are followed for you at
                // signup) don't need a Follow button
                let following = Set(AuthService.shared.currentUser?.following ?? [])
                let isFollowed = { (user: User) -> Bool in
                    user.isFollowing == true || following.contains { IDNormalizer.isSameUser($0, user.id) }
                }
                let notMe = { (user: User) -> Bool in
                    guard let me = myId else { return true }
                    return !IDNormalizer.isSameUser(me, user.id)
                }
                self.recommendations = response.users
                    .filter { !requestSenderIds.contains($0.id) }
                    .filter { !isFollowed($0) }
                    .filter(notMe)
                    .prefix(12).map { $0 }
                guard !self.recommendations.isEmpty else {
                    // Nobody new to suggest here yet: the people followed for
                    // them at signup, so the page says who's on their map
                    let followed = response.users.filter { isFollowed($0) && notMe($0) }.prefix(6)
                    if followed.isEmpty {
                        self.contentStack.addArrangedSubview(self.noteRow(WelcomePeopleCopy.nobodyYet))
                    } else {
                        self.contentStack.addArrangedSubview(Self.sectionHeader("You're already following"))
                        for user in followed {
                            let done = UIButton.smallActionButton(title: "Following ✓", style: .secondary)
                            done.isEnabled = false
                            self.contentStack.addArrangedSubview(self.personRow(
                                user: user, title: user.displayName,
                                detail: WelcomePeopleCopy.detail(reason: nil, places: user.placesCount ?? 0),
                                accessory: done))
                        }
                        self.contentStack.addArrangedSubview(self.noteRow(WelcomePeopleCopy.moreLater))
                    }
                    return
                }

                self.contentStack.addArrangedSubview(Self.sectionHeader("Maps worth exploring"))
                for user in self.recommendations {
                    let places = user.placesCount ?? 0
                    self.contentStack.addArrangedSubview(self.personRow(
                        user: user,
                        title: user.displayName,
                        detail: WelcomePeopleCopy.detail(reason: user.suggestionReason, places: places),
                        accessory: self.followButton(for: user)
                    ))
                }
            }
        }
    }

    // MARK: - Actions

    private struct FollowActionResponse: Decodable {
        let success: Bool
        let piggyBank: PiggyBankCredit?
    }

    private func follow(user: User, button: UIButton) {
        guard !followedIds.contains(user.id) else { return }
        button.isEnabled = false
        APIService.shared.request(
            endpoint: "users/\(user.id)/follow",
            method: .post
        ) { [weak self] (result: Result<FollowActionResponse, APIError>) in
            DispatchQueue.main.async {
                switch result {
                case .success(let response):
                    AuthService.shared.recordFollowChange(userId: user.id, isFollowing: true)
                    self?.followedIds.insert(user.id)
                    button.setTitle("Following ✓", for: .normal)
                    NextStepService.shared.recordFirstRun(.people, .followed)
                    PiggyBankDepositView.play(credit: response.piggyBank)
                case .failure(let error):
                    button.isEnabled = true
                    self?.showError(error.serverMessage ?? "Couldn't follow right now. Try again.")
                }
            }
        }
    }

    private func accept(request: Connection, button: UIButton) {
        guard !acceptedRequestIds.contains(request.id) else { return }
        button.isEnabled = false
        NetworkManager.shared.acceptConnectionWithCredit(request.id) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self else { return }
                switch result {
                case .success(let (_, credit)):
                    self.acceptedRequestIds.insert(request.id)
                    button.setTitle("Connected ✓", for: .normal)
                    NotificationCenter.default.post(name: .refreshCircles, object: nil)
                    PiggyBankDepositView.play(credit: credit)
                case .failure(let error):
                    button.isEnabled = true
                    self.showError((error as? APIError)?.serverMessage ?? "Couldn't connect right now. Try again.")
                }
            }
        }
    }

    @objc private func continueTapped() {
        NextStepService.shared.recordFirstRun(.people, .done)
        dismiss(animated: true)
    }
}

extension WelcomeConnectionsViewController: UIScrollViewDelegate {
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        backdrop.follow(scrollOffset: scrollView.contentOffset.y + scrollView.adjustedContentInset.top)
    }
}

/// The line under a person on the first people list. Pure.
enum WelcomePeopleCopy {
    /// The lookup failed: say so instead of an empty page (2026-11-12)
    static let loadFailed = "Couldn\u{2019}t load people right now. Find them any time on My Network."
    /// Nobody new to suggest and nobody followed yet
    static let nobodyYet = "You\u{2019}re the first map around here. Yours is the one others will explore."
    /// Under the people followed for them at signup
    static let moreLater = "As people near you build their maps, they\u{2019}ll show up on My Network."

    /// "Also loves Fresh Monkee · 45 places", "Near you · 12 places", "70 places on their map"
    static func detail(reason: String?, places: Int) -> String {
        let count = places == 1 ? "1 place" : "\(places) places"
        if let reason, reason.hasPrefix("Also loves") || reason == "Near you" {
            return places > 0 ? "\(reason) \u{00B7} \(count)" : reason
        }
        return places > 0 ? "\(count) on their map" : "Just getting started"
    }
}
