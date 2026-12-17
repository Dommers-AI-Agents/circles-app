import UIKit

/// Modify (Reels for You, 2026-12-15): the interests chips, near-me,
/// family-friendly and sound. The first time it opens already filled in from
/// the kinds of places the person saves, so it's never a blank page.
final class ReelInterestsSheetViewController: BaseViewController {

    var onSaved: ((ReelInterests) -> Void)?
    /// Closed without saving (Cancel after the first time)
    var onClosed: (() -> Void)?
    private var interests: ReelInterests

    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private lazy var collectionView: UICollectionView = {
        let item = NSCollectionLayoutItem(layoutSize: .init(widthDimension: .estimated(90), heightDimension: .absolute(38)))
        let group = NSCollectionLayoutGroup.horizontal(layoutSize: .init(widthDimension: .fractionalWidth(1), heightDimension: .absolute(38)),
                                                       subitems: [item])
        group.interItemSpacing = .fixed(8)
        let section = NSCollectionLayoutSection(group: group)
        section.interGroupSpacing = 8
        let view = UICollectionView(frame: .zero, collectionViewLayout: UICollectionViewCompositionalLayout(section: section))
        view.backgroundColor = .clear
        view.isScrollEnabled = false
        view.allowsMultipleSelection = true
        view.translatesAutoresizingMaskIntoConstraints = false
        view.register(ChipCell.self, forCellWithReuseIdentifier: ChipCell.reuseId)
        view.dataSource = self
        view.delegate = self
        return view
    }()
    private var chipsHeight: NSLayoutConstraint?
    private let nearMeSwitch = UISwitch()
    private let familySwitch = UISwitch()
    private let soundSwitch = UISwitch()
    private let homeFirstSwitch = UISwitch()
    private lazy var doneButton = UIButton.primaryButton(title: "Done")

