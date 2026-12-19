import UIKit
import MapKit
import ImageIO
import UniformTypeIdentifiers

/// Places from a group of shared photos (Wes, 2026-12-19: "allow a user to
/// send a group of images to FavCircles … add the places based on the
/// location and save the images if the user wants that").
///
/// Share → FavCircles with several photos: each photo's own location and
/// time (the photo must carry them: Share → Options → Location) groups the
/// photos by spot (PhotoPlaceGrouper), and Apple Maps names the place at each
/// spot (NearbyPOILookup, on the phone, free). The person picks the circle
/// (last used first), checks each place, and saves. Photos are only added to
/// the places when they turn that on. Rules kept:
/// - a photo with no location is never guessed at (no picture recognition;
///   Wes: "no location in the image no recognition so we keep things free");
/// - only a real place Apple Maps lists can be saved, never a bare address.
final class PhotoSpotsCardViewController: UIViewController {

    private let providers: [NSItemProvider]
    private let client: ShareAPIClient?
    var onFinish: ((_ saved: Bool) -> Void)?

    // MARK: Data

    /// One photo, read once: where and when, a small picture for the card
    /// and a ready-to-upload copy (no location inside it)
    private struct Photo {
        let id: Int
        let coordinate: CLLocationCoordinate2D?
        let takenAt: Date?
        let accuracy: Double?
        let thumbnail: UIImage?
        let upload: Data?
    }

    /// What a spot becomes: a place the person already saved (photos go to
    /// it), a new place from Apple Maps, or nothing
    private enum Pick: Equatable {
        case saved(Int)
        case new(Int)
        case none
    }

    /// One spot: its photos, the person's own saves there, the places Apple
    /// Maps lists there, the pick
    private final class Spot {
        let photoIds: [Int]
        let center: CLLocationCoordinate2D?
        let uncertainty: Double
        var saved: [ShareAPIClient.SavedNear] = []
        var candidates: [MKMapItem] = []
        var looked = false
        var pick: Pick = .none
        var result: String?
        init(photoIds: [Int], center: CLLocationCoordinate2D?, uncertainty: Double) {
            self.photoIds = photoIds
            self.center = center
            self.uncertainty = uncertainty
        }
        /// The new place picked, if any
        var place: MKMapItem? {
            if case .new(let i) = pick, candidates.indices.contains(i) { return candidates[i] }
            return nil
        }
        /// The existing save picked, if any
        var savedPick: ShareAPIClient.SavedNear? {
            if case .saved(let i) = pick, saved.indices.contains(i) { return saved[i] }
            return nil
        }
        /// Your own save first (Wes, 2026-12-19: "what if the user already has
        /// the place saved but wants to add the photo"), else Apple's first
        func pickDefault() {
            pick = !saved.isEmpty ? .saved(0) : (!candidates.isEmpty ? .new(0) : .none)
        }
    }

    private var photos: [Int: Photo] = [:]
    private var spots: [Spot] = []
    private var unlocatedCount = 0
    private var circles: [ShareAPIClient.CircleChoice] = []
    private var selectedCircle: ShareAPIClient.CircleChoice?
    private var addPhotos = false
    private var isSaving = false
    private var finished = false

