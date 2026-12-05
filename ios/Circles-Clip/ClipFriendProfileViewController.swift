import UIKit
import MapKit

/// The tour of the friend's profile after connecting (Wes, 2026-12-03): who
/// they are and their circles, then their saved places, then their map (Wes,
/// 2026-12-05, for the friend coins and every card), then the usual steps
/// (a new account) or the app (a returning one). Read-only: the places are
/// what this account may see by the normal rules (GET clip/friend/:id/profile).
/// Words in ClipFriendTourCopy.
final class ClipFriendProfileViewController: ClipStepViewController {
    enum Stage { case profile, places, map }

    private let invite: ClipFriendInvite
    private let profile: ClipFriendProfile?
    private let stage: Stage

    init(flow: ClipOnboardingFlow, invite: ClipFriendInvite, profile: ClipFriendProfile?, stage: Stage) {
        self.invite = invite
        self.profile = profile
        self.stage = stage
        super.init(flow: flow, step: nil, primary: "Next")
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var name: String { invite.shortName }
    private var connected: Bool { flow.friend?.connected ?? false }
    private var places: [ClipFriendProfile.Place] { profile?.places ?? [] }
    private var circles: [ClipFriendProfile.Circle] { profile?.circles ?? [] }

    override func viewDidLoad() {
        super.viewDidLoad()
        stepLabel.text = ClipFriendTourCopy.label(name: name, stage: stage)
        skipButton.isHidden = false
        let copy = ClipFriendTourCopy.copy(name: name, stage: stage, connected: connected,
                                           visiblePlaces: places.count, circles: circles.count)
        hookLabel.attributedText = ClipTheme.hookText(copy.hook.0, copy.hook.1, size: 42)
        detailLabel.text = copy.detail
        setPrimaryTitle(stage == .map ? ClipFriendTourCopy.finishButton(name: name, isNewAccount: flow.isNewAccount) : copy.button)

        let box: UIView
        switch stage {
        case .profile: box = profilePanel()
        case .places: box = placesPanel()
        case .map: box = mapPanel()
        }
        stack.addArrangedSubview(box)
        ClipTheme.animateIn([stepLabel, hookLabel, detailLabel, box, primaryButton])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        #if DEBUG
        ClipAutopilot.shared?.ready(self)
        #endif
    }

    // MARK: - Stop 1: who they are and their circles

    private func profilePanel() -> UIView {
        let avatar = ClipFriendAvatar(side: 64)
        avatar.set(name: invite.displayName, photo: (profile?.user?.profilePicture ?? invite.profilePicture).flatMap(URL.init(string:)))
        let nameLabel = ClipTheme.label(.systemFont(ofSize: 20, weight: .bold), lines: 1)
        nameLabel.text = profile?.user?.displayName ?? invite.displayName
        let counts = ClipTheme.label(.systemFont(ofSize: 14), color: UIColor.white.withAlphaComponent(0.8), lines: 2)
        counts.text = ClipFriendTourCopy.countsLine(places: profile?.user?.placesCount ?? invite.placesCount,
                                                    circles: profile?.user?.circlesCount ?? invite.circlesCount,
                                                    followers: profile?.user?.followersCount)
        let words = UIStackView(arrangedSubviews: [nameLabel, counts])
        words.axis = .vertical
        words.spacing = 3
        let header = UIStackView(arrangedSubviews: [avatar, words])
        header.spacing = 14
        header.alignment = .center

        let content = UIStackView(arrangedSubviews: [header])
        content.axis = .vertical
        content.spacing = 10
        if let bio = profile?.user?.bio?.trimmingCharacters(in: .whitespacesAndNewlines), !bio.isEmpty {
            let bioLabel = ClipTheme.label(.italicSystemFont(ofSize: 15), color: ClipTheme.gold, lines: 3)
            bioLabel.text = "\u{201c}\(bio)\u{201d}"
            content.addArrangedSubview(bioLabel)
        }
        content.setCustomSpacing(16, after: content.arrangedSubviews.last!)
        if circles.isEmpty {
            // Never a bare panel: say what circles are and when theirs show
            content.addArrangedSubview(caption("CIRCLES"))
            let line = ClipTheme.label(.systemFont(ofSize: 15), color: UIColor.white.withAlphaComponent(0.85))
            line.text = ClipFriendTourCopy.noCirclesLine(name: name, connected: connected)
            content.addArrangedSubview(line)
        } else {
            content.addArrangedSubview(caption("\(name.uppercased())\u{2019}S CIRCLES"))
            for circle in circles.prefix(4) {
                content.addArrangedSubview(row(symbol: "circle.circle.fill", title: circle.name,
                                               detail: "\(circle.placeCount) place\(circle.placeCount == 1 ? "" : "s")"))
            }
            if circles.count > 4 {
                content.addArrangedSubview(row(symbol: "ellipsis.circle", title: "and \(circles.count - 4) more", detail: nil))
            }
        }
        return panel(content)
    }

    // MARK: - Stop 2: their places

    private func placesPanel() -> UIView {
        let content = UIStackView()
        content.axis = .vertical
        content.spacing = 12
        if places.isEmpty {
            content.addArrangedSubview(caption("WHAT YOU\u{2019}LL SEE"))
            // An example of a saved place, so the step is never a blank page
            content.addArrangedSubview(row(symbol: "mappin.circle.fill", title: "Their favorite coffee shop",
                                           detail: "With their note: \u{201c}Get the cortado, sit by the window\u{201d}"))
            let line = ClipTheme.label(.systemFont(ofSize: 15), color: UIColor.white.withAlphaComponent(0.85))
            line.text = ClipFriendTourCopy.noPlacesLine(name: name, connected: connected)
            content.addArrangedSubview(line)
            return panel(content)
        }
        content.addArrangedSubview(caption(ClipFriendTourCopy.placesCaption(name: name, shown: min(places.count, 6),
                                                                            total: profile?.placesTotal ?? places.count)))
        for place in places.prefix(6) {
            let detail = place.notes.map { "\u{201c}\($0)\u{201d}" } ?? place.circleName ?? place.address
            content.addArrangedSubview(row(symbol: Self.symbol(for: place.category), title: place.name, detail: detail,
                                           photo: place.photoUrl.flatMap(URL.init(string:))))
        }
        return panel(content)
    }

    // MARK: - Stop 3: their map

    private var pins: [ClipFriendProfile.Pin] {
        if let pins = profile?.mapPlaces, !pins.isEmpty { return pins }
        // An older server: the places it sent, where they have a spot
        return places.compactMap { place in
            place.location.map { ClipFriendProfile.Pin(id: place.id, name: place.name, category: place.category, location: $0) }
        }
    }

    private func mapPanel() -> UIView {
        let content = UIStackView()
        content.axis = .vertical
        content.spacing = 10
        content.addArrangedSubview(caption(ClipFriendTourCopy.mapCaption(name: name, pins: pins.count)))

        let map = MKMapView()
        map.translatesAutoresizingMaskIntoConstraints = false
        map.heightAnchor.constraint(equalToConstant: 260).isActive = true
        map.layer.cornerRadius = 12
        map.layer.masksToBounds = true
        map.pointOfInterestFilter = .excludingAll
        map.showsCompass = false
        map.overrideUserInterfaceStyle = .dark
        map.delegate = self
        map.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: MKMapViewDefaultAnnotationViewReuseIdentifier)
        content.addArrangedSubview(map)

        let annotations: [MKPointAnnotation] = pins.map { pin in
            let a = MKPointAnnotation()
            a.coordinate = CLLocationCoordinate2D(latitude: pin.location.lat, longitude: pin.location.lng)
            a.title = pin.name
            return a
        }
        if annotations.isEmpty {
            // Never a bare map: Charlotte, and what lands here once they share
            map.setRegion(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 35.2271, longitude: -80.8431),
                                             latitudinalMeters: 12_000, longitudinalMeters: 12_000), animated: false)
            let line = ClipTheme.label(.systemFont(ofSize: 15), color: UIColor.white.withAlphaComponent(0.85))
            line.text = ClipFriendTourCopy.noPinsLine(name: name, connected: connected)
            content.addArrangedSubview(line)
        } else {
            map.addAnnotations(annotations)
            DispatchQueue.main.async { map.showAnnotations(annotations, animated: false) }
        }
        return panel(content)
    }

    private func row(symbol: String, title: String, detail: String?, photo: URL? = nil) -> UIView {
        let thumb = UIImageView(image: UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)))
        thumb.tintColor = ClipTheme.gold
        thumb.contentMode = .center
        thumb.backgroundColor = UIColor.white.withAlphaComponent(0.1)
        thumb.layer.cornerRadius = 10
        thumb.layer.masksToBounds = true
        thumb.translatesAutoresizingMaskIntoConstraints = false
        thumb.widthAnchor.constraint(equalToConstant: 44).isActive = true
        thumb.heightAnchor.constraint(equalToConstant: 44).isActive = true
        if let photo {
            Task {
                if let (data, _) = try? await URLSession.shared.data(from: photo), let image = UIImage(data: data) {
                    await MainActor.run {
                        thumb.contentMode = .scaleAspectFill
                        thumb.image = image
                    }
                }
            }
        }
        let titleLabel = ClipTheme.label(.systemFont(ofSize: 16, weight: .semibold), lines: 1)
        titleLabel.text = title
        let words = UIStackView(arrangedSubviews: [titleLabel])
        words.axis = .vertical
        words.spacing = 2
        if let detail, !detail.isEmpty {
            let detailLabel = ClipTheme.label(.systemFont(ofSize: 13), color: UIColor.white.withAlphaComponent(0.75), lines: 2)
            detailLabel.text = detail
            words.addArrangedSubview(detailLabel)
        }
        let row = UIStackView(arrangedSubviews: [thumb, words])
        row.spacing = 12
        row.alignment = .center
        return row
    }

    private static func symbol(for category: String?) -> String {
        switch category {
        case "restaurant": return "fork.knife"
        case "cafe": return "cup.and.saucer.fill"
        case "bar": return "wineglass.fill"
        case "outdoor": return "leaf.fill"
        case "retail": return "bag.fill"
        case "hotel": return "bed.double.fill"
        case "fitness": return "figure.run"
        case "entertainment", "attraction": return "star.fill"
        default: return "mappin.circle.fill"
        }
    }

    // MARK: - Moving on

    override func primaryTapped() { advance() }

    /// Skip leaves the tour for the steps (or the app)
    override func skipTapped() {
        navigationController?.pushViewController(flow.screenAfterFriend(), animated: true)
    }

    override func nextScreen() -> UIViewController {
        switch stage {
        case .profile: return ClipFriendProfileViewController(flow: flow, invite: invite, profile: profile, stage: .places)
        case .places: return ClipFriendProfileViewController(flow: flow, invite: invite, profile: profile, stage: .map)
        case .map: return flow.screenAfterFriend()
        }
    }
}

