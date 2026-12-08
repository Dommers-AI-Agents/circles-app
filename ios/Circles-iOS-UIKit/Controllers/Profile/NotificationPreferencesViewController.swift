import UIKit

class NotificationPreferencesViewController: BaseTableViewController {
    
    // MARK: - Properties
    private var preferences: NotificationPreferences = NotificationPreferences()
    private var hasChanges = false
    private var isLoading = false
    
    // Time picker for daily summary
    private let timePicker = UIDatePicker()
    private var showingTimePicker = false
    
    private enum Section: Int, CaseIterable {
        case sendMe
        case dailySummary
        case activityNotifications
        case socialNotifications
        case quietHours
        
        var title: String {
            switch self {
            case .sendMe: return "Send Me"
            case .dailySummary: return "Weekly Summary"
            case .activityNotifications: return "Activity Notifications"
            case .socialNotifications: return "Social Notifications"
            case .quietHours: return "Quiet Hours"
            }
        }
        
        var footer: String? {
            switch self {
            case .sendMe: return nil
            case .dailySummary: return "Every Wednesday: what happened in your network this week, plus your FavCoins 🌵"
            case .activityNotifications:
                guard DwellCheckInMonitor.shared.isSupported else { return "Notifications about places and circles." }
                return "Notifications about places and circles. \"Alert me at saved places\" lets you know when you walk into a place you've saved, even with the app closed — it needs location set to Always."
            case .socialNotifications: return "Notifications about connections and messages"
            case .quietHours: return "Pause notifications during specific hours"
            }
        }
    }
    
    /// All notifications / Stores I follow only / Let me choose (2026-11-26)
    private enum SendMeRow: Int, CaseIterable {
        case all
        case storesOnly
        case custom

        var choice: NotificationScope.Choice {
            switch self {
            case .all: return .all
            case .storesOnly: return .storesOnly
            case .custom: return .custom
            }
        }
        var title: String {
            switch self {
            case .all: return "All notifications"
            case .storesOnly: return "Stores I follow only"
            case .custom: return "Let me choose"
            }
        }
        var detail: String {
            switch self {
            case .all: return "Friends, suggestions, messages, stores and more"
            case .storesOnly: return "Only stores whose bell is on, plus your orders and lines"
            case .custom: return "Pick each kind below"
            }
        }
    }

    private var everySwitchOn: Bool {
        let p = preferences
        return p.newMessages && p.newSuggestions && p.newPlaces && p.connectionRequests && p.circleInvites
            && p.newFollowers && p.discoveryPrompts && p.weekendRecommendations && p.storeAlerts && p.dailySummary
    }

    private var scopeChoice: NotificationScope.Choice {
        NotificationScope.choice(mode: NotificationScope.Mode(raw: preferences.mode), everySwitchOn: everySwitchOn)
    }

    /// "Let me choose" picked while every switch is still on: it stays the
    /// selected row until a switch changes
    private var pickedCustom = false

    private func choose(_ row: SendMeRow) {
        switch row {
        case .all:
            preferences.mode = NotificationScope.Mode.all.rawValue
            preferences.newMessages = true; preferences.newSuggestions = true; preferences.newPlaces = true
            preferences.connectionRequests = true; preferences.circleInvites = true; preferences.newFollowers = true
            preferences.discoveryPrompts = true; preferences.weekendRecommendations = true
            preferences.storeAlerts = true; preferences.dailySummary = true
            pickedCustom = false
        case .storesOnly:
            preferences.mode = NotificationScope.Mode.storesOnly.rawValue
            preferences.storeAlerts = true
            pickedCustom = false
        case .custom:
            preferences.mode = NotificationScope.Mode.all.rawValue
            pickedCustom = true
        }
        markAsChanged()
        tableView.reloadData()
    }

    private enum DailySummaryRow: Int, CaseIterable {
        case enabled
        case time
    }
    
    private enum ActivityRow: Int, CaseIterable {
        case newPlaces
        case circleInvites
        case nearbyCheckIns
        case discoveryPrompts
        case weekendRecommendations
        case storeAlerts

        /// The arrival alert shows for everyone whose phone can do it;
        /// switching it on asks for Always location when needed.
        static var visible: [ActivityRow] {
            allCases.filter { $0 != .nearbyCheckIns || DwellCheckInMonitor.shared.isSupported }
        }
    }
    