    private static let lastCircleKey = "shareExt.lastCircleId"
    private let groupDefaults = UserDefaults(suiteName: ExtensionAuthMailbox.appGroupId)
    private static let brandBlue = UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.39, green: 0.70, blue: 0.93, alpha: 1.0)
            : UIColor(red: 0.20, green: 0.51, blue: 0.81, alpha: 1.0)
    }

    // MARK: UI

    private let card = UIView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let circleButton = UIButton(type: .system)
    private let photosSwitch = UISwitch()
    private let photosLabel = UILabel()
    private let scroll = UIScrollView()
    private let list = UIStackView()
    private let saveButton = UIButton(type: .system)
    private let statusLabel = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)

    init(providers: [NSItemProvider], client: ShareAPIClient?) {
        self.providers = providers
        self.client = client
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        buildCard()
        guard client != nil else {
            subtitleLabel.text = "Open FavCircles and sign in, then share the photos again."
            saveButton.setTitle("Close", for: .normal)
            saveButton.isEnabled = true
            finished = true
            return
        }
        spinner.startAnimating()
        subtitleLabel.text = "Reading where your photos were taken…"
        loadCircles()
        readPhotos { [weak self] in self?.findSpots() }
    }

    // MARK: - Reading the photos

    /// One at a time (a share extension has little memory): each original is
    /// opened, read and shrunk, then let go.
    private func readPhotos(completion: @escaping () -> Void) {
        let imageProviders = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
        func step(_ index: Int) {
            guard index < imageProviders.count else { DispatchQueue.main.async(execute: completion); return }
            imageProviders[index].loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { [weak self] url, _ in
                // The file is gone once this returns: read it now
                let data = url.flatMap { try? Data(contentsOf: $0) }
                if let self, let data {
                    let meta = PhotoMetadataReader.metadata(from: data)
                    let photo = Photo(id: index, coordinate: meta.coordinate, takenAt: meta.takenAt, accuracy: meta.accuracy,
                                      thumbnail: PhotoMetadataReader.displayImage(from: data, maxPixels: 240),
                                      upload: Self.uploadJPEG(from: data))
                    DispatchQueue.main.async { self.photos[index] = photo }
                }
                step(index + 1)
            }
        }
        step(0)
    }

    /// ≤1600 px, upright, re-encoded (so no location or camera details go
    /// up with it), under the upload limit (~750 KB before base64).
    static func uploadJPEG(from data: Data) -> Data? {
        var side = 1600
        while side >= 800 {
            guard let image = PhotoMetadataReader.displayImage(from: data, maxPixels: side) else { return nil }
            for quality in [0.75, 0.6, 0.45] as [CGFloat] {
                if let jpeg = image.jpegData(compressionQuality: quality), jpeg.count <= 700_000 { return jpeg }
            }
            side -= 400
        }
        return nil
    }

    // MARK: - Spots and places

    private func findSpots() {
        let fixes = photos.values.sorted { $0.id < $1.id }.map {
            PhotoPlaceGrouper.Fix(id: $0.id, coordinate: $0.coordinate, takenAt: $0.takenAt, accuracy: $0.accuracy)
        }
        let groups = PhotoPlaceGrouper.group(fixes)
        spots = groups.filter { $0.center != nil }.map { Spot(photoIds: $0.photoIds, center: $0.center, uncertainty: $0.uncertainty) }
        unlocatedCount = groups.filter { $0.center == nil }.reduce(0) { $0 + $1.photoIds.count }
        guard !photos.isEmpty else {
            spinner.stopAnimating()
            subtitleLabel.text = "Those photos couldn't be opened. Try sharing them from Photos."
            showCloseOnly()
            return
        }
        guard !spots.isEmpty else {
            spinner.stopAnimating()
            subtitleLabel.text = "These photos don't say where they were taken."
            addNoLocationNote(prominent: true)
            showCloseOnly()
            return
        }
        subtitleLabel.text = "Finding the places…"
        renderList()
        let centers = spots.compactMap(\.center)
        client?.savesNear(centers) { [weak self] lists in
            guard let self else { return }
            for (spot, list) in zip(self.spots, lists) { spot.saved = list }
            self.lookUp(0)
        }
    }

    /// Apple Maps one spot at a time (it throttles bursts)
    private func lookUp(_ index: Int) {
        guard index < spots.count else {
            spinner.stopAnimating()
            refreshHeader()
            return
        }
        let spot = spots[index]
        guard let center = spot.center else { lookUp(index + 1); return }
        NearbyPOILookup.savablePlacesResult(near: center, uncertainty: spot.uncertainty, limit: 6) { [weak self] result in
            guard let self else { return }
            spot.candidates = (try? result.get()) ?? []
            spot.looked = true
            spot.pickDefault()
            self.renderList()
            self.refreshHeader()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.lookUp(index + 1) }
        }
    }

    // MARK: - Circles (the last one used first; any can be picked)

    private func loadCircles() {
        client?.getCircles { [weak self] choices in
            guard let self else { return }
            self.circles = choices
            let lastId = self.groupDefaults?.string(forKey: Self.lastCircleKey)
            self.selectedCircle = choices.first { $0.id == lastId } ?? choices.first
            self.refreshCircleButton()
            self.refreshHeader()
        }
    }

    private func refreshCircleButton() {
        let name = selectedCircle?.name ?? "Pick a circle"
        circleButton.setTitle("Circle: \(name)  ⌄", for: .normal)
        var actions: [UIMenuElement] = circles.map { circle in
            UIAction(title: circle.name, state: circle.id == selectedCircle?.id ? .on : .off) { [weak self] _ in
                self?.selectedCircle = circle
                self?.refreshCircleButton()
                self?.refreshHeader()
            }
        }
        actions.append(UIAction(title: "New circle…", image: UIImage(systemName: "plus")) { [weak self] _ in self?.promptNewCircle() })
        circleButton.menu = UIMenu(title: "Save to", children: actions)
    }

    private func promptNewCircle() {
        let alert = UIAlertController(title: "New circle", message: "Name your new circle", preferredStyle: .alert)
        alert.addTextField { $0.placeholder = "e.g. Spain trip"; $0.autocapitalizationType = .words }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Create", style: .default) { [weak self, weak alert] _ in
            guard let self, let client = self.client,
                  let name = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return }
            client.createCircle(name: name) { [weak self] created in
                guard let self else { return }
                guard let created else { self.statusLabel.text = "Couldn't create that circle. Try another name."; return }
                self.circles.insert(created, at: 0)
                self.selectedCircle = created
                self.refreshCircleButton()
                self.refreshHeader()
            }
        })
        present(alert, animated: true)
    }

    // MARK: - Layout

    private func buildCard() {
        card.backgroundColor = .systemBackground
        card.layer.cornerRadius = 22
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        titleLabel.text = "Add places from your photos"
        titleLabel.font = .systemFont(ofSize: 20, weight: .bold)
        titleLabel.numberOfLines = 2
        let close = UIButton(type: .system)
        close.setImage(UIImage(systemName: "xmark.circle.fill"), for: .normal)
        close.tintColor = .tertiaryLabel
        close.accessibilityLabel = "Cancel"
        close.addAction(UIAction { [weak self] _ in self?.onFinish?(false) }, for: .touchUpInside)
        let top = UIStackView(arrangedSubviews: [titleLabel, UIView(), close])
        top.alignment = .center
        subtitleLabel.font = .systemFont(ofSize: 14)
        subtitleLabel.textColor = .secondaryLabel
        subtitleLabel.numberOfLines = 0

        circleButton.contentHorizontalAlignment = .leading
        circleButton.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
        circleButton.showsMenuAsPrimaryAction = true
        refreshCircleButton()

        // Photos stay on the phone unless this is on (Wes, 2026-12-19: "what
        // if they don't want the photo shared, just want the place?")
        photosLabel.text = "Also add my photos to these places"
        photosLabel.font = .systemFont(ofSize: 15)
        photosLabel.numberOfLines = 0
        photosSwitch.isOn = false
        photosSwitch.onTintColor = Self.brandBlue
        photosSwitch.addAction(UIAction { [weak self] _ in
            self?.addPhotos = self?.photosSwitch.isOn ?? false
            self?.renderList()
            self?.refreshHeader()
        }, for: .valueChanged)
        let photosRow = UIStackView(arrangedSubviews: [photosLabel, photosSwitch])
        photosRow.alignment = .center
        photosRow.spacing = 10

        list.axis = .vertical
        list.spacing = 10
        list.translatesAutoresizingMaskIntoConstraints = false
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(list)

        saveButton.setTitle("Save places", for: .normal)
        saveButton.titleLabel?.font = .systemFont(ofSize: 17, weight: .semibold)
        saveButton.setTitleColor(.white, for: .normal)
        saveButton.setTitleColor(UIColor.white.withAlphaComponent(0.6), for: .disabled)
        saveButton.backgroundColor = Self.brandBlue
        saveButton.layer.cornerRadius = 12
        saveButton.isEnabled = false
        saveButton.addAction(UIAction { [weak self] _ in self?.saveTapped() }, for: .touchUpInside)
        saveButton.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.font = .systemFont(ofSize: 13)
        statusLabel.textColor = .secondaryLabel
        statusLabel.textAlignment = .center
        statusLabel.numberOfLines = 0

        let header = UIStackView(arrangedSubviews: [top, subtitleLabel, spinner, circleButton, photosRow])
        header.axis = .vertical
        header.alignment = .fill
        header.spacing = 8
        let footer = UIStackView(arrangedSubviews: [saveButton, statusLabel])
        footer.axis = .vertical
        footer.spacing = 6
        let stack = UIStackView(arrangedSubviews: [header, scroll, footer])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        NSLayoutConstraint.activate([
            card.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            card.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            card.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            card.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 18),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14),
            list.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            list.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            list.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            list.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            list.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            saveButton.heightAnchor.constraint(equalToConstant: 50)
        ])
    }

    private func renderList() {
        list.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for (index, spot) in spots.enumerated() { list.addArrangedSubview(spotCard(spot, index: index)) }
        if unlocatedCount > 0 { addNoLocationNote(prominent: false) }
    }

    private func addNoLocationNote(prominent: Bool) {
        let note = UILabel()
        note.numberOfLines = 0
        note.font = .systemFont(ofSize: 13)
        note.textColor = .secondaryLabel
        let count = prominent ? photos.count : unlocatedCount
        note.text = "\(count) photo\(count == 1 ? " has" : "s have") no location, so \(count == 1 ? "it was" : "they were") left out. "
            + "To include location: in Photos tap Share → Options → turn on Location, then share again."
        if prominent { scroll.isHidden = false }
        list.addArrangedSubview(note)
    }

    private func spotCard(_ spot: Spot, index: Int) -> UIView {
        let box = UIView()
        box.backgroundColor = .secondarySystemBackground
        box.layer.cornerRadius = 14
        box.layer.cornerCurve = .continuous

        let strip = UIStackView()
        strip.spacing = 4
        for id in spot.photoIds.prefix(5) {
            let iv = UIImageView(image: photos[id]?.thumbnail)
            iv.contentMode = .scaleAspectFill
            iv.clipsToBounds = true
            iv.layer.cornerRadius = 6
            iv.translatesAutoresizingMaskIntoConstraints = false
            iv.widthAnchor.constraint(equalToConstant: 48).isActive = true
            iv.heightAnchor.constraint(equalToConstant: 48).isActive = true
            strip.addArrangedSubview(iv)
        }
        if spot.photoIds.count > 5 {
            let more = UILabel()
            more.text = "+\(spot.photoIds.count - 5)"
            more.font = .systemFont(ofSize: 13, weight: .semibold)
            more.textColor = .secondaryLabel
            strip.addArrangedSubview(more)
        }
        // The thumbnails keep their size; the rest of the row stays empty
        let filler = UIView()
        filler.setContentHuggingPriority(.defaultLow, for: .horizontal)
        strip.addArrangedSubview(filler)

        let name = UIButton(type: .system)
        name.contentHorizontalAlignment = .leading
        name.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
        name.titleLabel?.numberOfLines = 2
        let detail = UILabel()
        detail.font = .systemFont(ofSize: 13)
        detail.textColor = .secondaryLabel
        detail.numberOfLines = 2

        if !spot.looked {
            name.setTitle("Finding the place…", for: .normal)
            name.isEnabled = false
        } else if spot.candidates.isEmpty && spot.saved.isEmpty {
            name.setTitle("No place found here", for: .normal)
            name.isEnabled = false
            detail.text = "Apple Maps lists no business or landmark at this spot, so it's left out."
        } else {
            if let saved = spot.savedPick {
                name.setTitle("\(saved.name)  ⌄", for: .normal)
                name.setTitleColor(.label, for: .normal)
                let inCircle = saved.circleName.map { "Already saved in \($0)" } ?? "Already saved"
                detail.text = addPhotos
                    ? "\(inCircle). Your photos will be added to it."
                    : "\(inCircle). Turn on \"Also add my photos\" to add these photos to it."
            } else if let place = spot.place {
                name.setTitle("\(place.name ?? "Place")  ⌄", for: .normal)
                name.setTitleColor(.label, for: .normal)
                detail.text = ShareViewController.formatAddress(place.placemark)
            } else {
                name.setTitle("Not adding this one  ⌄", for: .normal)
                name.setTitleColor(.secondaryLabel, for: .normal)
                detail.text = "Tap to pick a place"
            }
            let choose: (Pick) -> Void = { [weak self] pick in
                spot.pick = pick
                self?.renderList()
                self?.refreshHeader()
            }
            var sections: [UIMenuElement] = []
            if !spot.saved.isEmpty {
                sections.append(UIMenu(title: "Already in your circles", options: .displayInline, children:
                    spot.saved.enumerated().map { i, saved in
                        UIAction(title: saved.name, subtitle: saved.circleName.map { "In \($0) · add photos to it" } ?? "Add photos to it",
                                 image: UIImage(systemName: "bookmark.fill"),
                                 state: spot.pick == .saved(i) ? .on : .off) { _ in choose(.saved(i)) }
                    }))
            }
            if !spot.candidates.isEmpty {
                sections.append(UIMenu(title: spot.saved.isEmpty ? "" : "Save as a new place", options: .displayInline, children:
                    spot.candidates.enumerated().map { i, item in
                        UIAction(title: item.name ?? "Place", subtitle: ShareViewController.formatAddress(item.placemark),
                                 state: spot.pick == .new(i) ? .on : .off) { _ in choose(.new(i)) }
                    }))
            }
            sections.append(UIAction(title: "Don't add this one", image: UIImage(systemName: "minus.circle"),
                                     attributes: .destructive, state: spot.pick == .none ? .on : .off) { _ in choose(.none) })
            name.menu = UIMenu(title: "Which place is this?", children: sections)
            name.showsMenuAsPrimaryAction = true
        }
        if let result = spot.result { detail.text = result }

        let photoCount = UILabel()
        photoCount.font = .systemFont(ofSize: 12, weight: .medium)
        photoCount.textColor = .tertiaryLabel
        photoCount.text = "\(spot.photoIds.count) photo\(spot.photoIds.count == 1 ? "" : "s")"

        let text = UIStackView(arrangedSubviews: [name, detail, photoCount])
        text.axis = .vertical
        text.alignment = .leading
        text.spacing = 2
        let row = UIStackView(arrangedSubviews: [strip, text])
        row.axis = .vertical
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: box.topAnchor, constant: 10),
            row.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -10),
            row.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 10),
            row.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -10)
        ])
        box.accessibilityLabel = "\(spot.savedPick?.name ?? spot.place?.name ?? "No place"), \(spot.photoIds.count) photos"
        return box
    }

    /// Spots that become a new place
    private var newSpots: [Spot] { spots.filter { $0.place != nil && $0.result == nil } }
    /// Spots whose photos go to a place already saved (only with photos on)
    private var photoOnlySpots: [Spot] { addPhotos ? spots.filter { $0.savedPick != nil && $0.result == nil } : [] }
    private var chosenSpots: [Spot] { spots.filter { ($0.place != nil || (addPhotos && $0.savedPick != nil)) && $0.result == nil } }

    private func refreshHeader() {
        guard !isSaving, !finished else { return }
        let count = newSpots.count
        let toSaved = photoOnlySpots.count
        let stillLooking = spots.contains { !$0.looked }
        if !stillLooking {
            let alreadyCount = spots.filter { $0.savedPick != nil }.count
            subtitleLabel.text = count == 0 && alreadyCount == 0
                ? "No places to add. Pick one on a photo below, or close."
                : [count > 0 ? "\(count) new place\(count == 1 ? "" : "s")" : nil,
                   alreadyCount > 0 ? "\(alreadyCount) you already saved" : nil]
                    .compactMap { $0 }.joined(separator: " · ") + ". Check each one, then save."
        }
        if count > 0 {
            saveButton.setTitle("Save \(count) place\(count == 1 ? "" : "s")\(toSaved > 0 ? " + photos" : "")", for: .normal)
        } else {
            saveButton.setTitle(toSaved > 0 ? "Add photos to \(toSaved) saved place\(toSaved == 1 ? "" : "s")" : "Save places", for: .normal)
        }
        // A new place needs a circle; photos for a saved place don't
        saveButton.isEnabled = !stillLooking && ((count > 0 && selectedCircle != nil) || (count == 0 && toSaved > 0))
        statusLabel.text = addPhotos
            ? "Your photos join each place's page. If the place is private to you, they stay private."
            : "Only the places are saved. Your photos stay on your phone."
    }

    private func showCloseOnly() {
        finished = true
        circleButton.isHidden = true
        photosLabel.superview?.isHidden = true
        saveButton.setTitle("Close", for: .normal)
        saveButton.isEnabled = true
    }

    // MARK: - Saving

    private func saveTapped() {
        if finished { onFinish?(savedCount > 0 || photosAdded > 0); return }
        guard let client, !isSaving else { return }
        guard let circle = selectedCircle ?? (newSpots.isEmpty ? ShareAPIClient.CircleChoice(id: "", name: "") : nil) else { return }
        isSaving = true
        saveButton.isEnabled = false
        circleButton.isEnabled = false
        photosSwitch.isEnabled = false
        spinner.startAnimating()
        if !newSpots.isEmpty { groupDefaults?.set(circle.id, forKey: Self.lastCircleKey) }
        let todo = chosenSpots
        saveSpot(todo, at: 0, client: client, circle: circle)
    }

    private var savedCount = 0
    /// Places already saved that got photos
    private var photoTargets = 0
    private var photosAdded = 0
    private var upgradeHit = false

    private func saveSpot(_ todo: [Spot], at index: Int, client: ShareAPIClient, circle: ShareAPIClient.CircleChoice) {
        guard index < todo.count else { return finishSaving(circle: circle) }
        let spot = todo[index]
        // Already saved: only its photos go up
        if let saved = spot.savedPick {
            let uploads = spot.photoIds.compactMap { photos[$0]?.upload }
            spot.result = "Already saved"
            uploadPhotos(uploads, at: 0, placeId: saved.id, title: saved.name, spot: spot) { [weak self] in
                self?.photoTargets += 1
                self?.saveSpot(todo, at: index + 1, client: client, circle: circle)
            }
            return
        }
        guard let item = spot.place, !upgradeHit else {
            saveSpot(todo, at: index + 1, client: client, circle: circle)
            return
        }
        subtitleLabel.text = "Saving \(index + 1) of \(todo.count): \(item.name ?? "place")…"
        let c = item.placemark.coordinate
        client.createPlace(name: item.name ?? "Place", address: ShareViewController.formatAddress(item.placemark),
                           latitude: c.latitude, longitude: c.longitude,
                           category: ShareViewController.category(for: item.pointOfInterestCategory),
                           circleId: circle.id) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let saved) where saved.upgradeRequired:
                self.upgradeHit = true
                spot.result = "Not saved: \(circle.name) is full on the free plan."
                self.renderList()
                self.saveSpot(todo, at: index + 1, client: client, circle: circle)
            case .success(let saved):
                self.savedCount += 1
                spot.result = saved.alreadySaved ? "Already in \(circle.name)" : "Saved ✓"
                self.renderList()
                guard self.addPhotos, let placeId = saved.placeId else {
                    self.saveSpot(todo, at: index + 1, client: client, circle: circle)
                    return
                }
                let uploads = spot.photoIds.compactMap { self.photos[$0]?.upload }
                self.uploadPhotos(uploads, at: 0, placeId: placeId, title: item.name ?? "Place", spot: spot) {
                    self.saveSpot(todo, at: index + 1, client: client, circle: circle)
                }
            case .failure:
                spot.result = "Couldn't save this one. Try again later."
                self.renderList()
                self.saveSpot(todo, at: index + 1, client: client, circle: circle)
            }
        }
    }

    private func uploadPhotos(_ uploads: [Data], at index: Int, placeId: String, title: String, spot: Spot,
                           done: @escaping () -> Void) {
        guard index < uploads.count, let client else {
            let added = uploads.count
            if added > 0, spot.result == "Saved ✓" || spot.result?.hasPrefix("Already") == true, spot.result?.hasSuffix("photos added") == false {
                spot.result = (spot.result ?? "") + " · photos added"
                renderList()
            }
            done()
            return
        }
        subtitleLabel.text = "Adding photo \(index + 1) of \(uploads.count) to \(title)…"
        client.uploadImage(uploads[index]) { [weak self] url in
            guard let self else { return }
            guard let url else { return self.uploadPhotos(uploads, at: index + 1, placeId: placeId, title: title, spot: spot, done: done) }
            client.attachPhoto(placeId: placeId, mediaUrl: url, title: title) { ok in
                if ok { self.photosAdded += 1 }
                self.uploadPhotos(uploads, at: index + 1, placeId: placeId, title: title, spot: spot, done: done)
            }
        }
    }

    private func finishSaving(circle: ShareAPIClient.CircleChoice) {
        isSaving = false
        finished = true
        spinner.stopAnimating()
        titleLabel.text = savedCount > 0 || photosAdded > 0 ? "Saved ✓" : "Nothing saved"
        var parts: [String] = []
        if savedCount > 0 { parts.append("\(savedCount) place\(savedCount == 1 ? "" : "s") in \(circle.name)") }
        if photoTargets > 0 { parts.append("photos added to \(photoTargets) saved place\(photoTargets == 1 ? "" : "s")") }
        var line = parts.isEmpty ? "Nothing was saved" : parts.joined(separator: " · ")
        if photosAdded > 0 { line += " · \(photosAdded) photo\(photosAdded == 1 ? "" : "s") in all" }
        if upgradeHit { line += ". Some didn't fit: upgrade in FavCircles for bigger circles." }
        subtitleLabel.text = line
        statusLabel.text = nil
        saveButton.setTitle("Done", for: .normal)
        saveButton.isEnabled = true
        UINotificationFeedbackGenerator().notificationOccurred(savedCount > 0 ? .success : .warning)
    }
}
