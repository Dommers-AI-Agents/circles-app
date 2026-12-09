import UIKit

protocol CreateSuggestionViewControllerDelegate: AnyObject {
    func didCreateSuggestion(_ suggestion: Suggestion)
}

/// Suggest a place (Wes, 2026-12-09: "the share a suggestion page is also
/// kind of weak … we want to lead users to do things"). Three steps, top to
/// bottom: pick a place (your best-rated places are right there), say why
/// (one tap on a starter line writes it), and who gets it (everyone, or one
/// friend). The button at the bottom says exactly who it goes to.
class CreateSuggestionViewController: BaseViewController {

    weak var delegate: CreateSuggestionViewControllerDelegate?
    private var selectedPlace: Place?
    /// When set, the suggestion is sent directly to this person instead of
    /// being broadcast to the whole network (set from the long-press menu).
    var recipientUser: User?
    /// Opens with this place already picked (a "Suggest" tap on one of your places)
    var initialPlace: Place?

    private var myPlaces: [Place] = []
    private var friends: [User] = []
    /// The friend picked here, not the one the screen was opened for
    private var canChooseAudience = true

    // MARK: - UI

    private let backdrop = FirstRunBackdropView()
    private let scrollView = UIScrollView()
    private let stack = UIStackView()

    private let placeHeader = CreateSuggestionViewController.stepHeader(number: 1, title: "Pick a place")
    private let quickPicksScroll = UIScrollView()
    private let quickPicksRow = UIStackView()
    private let quickPicksLoading = UIActivityIndicatorView(style: .medium)
    private lazy var searchPlacesButton: UIButton = {
        let button = UIButton.capsuleButton(title: "Search all my places", systemName: "magnifyingglass", filled: false)
        button.addTarget(self, action: #selector(searchPlacesTapped), for: .touchUpInside)
        return button
    }()
    private let selectedPlaceCard = SuggestPlaceCard()

    private let whyHeader = CreateSuggestionViewController.stepHeader(number: 2, title: "Say why")
    private let messageTextView = UITextView()
    private let placeholderLabel = UILabel()
    private let characterCountLabel = UILabel()
    private let startersScroll = UIScrollView()
    private let startersRow = UIStackView()

    private let whoHeader = CreateSuggestionViewController.stepHeader(number: 3, title: "Who gets it")
    private let audienceScroll = UIScrollView()
    private let audienceRow = UIStackView()

    private lazy var sendButton: UIButton = {
        let button = UIButton.primaryButton(title: SuggestionGuide.sendTitle(recipientName: nil))
        button.addTarget(self, action: #selector(shareTapped), for: .touchUpInside)
        return button
    }()

    // MARK: - Lifecycle

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    override func viewDidLoad() {
        super.viewDidLoad()
        canChooseAudience = (recipientUser == nil)
        setupView()
        setupNavigationBar()
        setupKeyboardHandling(scrollView: scrollView, dismissOnTap: true)
        if let initialPlace { choose(initialPlace) } else { showPlaceChoice() }
        refreshCopy()
        loadMyPlaces()
        if canChooseAudience { loadFriends() } else { buildAudience() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // The keyboard waits until there's a place: it would cover step 1
        if selectedPlace != nil, messageTextView.text.isEmpty { messageTextView.becomeFirstResponder() }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        removeKeyboardHandling()
    }

    // MARK: - Setup

    private func setupView() {
        view.backgroundColor = Constants.Colors.background
        for v in [backdrop, scrollView, sendButton] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
        }
        scrollView.keyboardDismissMode = .interactive
        scrollView.alwaysBounceVertical = true

        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(stack)

        // Step 1
        quickPicksRow.axis = .horizontal
        quickPicksRow.spacing = 10
        Self.embedHorizontal(quickPicksRow, in: quickPicksScroll, height: 132)
        quickPicksLoading.startAnimating()
        quickPicksRow.addArrangedSubview(quickPicksLoading)
        selectedPlaceCard.onChange = { [weak self] in self?.showPlaceChoice(focusSearch: false) }

        // Step 2
        messageTextView.font = .systemFont(ofSize: 16)
        messageTextView.textColor = Constants.Colors.label
        messageTextView.backgroundColor = Constants.Colors.secondaryBackground
        messageTextView.layer.cornerRadius = 14
        messageTextView.textContainerInset = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
        messageTextView.delegate = self
        messageTextView.heightAnchor.constraint(greaterThanOrEqualToConstant: 110).isActive = true
        placeholderLabel.font = .systemFont(ofSize: 16)
        placeholderLabel.textColor = .placeholderText
        placeholderLabel.numberOfLines = 0
        placeholderLabel.translatesAutoresizingMaskIntoConstraints = false
        messageTextView.addSubview(placeholderLabel)
        NSLayoutConstraint.activate([
            placeholderLabel.topAnchor.constraint(equalTo: messageTextView.topAnchor, constant: 12),
            placeholderLabel.leadingAnchor.constraint(equalTo: messageTextView.leadingAnchor, constant: 15),
            placeholderLabel.widthAnchor.constraint(equalTo: messageTextView.widthAnchor, constant: -30)
        ])
        characterCountLabel.text = "0/500"
        characterCountLabel.font = .systemFont(ofSize: 12)
        characterCountLabel.textColor = Constants.Colors.secondaryLabel
        characterCountLabel.textAlignment = .right
        startersRow.axis = .horizontal
        startersRow.spacing = 8
        Self.embedHorizontal(startersRow, in: startersScroll, height: 36)

        // Step 3
        audienceRow.axis = .horizontal
        audienceRow.spacing = 10
        audienceRow.alignment = .top
        Self.embedHorizontal(audienceRow, in: audienceScroll, height: 78)

        let hint = UILabel()
        hint.text = "Starters: tap one, then make it yours"
        hint.font = .systemFont(ofSize: 12, weight: .medium)
        hint.textColor = Constants.Colors.secondaryLabel

        for v in [placeHeader, quickPicksScroll, searchPlacesButton, selectedPlaceCard,
                  whyHeader, messageTextView, hint, startersScroll, characterCountLabel,
                  whoHeader, audienceScroll] as [UIView] {
            stack.addArrangedSubview(v)
        }
        stack.setCustomSpacing(22, after: searchPlacesButton)
        stack.setCustomSpacing(22, after: selectedPlaceCard)
        stack.setCustomSpacing(6, after: messageTextView)
        stack.setCustomSpacing(6, after: hint)
        stack.setCustomSpacing(18, after: characterCountLabel)

        NSLayoutConstraint.activate([
            backdrop.topAnchor.constraint(equalTo: view.topAnchor),
            backdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            backdrop.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: sendButton.topAnchor, constant: -8),

            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -16),

            sendButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            sendButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            sendButton.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor, constant: -10),
            sendButton.heightAnchor.constraint(equalToConstant: 52)
        ])
        // The scrolling rows draw past the side margins, so they read as
        // rows that run off the screen and invite a swipe
        for row in [quickPicksScroll, startersScroll, audienceScroll] {
            row.clipsToBounds = false
        }
    }

    private func setupNavigationBar() {
        if let name = recipientUser?.displayName, !name.isEmpty {
            title = "Suggest to \(SuggestionGuide.firstName(name))"
        } else {
            title = "Suggest a Place"
        }
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .close, target: self, action: #selector(cancelTapped))
    }

    // MARK: - Step 1: the place

    private func loadMyPlaces() {
        PlaceService.shared.getMyPlacesForCheckIn { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                if case .success(let places) = result { self.myPlaces = places }
                self.buildQuickPicks()
            }
        }
    }

    private func buildQuickPicks() {
        quickPicksRow.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let byId = Dictionary(myPlaces.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let picks = SuggestionGuide.quickPicks(myPlaces.map {
            SuggestionGuide.Candidate(id: $0.id, name: $0.name, userRating: $0.userRating,
                                      hasPhoto: !($0.photos ?? []).isEmpty, savedAt: $0.createdAt)
        }).compactMap { byId[$0.id] }

        if picks.isEmpty {
            // Nothing saved yet: say how to get a place in, not a blank row
            let empty = UIButton.cardButton(title: "Find a place to suggest",
                                            subtitle: "Search any place, then say why you love it",
                                            systemName: "magnifyingglass")
            empty.addTarget(self, action: #selector(searchPlacesTapped), for: .touchUpInside)
            empty.widthAnchor.constraint(equalTo: view.widthAnchor, constant: -32).isActive = true
            quickPicksRow.addArrangedSubview(empty)
            searchPlacesButton.isHidden = true
            return
        }
        searchPlacesButton.isHidden = (selectedPlace != nil)
        for place in picks {
            let tile = SuggestPlaceTile(place: place)
            tile.addAction(UIAction { [weak self] _ in self?.choose(place) }, for: .touchUpInside)
            quickPicksRow.addArrangedSubview(tile)
        }
    }

    private func showPlaceChoice(focusSearch: Bool = false) {
        selectedPlace = nil
        selectedPlaceCard.isHidden = true
        quickPicksScroll.isHidden = false
        searchPlacesButton.isHidden = myPlaces.isEmpty && quickPicksRow.arrangedSubviews.first is UIButton
        placeHeader.isHidden = false
        refreshCopy()
    }

    private func choose(_ place: Place) {
        selectedPlace = place
        selectedPlaceCard.configure(place)
        selectedPlaceCard.isHidden = false
        quickPicksScroll.isHidden = true
        searchPlacesButton.isHidden = true
        refreshCopy()
        if messageTextView.text.isEmpty, view.window != nil { messageTextView.becomeFirstResponder() }
    }

    @objc private func searchPlacesTapped() {
        let picker = PlacePickerViewController()
        picker.delegate = self
        present(UINavigationController(rootViewController: picker), animated: true)
    }

    // MARK: - Step 2: why

    private func buildStarters() {
        startersRow.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let lines = SuggestionGuide.starters(placeName: selectedPlace?.name,
                                             recipientName: recipientUser?.displayName)
        for line in lines {
            let chip = UIButton.capsuleButton(title: line, systemName: "text.bubble", filled: false)
            chip.configuration?.contentInsets = NSDirectionalEdgeInsets(top: 7, leading: 12, bottom: 7, trailing: 12)
            chip.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
                var outgoing = incoming
                outgoing.font = UIFont.systemFont(ofSize: 14, weight: .medium)
                return outgoing
            }
            chip.addAction(UIAction { [weak self] _ in self?.useStarter(line) }, for: .touchUpInside)
            startersRow.addArrangedSubview(chip)
        }
    }

    private func useStarter(_ line: String) {
        let current = messageTextView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = current.isEmpty ? line : current + " " + line
        messageTextView.text = String(text.prefix(500))
        textViewDidChange(messageTextView)
        messageTextView.becomeFirstResponder()
    }

    // MARK: - Step 3: who

    private func loadFriends() {
        NetworkManager.shared.getConnections { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                if case .success(let users) = result { self.friends = users }
                self.buildAudience()
            }
        }
    }

    private func buildAudience() {
        audienceRow.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if !canChooseAudience, let recipientUser {
            audienceRow.addArrangedSubview(SuggestAudienceChip(user: recipientUser, selected: true))
            return
        }
        let everyone = SuggestAudienceChip(everyoneSelected: recipientUser == nil)
        everyone.addAction(UIAction { [weak self] _ in self?.pickAudience(nil) }, for: .touchUpInside)
        audienceRow.addArrangedSubview(everyone)
        for friend in friends.prefix(20) {
            let chip = SuggestAudienceChip(user: friend, selected: recipientUser?.id == friend.id)
            chip.addAction(UIAction { [weak self] _ in self?.pickAudience(friend) }, for: .touchUpInside)
            audienceRow.addArrangedSubview(chip)
        }
        if friends.isEmpty {
            let note = UILabel()
            note.text = "Connect with friends to send a place\nto just one of them."
            note.numberOfLines = 2
            note.font = .systemFont(ofSize: 13)
            note.textColor = Constants.Colors.secondaryLabel
            audienceRow.addArrangedSubview(note)
        }
    }

    private func pickAudience(_ user: User?) {
        recipientUser = (user?.id == recipientUser?.id) ? nil : user
        buildAudience()
        refreshCopy()
    }

    // MARK: - Copy and state

    private func refreshCopy() {
        placeholderLabel.text = SuggestionGuide.placeholder(placeName: selectedPlace?.name,
                                                            recipientName: recipientUser?.displayName)
        sendButton.setTitle(SuggestionGuide.sendTitle(recipientName: recipientUser?.displayName), for: .normal)
        buildStarters()
        updateShareButtonState()
    }

    private func updateShareButtonState() {
        let hasText = !messageTextView.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        sendButton.isEnabled = hasText
        sendButton.alpha = hasText ? 1 : 0.5
    }

    private func updateCharacterCount() {
        let count = messageTextView.text.count
        characterCountLabel.text = "\(count)/500"
        characterCountLabel.textColor = count > 500 ? .systemRed : Constants.Colors.secondaryLabel
    }

    // MARK: - Actions

    @objc private func cancelTapped() {
        dismiss(animated: true)
    }

    @objc private func shareTapped() {
        let message = messageTextView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty else { return }
        sendButton.isEnabled = false

        SuggestionService.shared.createSuggestion(
            message: message,
            placeId: selectedPlace?.id,
            recipientId: recipientUser?.id
        ) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .success(let suggestion):
                    self.delegate?.didCreateSuggestion(suggestion)
                    // Dismiss FIRST, confirm from the screen underneath.
                    // Showing the confirmation on this composer and then
                    // dismissing swallowed it, leaving the composer stuck.
                    let recipient = self.recipientUser
                    let delegate = self.delegate
                    guard let presenter = self.presentingViewController else {
                        self.dismiss(animated: true)
                        return
                    }
                    self.dismiss(animated: true) {
                        var steps: [(step: NextStep, handler: () -> Void)] = []
                        let title: String
                        if let recipient {
                            title = "Sent to \(SuggestionGuide.firstName(recipient.displayName))"
                            steps.append((.seeTheirMap, { NextStepNavigator.profile(recipient) }))
                        } else {
                            title = "Shared with your network"
                        }
                        // Keep going while it's fresh: another place
                        steps.append((.suggestAnother, { [weak presenter] in
                            guard let presenter else { return }
                            let next = CreateSuggestionViewController()
                            next.delegate = delegate
                            presenter.present(UINavigationController(rootViewController: next), animated: true)
                        }))
                        AlertPresenter.showDone(title: title, message: nil, steps: steps,
                                                surface: "suggestion_sent", from: presenter)
                    }
                case .failure(let error):
                    self.updateShareButtonState()
                    self.showError(FriendlyError.message(for: error))
                }
            }
        }
    }

    // MARK: - Pieces

    private static func stepHeader(number: Int, title: String) -> UILabel {
        let label = UILabel()
        let text = NSMutableAttributedString(string: "\(number)  ", attributes: [
            .font: RichStyle.roundedFont(size: 15, weight: .heavy),
            .foregroundColor: Constants.Colors.primary
        ])
        text.append(NSAttributedString(string: title, attributes: [
            .font: RichStyle.roundedFont(size: 19, weight: .bold),
            .foregroundColor: Constants.Colors.label
        ]))
        label.attributedText = text
        return label
    }

    private static func embedHorizontal(_ row: UIStackView, in scroll: UIScrollView, height: CGFloat) {
        scroll.showsHorizontalScrollIndicator = false
        scroll.alwaysBounceHorizontal = true
        row.alignment = row.alignment == .fill ? .center : row.alignment
        row.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(row)
        NSLayoutConstraint.activate([
            scroll.heightAnchor.constraint(equalToConstant: height),
            row.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            row.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            row.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            row.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor)
        ])
    }
}