    private enum SocialRow: Int, CaseIterable {
        case newMessages
        case connectionRequests
        case newFollowers
        case newSuggestions
    }
    
    private enum QuietHoursRow: Int, CaseIterable {
        case enabled
        case startTime
        case endTime
    }
    
    /// The wash, a bell header and color tiles (Wes, 2026-12-08: "all screen
    /// views are pretty and rich")
    private let chrome = RichListChrome(compactTitle: "Notification Preferences")

    /// Rich: grouped cards over the wash. Off: the plain list, as before.
    init() {
        super.init(style: RichScreensPreference.isOn ? .insetGrouped : .plain)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        chrome.install(in: self, tableView: tableView)
        updateHero()
        loadPreferences()
        // Back from Settings (Location → Always, or taken away): redraw the switch
        NotificationCenter.default.addObserver(self, selector: #selector(appBecameActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }
    
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if hasChanges {
            savePreferences()
        }
    }
    
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    override func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    /// "Notifications" and what you've chosen to get
    private func updateHero() {
        guard chrome.isRich else { return }
        let picked = SendMeRow.allCases.first {
            pickedCustom && scopeChoice != .storesOnly ? $0 == .custom : $0.choice == scopeChoice
        }
        chrome.hero.configure(title: "Notifications", subtitle: picked?.title,
                              symbol: "bell.badge.fill", tint: RichStyle.Tint.red)
        chrome.heroDidChange()
    }

    // MARK: - BaseViewController Configuration
    override var loadsDataOnViewDidLoad: Bool { false }
    
    // MARK: - UI Setup
    private func setupUI() {
        title = "Notification Preferences"
        navigationItem.largeTitleDisplayMode = .never
        
        // Add save button if needed
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .save,
            target: self,
            action: #selector(saveButtonTapped)
        )
        navigationItem.rightBarButtonItem?.isEnabled = false
        
        // Configure table view
        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "Cell")
        tableView.register(SwitchTableViewCell.self, forCellReuseIdentifier: "SwitchCell")
        
        // Setup time picker
        timePicker.datePickerMode = .time
        timePicker.preferredDatePickerStyle = .wheels
        timePicker.addTarget(self, action: #selector(timePickerChanged), for: .valueChanged)
    }
    
    // MARK: - Data Loading
    private func loadPreferences() {
        // Show a loading indicator
        let loadingAlert = AlertPresenter.showLoading(message: "Loading preferences...", from: self)
        
        UserService.shared.fetchUserProfile { [weak self] result in
            DispatchQueue.main.async {
                loadingAlert.dismiss(animated: true) {
                    guard let self = self else { return }
                    
                    switch result {
                    case .success(let user):
                        self.preferences = user.notificationPreferences ?? NotificationPreferences()
                        NotificationScopeStore.shared.adopt(self.preferences)
                        ProximityNotificationScheduler.isEnabled = self.preferences.locationPrompts
                        self.updateTimePickerDate()
                        self.updateHero()
                        self.tableView.reloadData()
                    case .failure(let error):
                        AlertPresenter.showError(error, from: self)
                    }
                }
            }
        }
    }
    
    private func updateTimePickerDate() {
        // Parse summary time (e.g., "12:00" or "14:30")
        let timeComponents = preferences.summaryTime.split(separator: ":")
        if timeComponents.count == 2,
           let hour = Int(timeComponents[0]),
           let minute = Int(timeComponents[1]) {
            var components = DateComponents()
            components.hour = hour
            components.minute = minute
            if let date = Calendar.current.date(from: components) {
                timePicker.date = date
            }
        }
    }
    
    // MARK: - Actions
    @objc private func saveButtonTapped() {
        savePreferences()
    }
    
    @objc private func timePickerChanged() {
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm"
        preferences.summaryTime = formatter.string(from: timePicker.date)
        
        // Update the time display cell
        if let cell = tableView.cellForRow(at: IndexPath(row: DailySummaryRow.time.rawValue, section: Section.dailySummary.rawValue)) {
            cell.detailTextLabel?.text = formatTime(preferences.summaryTime)
        }
        
        markAsChanged()
    }
    
