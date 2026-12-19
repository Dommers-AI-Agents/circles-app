import UIKit
import WebKit

/// A reel someone in your network shared from Instagram, TikTok or YouTube
/// (Wes, 2026-12-19: "show shared by user"). Who shared it and their note sit
/// at the top; the reel fills the rest. Instagram and YouTube play here in
/// their own players (SharedReelEmbed); TikTok shows its cover and a button
/// that opens TikTok. The player is loaded only while the reel is on screen
/// and thrown away when it leaves, so nothing plays in the background.
final class SharedReelCell: UICollectionViewCell, WKNavigationDelegate, WKUIDelegate {
    static let reuseId = "SharedReelCell"

    let rail = ReelRailView()
    private let cover = UIImageView()
    private let playerHolder = UIView()
    private var webView: WKWebView?
    private let header = UIStackView()
    private let avatar = UIImageView()
    private let sharedByLabel = UILabel()
    private let noteLabel = UILabel()
    private let sourceLabel = UILabel()
    private let titleLabel = UILabel()
    private let shade = CAGradientLayer()
    private let topShade = CAGradientLayer()
    private lazy var openButton: UIButton = {
        let button = UIButton.smallActionButton(title: "Open", style: .primary)
        button.contentEdgeInsets = UIEdgeInsets(top: 10, left: 20, bottom: 10, right: 20)
        button.addAction(UIAction { [weak self] _ in self?.onOpenOriginal?() }, for: .touchUpInside)
        return button
    }()
    private(set) var item: ReelItem?
    /// The original, in its own app (TikTok's button; "Open in…" in More)
    var onOpenOriginal: (() -> Void)?
    /// The reel's player loaded (the watch session starts counting)
    var onPlaying: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = .black

        cover.contentMode = .scaleAspectFill
        cover.clipsToBounds = true
        cover.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(cover)
        playerHolder.backgroundColor = .clear
        playerHolder.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(playerHolder)

        topShade.colors = [UIColor.black.withAlphaComponent(0.7).cgColor, UIColor.clear.cgColor]
        contentView.layer.addSublayer(topShade)
        shade.colors = [UIColor.clear.cgColor, UIColor.black.withAlphaComponent(0.65).cgColor]
        contentView.layer.addSublayer(shade)

        // Top: who shared it, and their note
        avatar.layer.cornerRadius = 14
        avatar.clipsToBounds = true
        avatar.backgroundColor = .darkGray
        avatar.contentMode = .scaleAspectFill
        sharedByLabel.font = .systemFont(ofSize: 14, weight: .semibold)
        sharedByLabel.textColor = .white
        sharedByLabel.numberOfLines = 1
        let who = UIStackView(arrangedSubviews: [avatar, sharedByLabel])
        who.spacing = 8
        who.alignment = .center
        noteLabel.font = .italicSystemFont(ofSize: 14)
        noteLabel.textColor = UIColor.white.withAlphaComponent(0.92)
        noteLabel.numberOfLines = 2
        header.addArrangedSubview(who)
        header.addArrangedSubview(noteLabel)
        header.axis = .vertical
        header.alignment = .leading
        header.spacing = 6
        header.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(header)

        // Bottom: where it's from (the platform's own player shows its own
        // caption, so this shows only while the cover does)
        sourceLabel.font = .systemFont(ofSize: 12, weight: .medium)
        sourceLabel.textColor = UIColor.white.withAlphaComponent(0.8)
        titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        titleLabel.textColor = .white
        titleLabel.numberOfLines = 3
        let text = UIStackView(arrangedSubviews: [titleLabel, sourceLabel, openButton])
        text.axis = .vertical
        text.alignment = .leading
        text.spacing = 6
        text.setCustomSpacing(12, after: sourceLabel)
        text.translatesAutoresizingMaskIntoConstraints = false
        text.tag = 7
        contentView.addSubview(text)
        contentView.addSubview(rail)
        rail.setSoundHidden(true)
        rail.setNotForMeHidden(true)
        rail.setLikeHidden(true)

