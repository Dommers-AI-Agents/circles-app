import UIKit
import CoreLocation

class AddPlaceToCircleViewController: BaseViewController {

    // MARK: - Properties
    private var placeId: String?
    private var placeName: String = ""
    private var placeAddress: String = ""
    private var latitude: Double?
    private var longitude: Double?
    private var photoURL: String?
    private var globalPlaceId: String?
    private var circles: [Circle] = []
    private var selectedCircleId: String?

    // MARK: - UI Elements
    private let headerLabel: UILabel = {
        let label = UILabel()
        label.text = "Select a circle to add this place"
        label.font = UIFont.systemFont(ofSize: 18, weight: .semibold)
        label.textColor = Constants.Colors.label
        label.numberOfLines = 0
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let placeNameLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.systemFont(ofSize: 16, weight: .medium)
        label.textColor = Constants.Colors.label
        label.numberOfLines = 0
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let tableView: UITableView = {
        let table = UITableView()
        table.translatesAutoresizingMaskIntoConstraints = false
        table.backgroundColor = Constants.Colors.background
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 84
        return table
    }()
    private let chrome = RichListChrome(compactTitle: "Add to Circle")

    private lazy var createCircleButton = UIButton.secondaryButton(title: "Create New Circle")
    private lazy var saveButton = UIButton.primaryButton(title: "Add to Circle")

    // MARK: - Configuration
    override var showsLoadingIndicator: Bool { true }
    override var emptyStateMessage: String? { "No circles found. Create a circle first." }

    /// No circles yet: make one right here (2026-11-02: never a dead end)
    override var emptyStateActionTitle: String? { "Create a circle" }
    override func emptyStateActionTapped() {
        let create = CreateCircleViewController()
        create.delegate = self
        present(UINavigationController(rootViewController: create), animated: true)
    }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        loadData()
    }

    // MARK: - Configuration
    func configureForCheckInPlace(placeId: String, name: String, address: String, latitude: Double? = nil, longitude: Double? = nil, photoURL: String? = nil, globalPlaceId: String? = nil) {
        self.placeId = placeId
        self.globalPlaceId = globalPlaceId
        self.placeName = name
        self.placeAddress = address
        self.latitude = latitude
        self.longitude = longitude
        self.photoURL = photoURL

        if isViewLoaded {
            placeNameLabel.text = name
            configureHero()
        }
    }

    /// The place's name over its photo, and what to do
    private func configureHero() {
        chrome.hero.configure(title: placeName.isEmpty ? "Add to Circle" : placeName,
                              subtitle: "Pick the circle to add it to",
                              symbol: photoURL == nil ? "plus.circle.fill" : nil, tint: RichStyle.Tint.teal)
        if let photoURL, !photoURL.isEmpty {
            chrome.hero.topInset = 96
            chrome.backdrop.showPhoto(from: photoURL)
        }
        chrome.heroDidChange()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        chrome.layout()
    }

    // MARK: - UI Setup
    private func setupUI() {
        title = "Add to Circle"
        view.backgroundColor = Constants.Colors.background

        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )

        // Rich: the place's name is the header on the list instead
        let rich = chrome.isRich
        if !rich {
            view.addSubview(headerLabel)
            view.addSubview(placeNameLabel)
        }
        view.addSubview(tableView)
        view.addSubview(createCircleButton)
        view.addSubview(saveButton)

        placeNameLabel.text = placeName

