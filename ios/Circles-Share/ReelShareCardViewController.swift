import UIKit

/// "Share to your Reels" (Wes, 2026-12-19: "the reel shares would go into the
/// reels section of FavCircles and would be shared with that user's network
/// and show shared by user"). Shown by the share sheet when the link is an
/// Instagram reel, a TikTok or a YouTube Short: the reel's cover, account and
/// caption, a note, who sees it (Followers unless they pick otherwise), and
/// one button. No push goes out; the network finds it in Reels and in the
/// weekly email. "Save a place from it instead" hands back to the place card.
final class ReelShareCardViewController: UIViewController, UITextViewDelegate {

    private let url: String
    private let platform: SharedReelLink.Platform
    private let sharedTitle: String?
    private let client: ShareAPIClient?
    /// Close the share sheet (done or cancelled)
    var onFinish: ((_ shared: Bool) -> Void)?
    /// They wanted the place in it, not the reel
    var onSavePlaceInstead: (() -> Void)?

    private var audience = SharedReelLink.defaultAudience
    private var isSharing = false
    /// The button now closes the sheet (shared, or signed out)
    private var buttonCloses = false
    private var didShare = false

    private let card = UIView()
    private let coverView = UIImageView()
    private let platformChip = UILabel()
    private let authorLabel = UILabel()
    private let captionLabel = UILabel()
    private let noteView = UITextView()
    private let notePlaceholder = UILabel()
    private let audienceButton = UIButton(type: .system)
    private let shareButton = UIButton(type: .system)
    private let placeInsteadButton = UIButton(type: .system)
    private let statusLabel = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let closeButton = UIButton(type: .system)
    private let titleLabel = UILabel()