// MARK: - UITextViewDelegate
extension CreateSuggestionViewController: UITextViewDelegate {
    func textViewDidChange(_ textView: UITextView) {
        placeholderLabel.isHidden = !textView.text.isEmpty
        updateCharacterCount()
        updateShareButtonState()
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        let currentText = textView.text ?? ""
        let updatedText = (currentText as NSString).replacingCharacters(in: range, with: text)
        return updatedText.count <= 500
    }
}

// MARK: - PlacePickerViewControllerDelegate
extension CreateSuggestionViewController: PlacePickerViewControllerDelegate {
    func placePickerViewController(_ controller: PlacePickerViewController, didSelectPlace place: Place) {
        choose(place)
        controller.dismissSheet()
    }
}

// MARK: - Place tile (step 1)

/// One of your places in the quick-pick row: its photo, name and your score
private final class SuggestPlaceTile: UIControl {
    private let photo = UIImageView()
    private var photoURL: String?

    init(place: Place) {
        super.init(frame: .zero)
        RichStyle.styleCard(self, cornerRadius: 16)
        clipsToBounds = true
        translatesAutoresizingMaskIntoConstraints = false
        widthAnchor.constraint(equalToConstant: 128).isActive = true
        heightAnchor.constraint(equalToConstant: 128).isActive = true

        photo.contentMode = .scaleAspectFill
        photo.clipsToBounds = true
        photo.backgroundColor = RichStyle.Tint.forKey(place.id).withAlphaComponent(0.25)
        photo.image = UIImage(systemName: place.category.symbolName)
        photo.tintColor = RichStyle.Tint.forKey(place.id)
        photo.contentMode = .center
        photo.isUserInteractionEnabled = false

        let name = UILabel()
        name.text = place.name
        name.font = .systemFont(ofSize: 13, weight: .semibold)
        name.textColor = Constants.Colors.label
        name.numberOfLines = 2
        let meta = UILabel()
        meta.text = place.userRating.map { "★ \($0)/10" } ?? place.category.displayName
        meta.font = .systemFont(ofSize: 11, weight: .bold)
        meta.textColor = place.userRating == nil ? Constants.Colors.secondaryLabel : Constants.Colors.primary

        let text = UIStackView(arrangedSubviews: [name, meta])
        text.axis = .vertical
        text.spacing = 1
        text.isUserInteractionEnabled = false
        for v in [photo, text] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            addSubview(v)
        }
        NSLayoutConstraint.activate([
            photo.topAnchor.constraint(equalTo: topAnchor),
            photo.leadingAnchor.constraint(equalTo: leadingAnchor),
            photo.trailingAnchor.constraint(equalTo: trailingAnchor),
            photo.heightAnchor.constraint(equalToConstant: 66),
            text.topAnchor.constraint(equalTo: photo.bottomAnchor, constant: 6),
            text.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 9),
            text.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -9)
        ])
        accessibilityLabel = "Suggest \(place.name)"
        accessibilityTraits = .button

        let url = place.photos?.first
        photoURL = url
        if let url, !url.isEmpty {
            ImageService.shared.loadImage(from: url) { [weak self] image in
                DispatchQueue.main.async {
                    guard let self, let image, self.photoURL == url else { return }
                    self.photo.contentMode = .scaleAspectFill
                    self.photo.image = image
                }
            }
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.7 : 1 }
    }
}