extension ClipFriendProfileViewController: MKMapViewDelegate {
    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        let view = mapView.dequeueReusableAnnotationView(withIdentifier: MKMapViewDefaultAnnotationViewReuseIdentifier, for: annotation)
        if let marker = view as? MKMarkerAnnotationView {
            marker.markerTintColor = ClipTheme.gold
            marker.glyphImage = UIImage(systemName: "heart.fill")
            marker.clusteringIdentifier = "friend"
            marker.titleVisibility = .adaptive
        }
        return view
    }
}

/// The tour's words. Pure (the clip target has no test target; the app's
/// Logic/FriendWelcomeGuideCopy is its tested twin for the app's tour).
enum ClipFriendTourCopy {
    struct Copy {
        let hook: (String, String)
        let detail: String
        let button: String
    }

    static func label(name: String, stage: ClipFriendProfileViewController.Stage) -> String {
        let possessive = "\(name.uppercased())\u{2019}S"
        switch stage {
        case .profile: return "\(possessive) PROFILE · 1 OF 3"
        case .places: return "\(possessive) PLACES · 2 OF 3"
        case .map: return "\(possessive) MAP · 3 OF 3"
        }
    }

    static func copy(name: String, stage: ClipFriendProfileViewController.Stage, connected: Bool,
                     visiblePlaces: Int, circles: Int) -> Copy {
        switch stage {
        case .profile:
            return Copy(hook: (connected ? "You're connected." : "Request sent.", "Meet \(name)."),
                        detail: connected
                            ? "This is \(name)\u{2019}s profile. Circles are their lists of places: coffee, date night, the trails they ride. Everything they share with friends now shows on your map."
                            : "This is \(name)\u{2019}s profile. Circles are their lists of places. Once \(name) says yes, everything they share with friends shows on your map.",
                        button: "See their places")
        case .places:
            return Copy(hook: ("\(name)\u{2019}s places.", visiblePlaces > 0 ? "On your map now." : "Coming to your map."),
                        detail: "Every place \(name) saves lands on your map, with their notes. In the app, tap one to see it, save it to your own circle, or ask \(name) about it.",
                        button: "See their map")
        case .map:
            return Copy(hook: ("\(name)\u{2019}s map.", "Now yours too."),
                        detail: "Every pin is a place \(name) loves. Out and about, open FavCircles and you\u{2019}ll see which of \(name)\u{2019}s favorites are near you.",
                        button: "Next")
        }
    }