        tableView.delegate = self
        tableView.dataSource = self
        tableView.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)

        createCircleButton.addTarget(self, action: #selector(createCircleTapped), for: .touchUpInside)
        saveButton.addTarget(self, action: #selector(saveTapped), for: .touchUpInside)
        saveButton.isEnabled = false
        saveButton.alpha = 0.6

        if rich {
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor).isActive = true
        } else {
            NSLayoutConstraint.activate([
                headerLabel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: Constants.Spacing.medium),
                headerLabel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
                headerLabel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),

                placeNameLabel.topAnchor.constraint(equalTo: headerLabel.bottomAnchor, constant: Constants.Spacing.small),
                placeNameLabel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
                placeNameLabel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),

                tableView.topAnchor.constraint(equalTo: placeNameLabel.bottomAnchor, constant: Constants.Spacing.medium)
            ])
        }
        NSLayoutConstraint.activate([
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: createCircleButton.topAnchor, constant: -Constants.Spacing.medium),

            createCircleButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            createCircleButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),
            createCircleButton.bottomAnchor.constraint(equalTo: saveButton.topAnchor, constant: -Constants.Spacing.small),

            saveButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            saveButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),
            saveButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -Constants.Spacing.medium)
        ])
        chrome.install(in: self, tableView: tableView)
        configureHero()
    }

    // MARK: - Data Loading
    override func loadData(completion: (() -> Void)? = nil) {
        CircleService.shared.fetchUserCircles { [weak self] result in
            DispatchQueue.main.async {
                completion?()

                switch result {
                case .success(let circles):
                    self?.circles = circles
                    self?.tableView.reloadData()

                    if circles.isEmpty {
                        self?.showEmptyState()
                    }

                case .failure(let error):
                    self?.showError(error)
                }
            }
        }
    }

    // MARK: - Actions
    @objc private func cancelTapped() {
        dismiss(animated: true)
    }

    @objc private func createCircleTapped() {
        let createVC = CreateCircleViewController()
        navigationController?.pushViewController(createVC, animated: true)
    }

    @objc private func saveTapped() {
        guard let placeId = placeId,
              let circleId = selectedCircleId else { return }

        saveButton.setLoading(true)

        // If we have coordinates, create the place in the circle
        if let latitude = latitude, let longitude = longitude {
            let location = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
            PlaceService.shared.createPlace(
                name: placeName,
                description: nil,
                address: placeAddress,
                category: .other,
                circleId: circleId,
                photos: nil,
                photoUrls: photoURL != nil ? [photoURL!] : nil,
                location: location,
                // placeId is our save's id, not Google's; the venue record
                // id links the new save to the same venue (2026-11-04)
                globalPlaceId: globalPlaceId,
                completion: { [weak self] result in
                    DispatchQueue.main.async {
                        self?.saveButton.setLoading(false)

                        switch result {
                        case .success:
                            self?.finishAdded()

                        case .failure(let error):
                            self?.showError(error)
                        }
                    }
                }
            )
        } else {
            // Try to add existing place to circle if it exists
            PlaceService.shared.addExistingPlaceToCircle(
                placeId: placeId,
                circleId: circleId,
                completion: { [weak self] result in
                    DispatchQueue.main.async {
                        self?.saveButton.setLoading(false)

                        switch result {
                        case .success:
                            self?.finishAdded()

                        case .failure(let error):
                            // If adding existing place fails, create a new one
                            self?.saveButton.setLoading(true)
                            PlaceService.shared.createPlace(
                                name: self?.placeName ?? "",
                                description: nil,
                                address: self?.placeAddress ?? "",
                                category: .other,
                                circleId: circleId,
                                photos: nil,
                                photoUrls: self?.photoURL != nil ? [self!.photoURL!] : nil,
                                location: nil,
                                globalPlaceId: self?.globalPlaceId,
                                completion: { result in
                                    DispatchQueue.main.async {
                                        self?.saveButton.setLoading(false)

                                        switch result {
                                        case .success:
                                            self?.finishAdded()

                                        case .failure(let error):
                                            self?.showError(error)
                                        }
                                    }
                                }
                            )
                        }
                    }
                }
            )
        }
    }

    private func updateSaveButton() {
        let isEnabled = selectedCircleId != nil
        saveButton.isEnabled = isEnabled
        saveButton.alpha = isEnabled ? 1.0 : 0.6
    }
}

// MARK: - UITableViewDataSource
extension AddPlaceToCircleViewController: UITableViewDataSource {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return circles.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let circle = circles[indexPath.row]
        cell.configure(circle.richRowCard(trailing: .check(circle.id == selectedCircleId)))
        return cell
    }
}

// MARK: - UITableViewDelegate
extension AddPlaceToCircleViewController: UITableViewDelegate {
    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)

        let previousSelection = selectedCircleId
        selectedCircleId = circles[indexPath.row].id

        // Update UI
        var indexPathsToReload = [indexPath]
        if let previousId = previousSelection,
           let previousIndex = circles.firstIndex(where: { $0.id == previousId }) {
            indexPathsToReload.append(IndexPath(row: previousIndex, section: 0))
        }

        tableView.reloadRows(at: indexPathsToReload, with: .automatic)
        updateSaveButton()
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    /// Added: where to next (2026-11-02: never a dead end), not an alert that
    /// vanished under the dismiss a second later
    fileprivate func finishAdded() {
        let leave = { [weak self] (then: @escaping () -> Void) in
            guard let self else { return }
            self.dismiss(animated: true) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: then) }
        }
        AlertPresenter.showDone(
            title: "Added to your circle", message: nil,
            steps: [(.seeOnMap, { leave { NextStepNavigator.explore() } }),
                    (.addPlace, { leave { NextStepNavigator.addPlace() } })],
            surface: "add_to_circle", from: self, onDone: { [weak self] in self?.dismiss(animated: true) })
    }
}

// The new circle shows here right away, ready to pick (2026-11-02)
extension AddPlaceToCircleViewController: CreateCircleDelegate {
    func didCreateCircle(_ circle: Circle) {
        hideEmptyState()
        loadData()
    }
}