    private static let brandBlue = UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.39, green: 0.70, blue: 0.93, alpha: 1.0)
            : UIColor(red: 0.20, green: 0.51, blue: 0.81, alpha: 1.0)
    }
    private static let noteLimit = 280

    init(url: String, platform: SharedReelLink.Platform, sharedTitle: String?, client: ShareAPIClient?) {
        self.url = url
        self.platform = platform
        self.sharedTitle = sharedTitle
        self.client = client
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var platformName: String {
        switch platform {
        case .instagram: return "Instagram"
        case .tiktok: return "TikTok"
        case .youtube: return "YouTube"
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        buildCard()
        guard let client else {
            showSignedOut()
            return
        }
        spinner.startAnimating()
        client.previewReel(url: url) { [weak self] preview in
            guard let self else { return }
            self.spinner.stopAnimating()
            guard let preview else {
                // The platform's page couldn't be read: still shareable, with what the share sheet knew
                self.captionLabel.text = self.sharedTitle
                self.shareButton.isEnabled = true
                return
            }
            self.authorLabel.text = preview.author ?? self.platformName
            self.captionLabel.text = preview.title ?? self.sharedTitle
            if let visibility = preview.yourVisibility {
                self.audience = visibility
                self.noteView.text = preview.yourNote ?? ""
                self.textViewDidChange(self.noteView)
                self.shareButton.setTitle("Update your share", for: .normal)
            }
            self.refreshAudienceButton()
            self.shareButton.isEnabled = true
            if let cover = preview.coverUrl, let coverURL = URL(string: cover) { self.loadCover(coverURL) }
            if !preview.playsHere {
                self.statusLabel.text = "Your network watches it in \(self.platformName)."
            }
        }
    }

    // MARK: - Layout

    private func buildCard() {
        card.backgroundColor = .systemBackground
        card.layer.cornerRadius = 22
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        titleLabel.text = "Share to your Reels"
        titleLabel.font = .systemFont(ofSize: 20, weight: .bold)
        closeButton.setImage(UIImage(systemName: "xmark.circle.fill"), for: .normal)
        closeButton.tintColor = .tertiaryLabel
        closeButton.accessibilityLabel = "Cancel"
        closeButton.addAction(UIAction { [weak self] _ in self?.onFinish?(false) }, for: .touchUpInside)
        let top = UIStackView(arrangedSubviews: [titleLabel, UIView(), closeButton])
        top.alignment = .center

        coverView.contentMode = .scaleAspectFill
        coverView.clipsToBounds = true
        coverView.layer.cornerRadius = 12
        coverView.backgroundColor = .secondarySystemBackground
        coverView.image = UIImage(systemName: "play.rectangle.fill")
        coverView.tintColor = .tertiaryLabel
        coverView.translatesAutoresizingMaskIntoConstraints = false

        platformChip.text = " \(platformName) "
        platformChip.font = .systemFont(ofSize: 12, weight: .bold)
        platformChip.textColor = .white
        platformChip.backgroundColor = Self.brandBlue
        platformChip.layer.cornerRadius = 6
        platformChip.clipsToBounds = true
        authorLabel.text = platformName
        authorLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        authorLabel.numberOfLines = 1
        captionLabel.font = .systemFont(ofSize: 14)
        captionLabel.textColor = .secondaryLabel
        captionLabel.numberOfLines = 4
        let info = UIStackView(arrangedSubviews: [platformChip, authorLabel, captionLabel, spinner])
        info.axis = .vertical
        info.alignment = .leading
        info.spacing = 5
        let reelRow = UIStackView(arrangedSubviews: [coverView, info])
        reelRow.spacing = 12
        reelRow.alignment = .top

        noteView.font = .systemFont(ofSize: 15)
        noteView.backgroundColor = .secondarySystemBackground
        noteView.layer.cornerRadius = 10
        noteView.textContainerInset = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
        noteView.delegate = self
        noteView.isScrollEnabled = false
        noteView.returnKeyType = .done
        noteView.accessibilityLabel = "Add a note"
        noteView.translatesAutoresizingMaskIntoConstraints = false
        notePlaceholder.text = "Add a note (optional): why it's worth a watch"
        notePlaceholder.font = .systemFont(ofSize: 15)
        notePlaceholder.textColor = .placeholderText
        notePlaceholder.translatesAutoresizingMaskIntoConstraints = false
        noteView.addSubview(notePlaceholder)

        audienceButton.contentHorizontalAlignment = .leading
        audienceButton.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
        audienceButton.showsMenuAsPrimaryAction = true
        refreshAudienceButton()

        shareButton.setTitle("Share to your Reels", for: .normal)
        shareButton.titleLabel?.font = .systemFont(ofSize: 17, weight: .semibold)
        shareButton.setTitleColor(.white, for: .normal)
        shareButton.setTitleColor(UIColor.white.withAlphaComponent(0.6), for: .disabled)
        shareButton.backgroundColor = Self.brandBlue
        shareButton.layer.cornerRadius = 12
        shareButton.isEnabled = false
        shareButton.addAction(UIAction { [weak self] _ in self?.primaryTapped() }, for: .touchUpInside)
        shareButton.translatesAutoresizingMaskIntoConstraints = false

        placeInsteadButton.setTitle("Save a place from it instead", for: .normal)
        placeInsteadButton.titleLabel?.font = .systemFont(ofSize: 14, weight: .medium)
        placeInsteadButton.addAction(UIAction { [weak self] _ in self?.onSavePlaceInstead?() }, for: .touchUpInside)

        statusLabel.font = .systemFont(ofSize: 13)
        statusLabel.textColor = .secondaryLabel
        statusLabel.textAlignment = .center
        statusLabel.numberOfLines = 0
        statusLabel.text = "No notification is sent. Your network finds it in Reels."

        let stack = UIStackView(arrangedSubviews: [top, reelRow, noteView, audienceButton, shareButton, statusLabel, placeInsteadButton])
        stack.axis = .vertical
        stack.spacing = 14
        stack.setCustomSpacing(6, after: shareButton)
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let bottom = card.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor, constant: -12)
        NSLayoutConstraint.activate([
            card.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            card.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            bottom,
            card.topAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 18),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -18),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14),
            coverView.widthAnchor.constraint(equalToConstant: 84),
            coverView.heightAnchor.constraint(equalToConstant: 120),
            noteView.heightAnchor.constraint(greaterThanOrEqualToConstant: 64),
            notePlaceholder.topAnchor.constraint(equalTo: noteView.topAnchor, constant: 10),
            notePlaceholder.leadingAnchor.constraint(equalTo: noteView.leadingAnchor, constant: 13),
            notePlaceholder.trailingAnchor.constraint(lessThanOrEqualTo: noteView.trailingAnchor, constant: -8),
            shareButton.heightAnchor.constraint(equalToConstant: 50)
        ])
    }

    private func refreshAudienceButton() {
        let title = SharedReelLink.audienceTitle(audience)
        audienceButton.setTitle("Who sees it: \(title)  ⌄", for: .normal)
        audienceButton.accessibilityLabel = "Who sees it: \(title)"
        audienceButton.menu = UIMenu(title: "Who sees it", children: SharedReelLink.audiences.map { option in
            UIAction(title: option.title, subtitle: option.detail, state: option.value == audience ? .on : .off) { [weak self] _ in
                self?.audience = option.value
                self?.refreshAudienceButton()
            }
        })
    }

    private func loadCover(_ url: URL) {
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data, let image = UIImage(data: data) else { return }
            DispatchQueue.main.async {
                self?.coverView.image = image
                self?.coverView.contentMode = .scaleAspectFill
            }
        }.resume()
    }

    // MARK: - Note

    func textViewDidChange(_ textView: UITextView) {
        if textView.text.count > Self.noteLimit { textView.text = String(textView.text.prefix(Self.noteLimit)) }
        notePlaceholder.isHidden = !textView.text.isEmpty
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        if text == "\n" { textView.resignFirstResponder(); return false }
        return true
    }

    // MARK: - Share

    private func primaryTapped() {
        if buttonCloses { onFinish?(didShare); return }
        shareTapped()
    }

    private func shareTapped() {
        guard let client, !isSharing else { return }
        isSharing = true
        noteView.resignFirstResponder()
        shareButton.isEnabled = false
        spinner.startAnimating()
        let note = noteView.text.trimmingCharacters(in: .whitespacesAndNewlines)
        client.shareReel(url: url, note: note, visibility: audience, title: sharedTitle) { [weak self] result in
            guard let self else { return }
            self.isSharing = false
            self.spinner.stopAnimating()
            switch result {
            case .success:
                self.showShared()
            case .failure(let error):
                self.shareButton.isEnabled = true
                self.statusLabel.textColor = .systemRed
                self.statusLabel.text = error.localizedDescription
            }
        }
    }

    private func showShared() {
        let who = SharedReelLink.audienceTitle(audience)
        titleLabel.text = "Shared ✓"
        statusLabel.textColor = .secondaryLabel
        statusLabel.text = audience == "private"
            ? "Only you see it, in Reels → Shared by your network."
            : "Your \(who.lowercased()) see it in Reels, shared by you."
        noteView.isHidden = true
        audienceButton.isHidden = true
        placeInsteadButton.isHidden = true
        shareButton.setTitle("Done", for: .normal)
        shareButton.isEnabled = true
        buttonCloses = true
        didShare = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    private func showSignedOut() {
        captionLabel.text = "Open FavCircles and sign in, then share the reel again."
        shareButton.setTitle("Close", for: .normal)
        shareButton.isEnabled = true
        buttonCloses = true
        audienceButton.isHidden = true
        noteView.isHidden = true
        placeInsteadButton.isHidden = true
    }
}