    static func finishButton(name: String, isNewAccount: Bool) -> String {
        isNewAccount ? "Now, your own map" : "Open in the app"
    }

    static func countsLine(places: Int?, circles: Int?, followers: Int?) -> String? {
        var parts: [String] = []
        if let places, places > 0 { parts.append("\(places) place\(places == 1 ? "" : "s")") }
        if let circles, circles > 0 { parts.append("\(circles) circle\(circles == 1 ? "" : "s")") }
        if let followers, followers > 0 { parts.append("\(followers) follower\(followers == 1 ? "" : "s")") }
        return parts.isEmpty ? "On FavCircles" : parts.joined(separator: " · ")
    }

    static func placesCaption(name: String, shown: Int, total: Int) -> String {
        total > shown ? "NEWEST \(shown) OF \(total)" : "\(name.uppercased())\u{2019}S FAVORITES"
    }

    static func noCirclesLine(name: String, connected: Bool) -> String {
        connected
            ? "\(name) hasn\u{2019}t shared a circle yet. When they do, it\u{2019}s on your map."
            : "\(name)\u{2019}s circles show here once they accept."
    }

    static func mapCaption(name: String, pins: Int) -> String {
        pins > 0 ? "\(pins) PIN\(pins == 1 ? "" : "S") FROM \(name.uppercased())" : "WHERE \(name.uppercased())\u{2019}S PLACES PIN"
    }

    static func noPinsLine(name: String, connected: Bool) -> String {
        connected
            ? "When \(name) shares a place with friends, its pin drops right here."
            : "Once \(name) accepts, their places pin here."
    }

    static func noPlacesLine(name: String, connected: Bool) -> String {
        connected
            ? "\(name) hasn\u{2019}t shared places with friends yet. The moment they do, they\u{2019}re on your map."
            : "Once \(name) accepts, their places land on your map like this."
    }
}