    private func savePreferences() {
        guard hasChanges else { return }

        isLoading = true
        navigationItem.rightBarButtonItem?.isEnabled = false

        // Stamp the device timezone so the backend delivers the daily summary
        // at the chosen local time (the model's default is America/New_York)
        preferences.timezone = TimeZone.current.identifier

        UserService.shared.updateNotificationPreferences(preferences) { [weak self] result in
            DispatchQueue.main.async {
                self?.isLoading = false
                
                switch result {
                case .success:
                    if let saved = self?.preferences { NotificationScopeStore.shared.adopt(saved) }
                    self?.hasChanges = false
                    self?.navigationItem.rightBarButtonItem?.isEnabled = false
                    AlertPresenter.showSuccess("Preferences saved", from: self!)
                case .failure(let error):
                    self?.navigationItem.rightBarButtonItem?.isEnabled = true
                    AlertPresenter.showError(error, from: self!)
                }
            }
        }
    }
    
    @objc private func appBecameActive() { tableView.reloadData() }

    /// Turning arrival alerts on needs location set to Always: ask for it
    /// (iOS offers its "Change to Always Allow?" once), or send them to
    /// Settings when iOS won't ask again. Off is always immediate.
    private func setArrivalAlerts(_ isOn: Bool) {
        guard isOn else {
            preferences.locationPrompts = false
            ProximityNotificationScheduler.shared.setEnabled(false)
            markAsChanged()
            return
        }
        AlwaysLocationRequester.shared.request { [weak self] granted in
            guard let self else { return }
            if granted {
                self.preferences.locationPrompts = true
                ProximityNotificationScheduler.shared.setEnabled(true)
                self.markAsChanged()
                self.tableView.reloadData()
                return
            }
            self.tableView.reloadData()   // the switch goes back off
            AlertPresenter.showConfirmation(
                title: "Allow Location Always",
                message: "To alert you when you walk into a place you've saved — even with FavCircles closed — set Location to \"Always\" in Settings.",
                confirmTitle: "Open Settings",
                from: self,
                onConfirm: {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
            )
        }
    }

    private func markAsChanged() {
        hasChanges = true
        navigationItem.rightBarButtonItem?.isEnabled = !isLoading
        updateHero()
    }
    
    private func formatTime(_ time: String) -> String {
        // Convert 24-hour time to 12-hour format with AM/PM
        let components = time.split(separator: ":")
        if components.count == 2,
           let hour = Int(components[0]),
           let minute = Int(components[1]) {
            let isPM = hour >= 12
            let displayHour = hour == 0 ? 12 : (hour > 12 ? hour - 12 : hour)
            return String(format: "%d:%02d %@", displayHour, minute, isPM ? "PM" : "AM")
        }
        return time
    }
}

// MARK: - UITableViewDataSource
extension NotificationPreferencesViewController {
    override func numberOfSections(in tableView: UITableView) -> Int {
        return Section.allCases.count
    }
    
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        guard let sectionType = Section(rawValue: section) else { return 0 }
        
