import UIKit

/// Reels for You (Wes, 2026-12-15): a full-height paging stream inside the
/// Activity tab. Swiping settles on a clip, which plays with sound; leaving
/// pauses it. Step 0 plays a fixed set of Shorts to prove the player on a
/// real phone (sound without a tap, pause on leave, progress); the ranked
/// feed replaces `items` in step 2.
final class ReelsForYouViewController: BaseViewController {

    struct Item: Equatable {
        let videoId: String
        let title: String
        let channel: String
    }

    /// Step 0 test clips: public, embeddable Shorts (checked with oEmbed)
    private var items: [Item] = [
        Item(videoId: "UvJQ2kChzJE", title: "Pouring fundamentals", channel: "Latte art"),
        Item(videoId: "3PKK59ZSgJ4", title: "Best fishing day ever, with my dog", channel: "Bass fishing"),
        Item(videoId: "XEjtPrsGagQ", title: "Full pour latte art", channel: "Latte art"),
        Item(videoId: "mgZiV66-J9U", title: "We landed a huge fish", channel: "Bass fishing"),
        Item(videoId: "V3UDzPfQaIQ", title: "Ranking 5 satisfying coffee pours", channel: "Coffee"),
        Item(videoId: "VZUH6GuN7uk", title: "That's a nice bass right there", channel: "Kayak fishing"),
        Item(videoId: "Ngtk4xtuddI", title: "How to pour latte art: laying the milk", channel: "Latte art")
    ]

    /// The host says when the reels are on screen; nothing plays otherwise.
    private(set) var isActive = false
    private var currentIndex = 0

    override var loadsDataOnViewDidLoad: Bool { false }
    override var reloadsDataOnAppear: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let collectionView: UICollectionView = {
        let layout = UICollectionViewFlowLayout()
        layout.scrollDirection = .vertical
        layout.minimumLineSpacing = 0
        layout.minimumInteritemSpacing = 0
        layout.sectionInset = .zero
        let view = UICollectionView(frame: .zero, collectionViewLayout: layout)
        view.backgroundColor = .black
        view.isPagingEnabled = true
        view.showsVerticalScrollIndicator = false
        view.contentInsetAdjustmentBehavior = .never
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.layer.cornerRadius = 16
        view.layer.cornerCurve = .continuous
        view.clipsToBounds = true
        view.addSubview(collectionView)
        NSLayoutConstraint.activate([
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            collectionView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        collectionView.register(YouTubeReelCell.self, forCellWithReuseIdentifier: YouTubeReelCell.reuseId)
        collectionView.dataSource = self
        collectionView.delegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(appWillResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        collectionView.collectionViewLayout.invalidateLayout()
    }

    // MARK: - On screen or not

    /// Shown (play the current clip) or hidden (pause everything).
    func setActive(_ active: Bool) {
        guard active != isActive else { return }
        isActive = active
        if active {
            playCurrent()
        } else {
            pauseAll()
            AudioSessionManager.shared.endPlayback()
        }
    }

    func pauseAll() {
        collectionView.visibleCells.compactMap { $0 as? YouTubeReelCell }.forEach { $0.player.pause() }
    }

    @objc private func appWillResignActive() {
        guard isActive else { return }
        pauseAll()
    }

    private func playCurrent() {
        guard isActive else { return }
        for cell in collectionView.visibleCells.compactMap({ $0 as? YouTubeReelCell }) {
            guard let path = collectionView.indexPath(for: cell) else { continue }
            if path.item == currentIndex {
                AudioSessionManager.shared.beginPlayback()
                cell.player.unmute()
                cell.player.play()
            } else {
                cell.player.pause()
            }
        }
    }

    private func settle() {
        let height = collectionView.bounds.height
        guard height > 0 else { return }
        let index = Int((collectionView.contentOffset.y / height).rounded())
        currentIndex = max(0, min(items.count - 1, index))
        playCurrent()
    }
}

extension ReelsForYouViewController: UICollectionViewDataSource, UICollectionViewDelegateFlowLayout {
    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { items.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: YouTubeReelCell.reuseId, for: indexPath) as! YouTubeReelCell
        let item = items[indexPath.item]
        cell.configure(videoId: item.videoId, title: item.title, channel: item.channel)
        cell.onStateChange = { [weak self, weak cell] state in
            // A clip that finished loading while it's the current one starts now
            guard let self, let cell, state == .ready,
                  self.collectionView.indexPath(for: cell)?.item == self.currentIndex else { return }
            self.playCurrent()
        }
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, layout: UICollectionViewLayout,
                        sizeForItemAt indexPath: IndexPath) -> CGSize {
        collectionView.bounds.size
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settle() }
    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { settle() }
    }
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { settle() }
}