// MARK: - Chosen place card

/// The place you picked, big: photo, name, where, and Change
private final class SuggestPlaceCard: UIView {
    var onChange: (() -> Void)?
    private let photo = UIImageView()
    private let name = UILabel()
    private let meta = UILabel()
    private var photoURL: String?

    override init(frame: CGRect) {
        super.init(frame: frame)
        RichStyle.styleCard(self, cornerRadius: 18)
        photo.contentMode = .scaleAspectFill
        photo.clipsToBounds = true
        photo.layer.cornerRadius = 12
        photo.backgroundColor = Constants.Colors.tertiaryBackground
        name.font = RichStyle.roundedFont(size: 18, weight: .bold)
        name.textColor = Constants.Colors.label
        name.numberOfLines = 2
        meta.font = .systemFont(ofSize: 13)
        meta.textColor = Constants.Colors.secondaryLabel
        meta.numberOfLines = 2

        let change = UIButton.capsuleButton(title: "Change", systemName: "arrow.triangle.2.circlepath", filled: false)
        change.configuration?.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 10, bottom: 6, trailing: 10)
        change.addAction(UIAction { [weak self] _ in self?.onChange?() }, for: .touchUpInside)

        let text = UIStackView(arrangedSubviews: [name, meta])
        text.axis = .vertical
        text.spacing = 2
        let row = UIStackView(arrangedSubviews: [photo, text, change])
        row.axis = .horizontal
        row.spacing = 12
        row.alignment = .center
        row.translatesAutoresizingMaskIntoConstraints = false
        change.setContentHuggingPriority(.required, for: .horizontal)
        change.setContentCompressionResistancePriority(.required, for: .horizontal)
        addSubview(row)
        NSLayoutConstraint.activate([
            photo.widthAnchor.constraint(equalToConstant: 64),
            photo.heightAnchor.constraint(equalToConstant: 64),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(_ place: Place) {
        name.text = place.name
        var parts: [String] = []
        if let score = place.userRating { parts.append("Your ★ \(score)/10") }
        parts.append(place.category.displayName)
        let address = place.address.trimmingCharacters(in: .whitespacesAndNewlines)
        if !address.isEmpty { parts.append(address) }
        meta.text = parts.joined(separator: " · ")
        photo.image = UIImage(systemName: place.category.symbolName)
        photo.tintColor = Constants.Colors.primary
        photo.contentMode = .center
        let url = place.photos?.first
        photoURL = url
        if let url, !url.isEmpty {
            ImageService.shared.loadImage(from: url) { [weak self] image in
                DispatchQueue.main.async {
                    guard let self, let image, self.photoURL == url else { return }
                    self.photo.contentMode = .scaleAspectFill
                    self.photo.image = image
                }
            }
        }
    }
}

// MARK: - Audience chip (step 3)

/// "Everyone" or one friend's face, ringed in blue when chosen
private final class SuggestAudienceChip: UIControl {
    private let face = UIImageView()
    private let label = UILabel()
    private var photoURL: String?

    convenience init(everyoneSelected: Bool) {
        self.init(frame: .zero)
        face.image = UIImage(systemName: "person.3.fill",
                             withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold))
        face.contentMode = .center
        face.tintColor = .white
        face.backgroundColor = Constants.Colors.primary
        label.text = "Everyone"
        mark(everyoneSelected)
        accessibilityLabel = "Share with everyone in your network"
    }

    convenience init(user: User, selected: Bool) {
        self.init(frame: .zero)
        face.image = AvatarPlaceholder.image(name: user.displayName, seed: user.id, diameter: 52)
        label.text = SuggestionGuide.firstName(user.displayName)
        mark(selected)
        accessibilityLabel = "Send to \(user.displayName) only"
        if let url = user.profilePicture, !url.isEmpty {
            photoURL = url
            ImageService.shared.loadImage(from: url) { [weak self] image in
                DispatchQueue.main.async {
                    guard let self, let image, self.photoURL == url else { return }
                    self.face.image = image
                }
            }
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        face.contentMode = .scaleAspectFill
        face.clipsToBounds = true
        face.layer.cornerRadius = 26
        face.isUserInteractionEnabled = false
        label.font = .systemFont(ofSize: 12, weight: .semibold)
        label.textColor = Constants.Colors.label
        label.textAlignment = .center
        label.lineBreakMode = .byTruncatingTail
        for v in [face, label] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            addSubview(v)
        }
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 64),
            face.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            face.centerXAnchor.constraint(equalTo: centerXAnchor),
            face.widthAnchor.constraint(equalToConstant: 52),
            face.heightAnchor.constraint(equalToConstant: 52),
            label.topAnchor.constraint(equalTo: face.bottomAnchor, constant: 5),
            label.leadingAnchor.constraint(equalTo: leadingAnchor),
            label.trailingAnchor.constraint(equalTo: trailingAnchor),
            label.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])
        accessibilityTraits = .button
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private func mark(_ selected: Bool) {
        face.layer.borderWidth = selected ? 3 : 0
        face.layer.borderColor = Constants.Colors.primary.cgColor
        label.textColor = selected ? Constants.Colors.primary : Constants.Colors.label
        if selected { accessibilityTraits.insert(.selected) }
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.6 : 1 }
    }
}