    init(interests: ReelInterests) {
        self.interests = interests
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Constants.Colors.background
        title = "Your reel interests"
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))

        let intro = UILabel()
        intro.text = interests.chosen
            ? "Tap to add or remove. We also learn from what you watch."
            : "We picked these from the places you save. Tap to change them, then Done."
        intro.font = .systemFont(ofSize: 15)
        intro.textColor = .secondaryLabel
        intro.numberOfLines = 0

        nearMeSwitch.isOn = interests.nearMe
        familySwitch.isOn = interests.familyOnly
        soundSwitch.isOn = interests.sound
        homeFirstSwitch.isOn = interests.homeFirst ?? ReelsForYouPreference.opensHomeOnReels
        [nearMeSwitch, familySwitch, soundSwitch, homeFirstSwitch].forEach { $0.onTintColor = Constants.Colors.primary }

        let toggles = UIStackView(arrangedSubviews: [
            row("Show places near me first", detail: "Clips from around you, then farther out", toggle: nearMeSwitch),
            row("Family-friendly only", detail: nil, toggle: familySwitch),
            row("Start with sound", detail: nil, toggle: soundSwitch),
            // Wes, 2026-12-17: "allow a user to make the reels the default first view"
            row("Open Home on Reels", detail: "Home starts on your reels. Tap the bar to swap to your network's activity.", toggle: homeFirstSwitch)
        ])
        toggles.axis = .vertical
        toggles.spacing = 14

        doneButton.addTarget(self, action: #selector(doneTapped), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [intro, collectionView, toggles, doneButton])
        stack.axis = .vertical
        stack.spacing = 22
        stack.setCustomSpacing(28, after: toggles)
        stack.translatesAutoresizingMaskIntoConstraints = false
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        scroll.addSubview(stack)
        chipsHeight = collectionView.heightAnchor.constraint(equalToConstant: 200)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 16),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -20),
            chipsHeight!
        ])
        collectionView.reloadData()
        for (index, option) in interests.options.enumerated() where interests.interests.contains(option.id) {
            collectionView.selectItem(at: IndexPath(item: index, section: 0), animated: false, scrollPosition: [])
        }
        updateDone()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let height = collectionView.collectionViewLayout.collectionViewContentSize.height
        if height > 0, chipsHeight?.constant != height { chipsHeight?.constant = height }
    }

    private func row(_ title: String, detail: String?, toggle: UISwitch) -> UIView {
        let titleLabel = UILabel()
        titleLabel.text = title
        titleLabel.font = .systemFont(ofSize: 16, weight: .medium)
        let text = UIStackView(arrangedSubviews: [titleLabel])
        text.axis = .vertical
        text.spacing = 2
        if let detail {
            let detailLabel = UILabel()
            detailLabel.text = detail
            detailLabel.font = .systemFont(ofSize: 13)
            detailLabel.textColor = .secondaryLabel
            detailLabel.numberOfLines = 0
            text.addArrangedSubview(detailLabel)
        }
        let row = UIStackView(arrangedSubviews: [text, toggle])
        row.alignment = .center
        row.spacing = 12
        toggle.accessibilityLabel = title
        return row
    }

    private var selectedIds: [String] {
        let picked = Set((collectionView.indexPathsForSelectedItems ?? []).map { interests.options[$0.item].id })
        return interests.options.map(\.id).filter { picked.contains($0) }
    }

    private func updateDone() {
        let any = !selectedIds.isEmpty
        doneButton.isEnabled = any
        doneButton.alpha = any ? 1 : 0.5
        doneButton.setTitle(any ? "Done" : "Pick at least one", for: .normal)
    }

    @objc private func cancelTapped() {
        // The first time, Cancel still keeps the suggested set (the reels need some)
        if !interests.chosen { doneTapped() } else { dismiss(animated: true) { [weak self] in self?.onClosed?() } }
    }

    @objc private func doneTapped() {
        var next = interests
        next.interests = selectedIds
        next.nearMe = nearMeSwitch.isOn
        next.familyOnly = familySwitch.isOn
        next.sound = soundSwitch.isOn
        next.homeFirst = homeFirstSwitch.isOn
        guard !next.interests.isEmpty else { return }
        doneButton.isEnabled = false
        ReelsService.shared.saveInterests(next) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.doneButton.isEnabled = true
                switch result {
                case .success(let saved):
                    AnalyticsService.shared.logEvent("reels_interests_saved", parameters: ["count": String(saved.interests.count)])
                    self.dismiss(animated: true) { self.onSaved?(saved) }
                case .failure(let error):
                    self.showError(error)
                }
            }
        }
    }
}

extension ReelInterestsSheetViewController: UICollectionViewDataSource, UICollectionViewDelegate {
    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { interests.options.count }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: ChipCell.reuseId, for: indexPath) as! ChipCell
        cell.label.text = interests.options[indexPath.item].title
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        UISelectionFeedbackGenerator().selectionChanged()
        updateDone()
    }

    func collectionView(_ collectionView: UICollectionView, didDeselectItemAt indexPath: IndexPath) {
        UISelectionFeedbackGenerator().selectionChanged()
        updateDone()
    }
}

/// One interest chip: outlined, filled when picked.
private final class ChipCell: UICollectionViewCell {
    static let reuseId = "ReelInterestChip"
    let label = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.layer.cornerRadius = 19
        contentView.layer.borderWidth = 1
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
            label.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -14),
            label.centerYAnchor.constraint(equalTo: contentView.centerYAnchor)
        ])
        isAccessibilityElement = true
        accessibilityTraits = .button
        apply()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var isSelected: Bool { didSet { apply() } }

    private func apply() {
        contentView.backgroundColor = isSelected ? Constants.Colors.primary : .clear
        contentView.layer.borderColor = (isSelected ? Constants.Colors.primary : UIColor.separator).cgColor
        label.textColor = isSelected ? .white : .label
        accessibilityLabel = label.text
        accessibilityValue = isSelected ? "Selected" : "Not selected"
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        accessibilityLabel = label.text
    }
}