        NSLayoutConstraint.activate([
            cover.topAnchor.constraint(equalTo: contentView.topAnchor),
            cover.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            cover.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            cover.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            header.topAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.topAnchor, constant: 14),
            header.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
            header.trailingAnchor.constraint(lessThanOrEqualTo: contentView.trailingAnchor, constant: -14),
            avatar.widthAnchor.constraint(equalToConstant: 28),
            avatar.heightAnchor.constraint(equalToConstant: 28),
            playerHolder.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 10),
            playerHolder.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            playerHolder.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            playerHolder.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            text.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
            text.trailingAnchor.constraint(equalTo: rail.leadingAnchor, constant: -10),
            text.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18),
            rail.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -10),
            rail.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -18)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let h = contentView.bounds.height
        let w = contentView.bounds.width
        topShade.frame = CGRect(x: 0, y: 0, width: w, height: min(160, h * 0.3))
        shade.frame = CGRect(x: 0, y: h * 0.55, width: w, height: h * 0.45)
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        stop()
        rail.onAction = nil
        onOpenOriginal = nil
        onPlaying = nil
        cover.image = nil
        avatar.image = nil
        rail.setLiked(false)
    }

    func configure(_ item: ReelItem) {
        guard let shared = item.shared else { return }
        self.item = item
        sharedByLabel.text = "Shared by \(shared.sharedByText)"
        if let note = shared.note, !note.isEmpty {
            noteLabel.text = "“\(note)”" + (shared.sharers.count > 1 ? " — \(shared.noteBy ?? "")" : "")
            noteLabel.isHidden = false
        } else {
            noteLabel.isHidden = true
        }
        titleLabel.text = shared.title
        titleLabel.isHidden = (shared.title ?? "").isEmpty
        sourceLabel.text = [shared.platformName, shared.author].compactMap { $0 }.joined(separator: " · ")
        openButton.setTitle(SharedReelEmbed.openTitle(platform: shared.platform), for: .normal)
        // Instagram and YouTube play here; their button is in More
        openButton.isHidden = shared.playsHere != false
        setInfoVisible(true)

        let key = item.key
        if let url = shared.coverUrl {
            ImageService.shared.loadImage(from: url) { [weak self] image in
                DispatchQueue.main.async { if self?.item?.key == key { self?.cover.image = image } }
            }
        }
        if let picture = shared.sharers.first?.profilePicture {
            ImageService.shared.loadImage(from: picture) { [weak self] image in
                DispatchQueue.main.async { if self?.item?.key == key { self?.avatar.image = image } }
            }
        }
        accessibilityLabel = "Reel from \(shared.platformName)\(shared.author.map { " by \($0)" } ?? ""), shared by \(shared.sharedByText). \(shared.note ?? "")"
    }

    /// The reel is the current one: load its player (Instagram, YouTube).
    func play() {
        guard webView == nil, let shared = item?.shared else { return }
        let playback = SharedReelEmbed.playback(platform: shared.platform, mediaId: shared.mediaId)
        guard playback != .opensApp else { onPlaying?(); return }

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: playerHolder.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.backgroundColor = .black
        web.scrollView.contentInsetAdjustmentBehavior = .never
        // A swipe on the reel goes to the reels (next / previous), never the page
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.navigationDelegate = self
        web.uiDelegate = self
        web.alpha = 0
        playerHolder.addSubview(web)
        webView = web
        switch playback {
        case .page(let url): web.load(URLRequest(url: url))
        case .html(let html, let baseURL): web.loadHTMLString(html, baseURL: baseURL)
        case .opensApp: break
        }
    }

    /// Left the screen: the player goes (nothing keeps playing behind it).
    func stop() {
        guard let web = webView else { return }
        web.navigationDelegate = nil
        web.uiDelegate = nil
        web.stopLoading()
        web.loadHTMLString("", baseURL: nil)
        web.removeFromSuperview()
        webView = nil
        setInfoVisible(true)
    }

    private func setInfoVisible(_ visible: Bool) {
        contentView.viewWithTag(7)?.alpha = visible ? 1 : 0
        shade.isHidden = !visible
    }

    // MARK: - Web view

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView else { return }
        UIView.animate(withDuration: 0.2) {
            webView.alpha = 1
            self.setInfoVisible(false)
        }
        onPlaying?()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let platform = item?.shared?.platform ?? ""
        let url = navigationAction.request.url
        // Subframes (YouTube's iframe) load freely; the main page stays on the embed
        if navigationAction.targetFrame?.isMainFrame == false || SharedReelEmbed.staysInside(url, platform: platform) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if navigationAction.navigationType == .linkActivated, let url { UIApplication.shared.open(url) }
    }

    /// "View on Instagram" and other new-window links open outside
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { UIApplication.shared.open(url) }
        return nil
    }
}