        switch sectionType {
        case .sendMe:
            return SendMeRow.allCases.count
        case .dailySummary:
            return showingTimePicker ? 3 : DailySummaryRow.allCases.count
        case .activityNotifications:
            return ActivityRow.visible.count
        case .socialNotifications:
            return SocialRow.allCases.count
        case .quietHours:
            return QuietHoursRow.allCases.count
        }
    }
    
    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        return Section(rawValue: section)?.title
    }

    /// Rich: a glyph and a title that read over the wash. Off: the stock title.
    override func tableView(_ tableView: UITableView, viewForHeaderInSection section: Int) -> UIView? {
        guard chrome.isRich, let section = Section(rawValue: section) else { return nil }
        let style = richHeader(for: section)
        return RichSectionHeader(title: section.title, symbol: style.symbol, tint: style.tint)
    }

    override func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
        chrome.isRich ? RichSectionHeader.height : UITableView.automaticDimension
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = makeCell(tableView, at: indexPath)
        applyRichRow(cell, at: indexPath)
        return cell
    }

    private func richHeader(for section: Section) -> (symbol: String, tint: UIColor) {
        switch section {
        case .sendMe: return ("bell.badge.fill", RichStyle.Tint.red)
        case .dailySummary: return ("newspaper.fill", RichStyle.Tint.orange)
        case .activityNotifications: return ("mappin.circle.fill", RichStyle.Tint.red)
        case .socialNotifications: return ("person.2.fill", RichStyle.Tint.blue)
        case .quietHours: return ("moon.fill", RichStyle.Tint.indigo)
        }
    }

    /// Every row's color tile, by what the notification is about
    private func richIcon(at indexPath: IndexPath) -> (symbol: String, tint: UIColor)? {
        guard let section = Section(rawValue: indexPath.section) else { return nil }
        switch section {
        case .sendMe:
            switch SendMeRow(rawValue: indexPath.row) {
            case .all: return ("bell.fill", RichStyle.Tint.red)
            case .storesOnly: return ("storefront.fill", RichStyle.Tint.orange)
            case .custom: return ("slider.horizontal.3", RichStyle.Tint.purple)
            case nil: return nil
            }
        case .dailySummary:
            if showingTimePicker && indexPath.row == 2 { return nil }
            switch DailySummaryRow(rawValue: indexPath.row) {
            case .enabled: return ("newspaper.fill", RichStyle.Tint.orange)
            case .time: return ("clock.fill", RichStyle.Tint.orange)
            case nil: return nil
            }
        case .activityNotifications:
            guard indexPath.row < ActivityRow.visible.count else { return nil }
            switch ActivityRow.visible[indexPath.row] {
            case .newPlaces: return ("mappin.and.ellipse", RichStyle.Tint.red)
            case .circleInvites: return ("person.2.circle.fill", RichStyle.Tint.orange)
            case .nearbyCheckIns: return ("location.fill", RichStyle.Tint.blue)
            case .discoveryPrompts: return ("sparkle.magnifyingglass", RichStyle.Tint.purple)
            case .weekendRecommendations: return ("sun.max.fill", RichStyle.Tint.yellow)
            case .storeAlerts: return ("storefront.fill", RichStyle.Tint.orange)
            }
        case .socialNotifications:
            switch SocialRow(rawValue: indexPath.row) {
            case .newMessages: return ("message.fill", RichStyle.Tint.green)
            case .connectionRequests: return ("person.badge.plus", RichStyle.Tint.blue)
            case .newFollowers: return ("person.2.fill", RichStyle.Tint.indigo)
            case .newSuggestions: return ("lightbulb.fill", RichStyle.Tint.yellow)
            case nil: return nil
            }
        case .quietHours:
            switch QuietHoursRow(rawValue: indexPath.row) {
            case .enabled: return ("moon.fill", RichStyle.Tint.indigo)
            case .startTime: return ("moon.zzz.fill", RichStyle.Tint.indigo)
            case .endTime: return ("sunrise.fill", RichStyle.Tint.orange)
            case nil: return nil
            }
        }
    }

    /// The tile and the see-through card surface (the switch cell is shared
    /// with store screens, so it's styled here, not in the cell)
    private func applyRichRow(_ cell: UITableViewCell, at indexPath: IndexPath) {
        let icon = richIcon(at: indexPath)
        cell.applyRichTile(symbol: icon?.symbol, tint: icon?.tint ?? RichStyle.Tint.gray, isRich: chrome.isRich)
    }
    
    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        if Section(rawValue: section) == .sendMe, scopeChoice == .storesOnly {
            return "The switches below are paused, except Stores You Follow. Choose All notifications or Let me choose to hear about friends too."
        }
        return Section(rawValue: section)?.footer
    }
    
    private func makeCell(_ tableView: UITableView, at indexPath: IndexPath) -> UITableViewCell {
        guard let section = Section(rawValue: indexPath.section) else {
            return UITableViewCell()
        }
        
        switch section {
        case .sendMe:
            let row = SendMeRow(rawValue: indexPath.row)!
            let cell = tableView.dequeueReusableCell(withIdentifier: "Cell", for: indexPath)
            var config = UIListContentConfiguration.subtitleCell()
            config.text = row.title
            config.secondaryText = row.detail
            config.secondaryTextProperties.color = .secondaryLabel
            cell.contentConfiguration = config
            let selected = pickedCustom && scopeChoice != .storesOnly ? row == .custom : row.choice == scopeChoice
            cell.accessoryType = selected ? .checkmark : .none
            cell.accessibilityTraits = selected ? [.button, .selected] : .button
            return cell

        case .dailySummary:
            if showingTimePicker && indexPath.row == 2 {
                let cell = UITableViewCell()
                cell.contentView.addSubview(timePicker)
                timePicker.translatesAutoresizingMaskIntoConstraints = false
                NSLayoutConstraint.activate([
                    timePicker.leadingAnchor.constraint(equalTo: cell.contentView.leadingAnchor),
                    timePicker.trailingAnchor.constraint(equalTo: cell.contentView.trailingAnchor),
                    timePicker.topAnchor.constraint(equalTo: cell.contentView.topAnchor),
                    timePicker.bottomAnchor.constraint(equalTo: cell.contentView.bottomAnchor)
                ])
                return cell
            }
            
            let row = DailySummaryRow(rawValue: indexPath.row)!
            switch row {
            case .enabled:
                let cell = tableView.dequeueReusableCell(withIdentifier: "SwitchCell", for: indexPath) as! SwitchTableViewCell
                cell.configure(
                    title: "Weekly Summary",
                    isOn: preferences.dailySummary,
                    onToggle: { [weak self] isOn in
                        self?.preferences.dailySummary = isOn
                        self?.markAsChanged()
                    }
                )
                return cell
                
            case .time:
                let cell = tableView.dequeueReusableCell(withIdentifier: "Cell", for: indexPath)
                var config = cell.defaultContentConfiguration()
                config.text = "Summary Time"
                config.secondaryText = formatTime(preferences.summaryTime)
                cell.contentConfiguration = config
                cell.accessoryType = .disclosureIndicator
                return cell
            }
            
        case .activityNotifications:
            let row = ActivityRow.visible[indexPath.row]
            let cell = tableView.dequeueReusableCell(withIdentifier: "SwitchCell", for: indexPath) as! SwitchTableViewCell
            
            switch row {
            case .newPlaces:
                cell.configure(
                    title: "New Places",
                    isOn: preferences.newPlaces,
                    onToggle: { [weak self] isOn in
                        self?.preferences.newPlaces = isOn
                        self?.markAsChanged()
                    }
                )
            case .circleInvites:
                cell.configure(
                    title: "Circle Invites",
                    isOn: preferences.circleInvites,
                    onToggle: { [weak self] isOn in
                        self?.preferences.circleInvites = isOn
                        self?.markAsChanged()
                    }
                )
            case .nearbyCheckIns:
                // Local banner when you arrive at a saved place (app closed).
                // Takes effect on the device immediately; the account record
                // saves with the rest.
                // On only works with Always location: shown off until it's granted
                cell.configure(
                    title: "Alert Me at Saved Places",
                    isOn: preferences.locationPrompts && DwellCheckInMonitor.shared.isAlwaysAuthorized,
                    onToggle: { [weak self] isOn in
                        self?.setArrivalAlerts(isOn)
                    }
                )
            case .discoveryPrompts:
                cell.configure(
                    title: "Discovery Prompts",
                    isOn: preferences.discoveryPrompts,
                    onToggle: { [weak self] isOn in
                        self?.preferences.discoveryPrompts = isOn
                        self?.markAsChanged()
                    }
                )
            case .weekendRecommendations:
                cell.configure(
                    title: "Weekend Recommendations",
                    isOn: preferences.weekendRecommendations,
                    onToggle: { [weak self] isOn in
                        self?.preferences.weekendRecommendations = isOn
                        self?.markAsChanged()
                    }
                )
            case .storeAlerts:
                // Master switch; each store is opted into with its bell
                cell.configure(
                    title: "Stores You Follow",
                    isOn: preferences.storeAlerts,
                    onToggle: { [weak self] isOn in
                        self?.preferences.storeAlerts = isOn
                        self?.markAsChanged()
                    }
                )
            }
            return cell
            
        case .socialNotifications:
            let row = SocialRow(rawValue: indexPath.row)!
            let cell = tableView.dequeueReusableCell(withIdentifier: "SwitchCell", for: indexPath) as! SwitchTableViewCell
            
            switch row {
            case .newMessages:
                cell.configure(
                    title: "New Messages",
                    isOn: preferences.newMessages,
                    onToggle: { [weak self] isOn in
                        self?.preferences.newMessages = isOn
                        self?.markAsChanged()
                    }
                )
            case .connectionRequests:
                cell.configure(
                    title: "Connection Requests",
                    isOn: preferences.connectionRequests,
                    onToggle: { [weak self] isOn in
                        self?.preferences.connectionRequests = isOn
                        self?.markAsChanged()
                    }
                )
            case .newFollowers:
                cell.configure(
                    title: "New Followers",
                    isOn: preferences.newFollowers,
                    onToggle: { [weak self] isOn in
                        self?.preferences.newFollowers = isOn
                        self?.markAsChanged()
                    }
                )
            case .newSuggestions:
                cell.configure(
                    title: "Place Suggestions",
                    isOn: preferences.newSuggestions,
                    onToggle: { [weak self] isOn in
                        self?.preferences.newSuggestions = isOn
                        self?.markAsChanged()
                    }
                )
            }
            return cell
            
        case .quietHours:
            let row = QuietHoursRow(rawValue: indexPath.row)!
            
            switch row {
            case .enabled:
                let cell = tableView.dequeueReusableCell(withIdentifier: "SwitchCell", for: indexPath) as! SwitchTableViewCell
                cell.configure(
                    title: "Quiet Hours",
                    isOn: preferences.quietHoursEnabled,
                    onToggle: { [weak self] isOn in
                        self?.preferences.quietHoursEnabled = isOn
                        self?.markAsChanged()
                        
                        // Reload quiet hours section to show/hide time rows
                        self?.tableView.reloadSections(IndexSet(integer: Section.quietHours.rawValue), with: .automatic)
                    }
                )
                return cell
                
            case .startTime, .endTime:
                let cell = tableView.dequeueReusableCell(withIdentifier: "Cell", for: indexPath)
                var config = cell.defaultContentConfiguration()
                config.text = row == .startTime ? "Start Time" : "End Time"
                let time = row == .startTime ? preferences.quietHoursStart : preferences.quietHoursEnd
                config.secondaryText = formatTime(time)
                cell.contentConfiguration = config
                cell.accessoryType = .disclosureIndicator
                
                // Disable if quiet hours are off
                cell.isUserInteractionEnabled = preferences.quietHoursEnabled
                cell.textLabel?.isEnabled = preferences.quietHoursEnabled
                cell.detailTextLabel?.isEnabled = preferences.quietHoursEnabled
                
                return cell
            }
        }
    }
    
    override func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
        if indexPath.section == Section.dailySummary.rawValue && showingTimePicker && indexPath.row == 2 {
            return 216 // Standard height for date picker
        }
        return UITableView.automaticDimension
    }
}

