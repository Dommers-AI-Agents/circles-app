import UIKit
import FavWidgets

/// Settings → Home Screen Shortcuts: pick up to four quick actions for the
/// app icon's long-press menu. Free slots become "Check in at <nearby place>".
final class HomeShortcutsViewController: BaseViewController {
    override var loadsDataOnViewDidLoad: Bool { false }
    override var showsLoadingIndicator: Bool { false }

    private let tableView = UITableView(frame: .zero, style: .insetGrouped)
    private let options: [HomeShortcutOption]
    private var selection: [String]

    init() {
        // The package's widgets plus this account's store widgets
        options = WidgetIconPinner.shortcutOptions
        selection = HomeShortcutCatalog.selection(
            stored: HomeShortcutSettings.storedSelection,
            options: options
        ).map(\.id)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Home Screen Shortcuts"
        let info = UIBarButtonItem(image: UIImage(systemName: "info.circle"), style: .plain,
                                   target: self, action: #selector(infoTapped))
        info.accessibilityLabel = "About Home Screen shortcuts"
        navigationItem.rightBarButtonItem = info
        view.backgroundColor = Constants.Colors.background
        tableView.translatesAutoresizingMaskIntoConstraints = false
        tableView.dataSource = self
        tableView.delegate = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "option")
        view.addSubview(tableView)
        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
        updateHero()
    }

    /// The wash, a header saying how many are chosen, a color tile per
    /// shortcut (Wes, 2026-12-08: "all screen views are pretty and rich")
    private let chrome = RichListChrome(compactTitle: "Home Screen Shortcuts")

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    private func updateHero() {
        guard chrome.isRich else { return }
        chrome.hero.configure(
            title: "Home Screen Shortcuts",
            subtitle: SettingsScreenCopy.shortcutsLine(chosen: selection.count, max: HomeShortcutCatalog.maxSelected),
            symbol: "square.grid.2x2.fill", tint: RichStyle.Tint.mint
        )
        chrome.heroDidChange()
    }

    @objc private func infoTapped() {
        HomeShortcutPrompts.showInfo(from: self)
    }

    private func save() {
        HomeShortcutSettings.saveSelection(selection)
        QuickCheckInShortcuts.updateFromCache()
        updateHero()
    }

    private var footerText: String {
        let free = HomeShortcutCatalog.nearbySlots(selectedCount: selection.count)
        let chosen = "\(selection.count) of \(HomeShortcutCatalog.maxSelected) chosen."
        switch free {
        case 0: return "\(chosen) Long-press the Circles icon on your Home Screen to use them."
        case 1: return "\(chosen) The last slot shows \"Check in at\" your nearest saved place."
        default: return "\(chosen) The \(free) free slots show \"Check in at\" your nearest saved places."
        }
    }
}

extension HomeShortcutsViewController: UITableViewDataSource, UITableViewDelegate {
    func numberOfSections(in tableView: UITableView) -> Int { 1 }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { options.count }

    func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? { footerText }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "option", for: indexPath)
        let option = options[indexPath.row]
        var config = cell.defaultContentConfiguration()
        config.text = option.title
        config.secondaryText = option.subtitle
        config.secondaryTextProperties.color = .secondaryLabel
        if chrome.isRich {
            config.image = RichStyle.iconTile(symbol: option.symbolName, tint: RichStyle.Tint.forKey(option.id))
            cell.backgroundColor = Constants.Colors.secondaryBackground.withAlphaComponent(0.88)
        } else {
            config.image = UIImage(systemName: option.symbolName)
            config.imageProperties.tintColor = Constants.Colors.primary
        }
        cell.contentConfiguration = config
        let position = selection.firstIndex(of: option.id)
        cell.accessoryType = position != nil ? .checkmark : .none
        cell.tintColor = Constants.Colors.primary
        let full = selection.count >= HomeShortcutCatalog.maxSelected && position == nil
        cell.contentConfiguration = config
        cell.selectionStyle = .default
        cell.alpha = full ? 0.45 : 1
        return cell
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        let option = options[indexPath.row]
        let next = HomeShortcutCatalog.toggled(option.id, in: selection)
        if next == selection {
            // Full: show the four and swap the one they pick
            let current = HomeShortcutCatalog.selection(stored: selection, options: options)
            HomeShortcutPrompts.askToSwap(adding: option.title, current: current, from: self,
                                          sourceView: tableView.cellForRow(at: indexPath)) { [weak self] removedId in
                guard let self else { return }
                self.selection = HomeShortcutCatalog.replacing(removedId, with: option.id, in: self.selection)
                self.save()
                self.tableView.reloadData()
            }
            return
        }
        selection = next
        save()
        tableView.reloadData()
    }
}
