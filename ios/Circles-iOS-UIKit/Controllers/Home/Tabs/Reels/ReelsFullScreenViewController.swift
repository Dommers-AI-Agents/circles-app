import UIKit

/// Reels for You, full screen (Wes, 2026-12-15: "an expand to full screen
/// button so someone that wants to scroll for a while can use the full screen
/// and x out when ready"). It borrows the SAME ReelsForYouViewController the
/// Activity tab shows (same clip, same spot, same watch history) and hands it
/// back on X. Presented inside a navigation controller so a reel's place chip
/// pushes the place page here and Back returns to the reels.
final class ReelsFullScreenViewController: BaseViewController {

    private let reels: ReelsForYouViewController
    /// X tapped: give the reels back to Activity
    var onClose: (() -> Void)?

    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    private lazy var closeButton: UIButton = {
        let button = UIButton.glassCircleButton(systemName: "xmark", accessibilityLabel: "Close full screen")
        button.addAction(UIAction { [weak self] _ in self?.close() }, for: .touchUpInside)
        return button
    }()
    private lazy var modifyButton: UIButton = {
        let button = UIButton.glassCircleButton(systemName: "slider.horizontal.3", accessibilityLabel: "Modify your reel interests")
        button.addAction(UIAction { [weak self] _ in self?.reels.presentInterestsSheet() }, for: .touchUpInside)
        return button
    }()

    private lazy var likedButton: UIButton = {
        let button = UIButton.glassCircleButton(systemName: "heart", accessibilityLabel: "Liked reels")
        button.addAction(UIAction { [weak self] _ in self?.reels.presentLikedReels() }, for: .touchUpInside)
        return button
    }()

    /// Shared by your network (2026-12-19), when the server has it on
    private lazy var networkButton: UIButton = {
        let button = UIButton.glassCircleButton(systemName: "person.2", accessibilityLabel: "Reels shared by your network")
        button.addAction(UIAction { [weak self] _ in self?.reels.presentNetworkShared() }, for: .touchUpInside)
        button.isHidden = !ReelsForYouPreference.sharedOnServer
        return button
    }()

    init(reels: ReelsForYouViewController) {
        self.reels = reels
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        addChild(reels)
        reels.view.translatesAutoresizingMaskIntoConstraints = false
        reels.view.isHidden = false
        reels.setFullScreen(true)
        view.addSubview(reels.view)
        view.addSubview(closeButton)
        view.addSubview(modifyButton)
        view.addSubview(likedButton)
        view.addSubview(networkButton)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            // Between the status bar and the home indicator: the captions and
            // buttons stay clear of both
            reels.view.topAnchor.constraint(equalTo: safe.topAnchor),
            reels.view.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            reels.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            reels.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            closeButton.topAnchor.constraint(equalTo: safe.topAnchor, constant: 10),
            closeButton.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 14),
            modifyButton.topAnchor.constraint(equalTo: safe.topAnchor, constant: 10),
            modifyButton.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -14),
            likedButton.topAnchor.constraint(equalTo: safe.topAnchor, constant: 10),
            likedButton.trailingAnchor.constraint(equalTo: modifyButton.leadingAnchor, constant: -10),
            networkButton.topAnchor.constraint(equalTo: safe.topAnchor, constant: 10),
            networkButton.trailingAnchor.constraint(equalTo: likedButton.leadingAnchor, constant: -10)
        ])
        reels.didMove(toParent: self)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // The player views changed windows: start the current clip again
        reels.setActive(false)
        reels.setActive(true)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        // A place page pushed from a reel shows its own bar
        navigationController?.setNavigationBarHidden(false, animated: animated)
        reels.setActive(false)
    }

    /// Takes the reels out of this screen (before handing them back).
    func releaseReels() {
        reels.setActive(false)
        reels.setFullScreen(false)
        reels.willMove(toParent: nil)
        reels.view.removeFromSuperview()
        reels.removeFromParent()
    }

    private func close() {
        AnalyticsService.shared.logEvent("reels_fullscreen_closed", parameters: [:])
        let done = onClose
        (navigationController ?? self).dismiss(animated: true) { done?() }
    }
}