// MARK: - UITableViewDelegate
extension NotificationPreferencesViewController {
    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        
        guard let section = Section(rawValue: indexPath.section) else { return }
        
        switch section {
        case .sendMe:
            choose(SendMeRow(rawValue: indexPath.row)!)

        case .dailySummary:
            if indexPath.row == DailySummaryRow.time.rawValue && preferences.dailySummary {
                showingTimePicker.toggle()
                tableView.reloadSections(IndexSet(integer: Section.dailySummary.rawValue), with: .automatic)
            }
            
        case .quietHours:
            if indexPath.row == QuietHoursRow.startTime.rawValue || indexPath.row == QuietHoursRow.endTime.rawValue {
                // TODO: Show time picker for quiet hours
                AlertPresenter.showSuccess("Time picker for quiet hours coming soon", from: self)
            }
            
        default:
            break
        }
    }
}

// MARK: - Custom Switch Cell
class SwitchTableViewCell: UITableViewCell {
    private let switchControl = UISwitch()
    private var onToggle: ((Bool) -> Void)?
    
    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        setupUI()
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    private func setupUI() {
        selectionStyle = .none
        accessoryView = switchControl
        switchControl.addTarget(self, action: #selector(switchToggled), for: .valueChanged)
    }
    
    func configure(title: String, isOn: Bool, onToggle: @escaping (Bool) -> Void) {
        textLabel?.text = title
        switchControl.isOn = isOn
        self.onToggle = onToggle
    }
    
    @objc private func switchToggled() {
        onToggle?(switchControl.isOn)
    }
}