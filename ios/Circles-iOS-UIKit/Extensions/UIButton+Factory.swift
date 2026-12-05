import UIKit

// MARK: - UIButton Factory Extension
// Eliminates redundant button configuration code throughout the app

extension UIButton {
    
    // MARK: - Primary Button Styles
    
    /// Creates a primary action button (filled background)
    static func primaryButton(title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = Constants.Colors.primary
        button.layer.cornerRadius = 6
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        button.enableTapFeedback()
        return button
    }
    
    /// Creates a secondary action button (outlined)
    static func secondaryButton(title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(Constants.Colors.primary, for: .normal)
        button.backgroundColor = .clear
        button.layer.cornerRadius = 6
        button.layer.borderWidth = 1
        button.layer.borderColor = Constants.Colors.primary.cgColor
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        button.enableTapFeedback()
        return button
    }
    
    /// Creates a danger/destructive button
    static func dangerButton(title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = Constants.Colors.danger
        button.layer.cornerRadius = 6
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        button.enableTapFeedback()
        return button
    }
    
    // MARK: - Social Login Buttons
    
    /// Creates a social login button with icon
    static func socialButton(title: String, icon: String, backgroundColor: UIColor) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = backgroundColor
        button.layer.cornerRadius = 25
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .medium)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        
        // Add icon - try named asset first, fallback to system symbol
        if let image = UIImage(named: icon)?.withRenderingMode(.alwaysOriginal) {
            button.setImage(image, for: .normal)
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -8, bottom: 0, right: 8)
        } else if let systemImage = UIImage(systemName: icon) {
            button.setImage(systemImage, for: .normal)
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -8, bottom: 0, right: 8)
        }
        
        button.enableTapFeedback()
        return button
    }
    
    /// Creates a Google Sign In button
    static func googleSignInButton() -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle("Sign in with Google", for: .normal)
        button.setTitleColor(.black, for: .normal)
        button.backgroundColor = .white
        button.layer.cornerRadius = 8
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor.systemGray4.cgColor
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .medium)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        
        // Add Google icon
        if let systemImage = UIImage(systemName: "globe") {
            button.setImage(systemImage, for: .normal)
            button.tintColor = .black
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -8, bottom: 0, right: 8)
        }
        
        button.enableTapFeedback()
        return button
    }
    
    /// Creates a Facebook Sign In button  
    static func facebookSignInButton() -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle("Sign in with Facebook", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor(red: 0.231, green: 0.349, blue: 0.596, alpha: 1.0)
        button.layer.cornerRadius = 8
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .medium)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        
        // Add Facebook icon
        if let systemImage = UIImage(systemName: "person.2.circle") {
            button.setImage(systemImage, for: .normal)
            button.tintColor = .white
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -8, bottom: 0, right: 8)
        }
        
        button.enableTapFeedback()
        return button
    }
    
    /// Creates an Apple Sign In button
    static func appleSignInButton() -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle("Sign in with Apple", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = .black
        button.layer.cornerRadius = 8
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .medium)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: 50).isActive = true
        
        // Add Apple icon
        if let systemImage = UIImage(systemName: "applelogo") {
            button.setImage(systemImage, for: .normal)
            button.tintColor = .white
            button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -8, bottom: 0, right: 8)
        }
        
        button.enableTapFeedback()
        return button
    }
    
    // MARK: - Small Action Buttons
    
    /// Creates a small action button (e.g., for profile actions)
    static func smallActionButton(title: String, style: FactoryButtonStyle = .primary) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.layer.cornerRadius = 6
        button.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        
        switch style {
        case .primary:
            button.setTitleColor(.white, for: .normal)
            button.backgroundColor = Constants.Colors.primary
        case .secondary:
            button.setTitleColor(Constants.Colors.primary, for: .normal)
            button.backgroundColor = .clear
            button.layer.borderWidth = 1
            button.layer.borderColor = Constants.Colors.primary.cgColor
        case .danger:
            button.setTitleColor(.white, for: .normal)
            button.backgroundColor = Constants.Colors.danger
        case .disabled:
            button.setTitleColor(.label, for: .normal)
            button.backgroundColor = .systemGray5
            button.isEnabled = false
        case .following:
            button.setTitleColor(.systemGray, for: .normal)
            button.backgroundColor = .systemGray5
            button.layer.borderWidth = 0
        }
        
        button.enableTapFeedback()
        return button
    }
    
    /// Creates an icon button
    /// A clear button laid over a view that should open something on tap
    /// (a menu on the circle page's privacy chip). The view underneath draws.
    static func overlayButton() -> UIButton {
        let button = UIButton(type: .custom)
        button.backgroundColor = .clear
        button.translatesAutoresizingMaskIntoConstraints = false
        button.enableTapFeedback()
        return button
    }

    static func iconButton(systemName: String, pointSize: CGFloat = 20) -> UIButton {
        let button = UIButton(type: .system)
        let config = UIImage.SymbolConfiguration(pointSize: pointSize, weight: .medium)
        button.setImage(UIImage(systemName: systemName, withConfiguration: config), for: .normal)
        button.tintColor = Constants.Colors.label
        button.translatesAutoresizingMaskIntoConstraints = false
        button.enableTapFeedback()
        return button
    }

    /// A white symbol on a frosted circle, for controls sitting on a colored
    /// hero (Add Place's close and photos buttons, 2026-11-09). 40 pt.
    static func glassCircleButton(systemName: String, accessibilityLabel: String) -> UIButton {
        let button = UIButton(type: .system)
        let config = UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
        button.setImage(UIImage(systemName: systemName, withConfiguration: config), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.white.withAlphaComponent(0.22)
        button.layer.cornerRadius = 20
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor.white.withAlphaComponent(0.35).cgColor
        button.accessibilityLabel = accessibilityLabel
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(equalToConstant: 40),
            button.heightAnchor.constraint(equalToConstant: 40)
        ])
        button.enableTapFeedback()
        return button
    }

    /// A round white control floating on a map (expand, zoom to me): blue
    /// symbol, soft shadow. The owner sizes it (30 pt on the circle map).
    static func mapControlButton(systemName: String, cornerRadius: CGFloat = 15) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: systemName), for: .normal)
        button.tintColor = .systemBlue
        button.backgroundColor = .white
        button.layer.cornerRadius = cornerRadius
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = 0.2
        button.layer.shadowOffset = CGSize(width: 0, height: 2)
        button.layer.shadowRadius = 4
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }
    
    /// A small symbol + text status in the navigation bar (the home header's
    /// "☀️ 72°"); the owner sets the image and title as they change.
    static func navStatusButton() -> UIButton {
        var config = UIButton.Configuration.plain()
        config.imagePadding = 4
        config.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 6, bottom: 4, trailing: 6)
        config.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 15, weight: .medium)
            .applying(UIImage.SymbolConfiguration.preferringMulticolor())
        config.baseForegroundColor = Constants.Colors.label
        let button = UIButton(configuration: config)
        button.enableTapFeedback()
        return button
    }

    // MARK: - Pills, rows and fields (Sept 2026)

    /// A compact selectable pill (rating 0–10, chips). Unselected look; the
    /// owner flips background/title colour on selection.
    static func pillButton(title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        button.setTitleColor(Constants.Colors.label, for: .normal)
        button.backgroundColor = Constants.Colors.secondaryBackground
        button.layer.cornerRadius = 8
        return button
    }

    /// A rounded icon + title button for a floating card: filled brand blue
    /// for the main action, tinted gray for the other (the map place card).
    static func capsuleButton(title: String, systemName: String, filled: Bool) -> UIButton {
        var config = filled ? UIButton.Configuration.filled() : UIButton.Configuration.gray()
        config.title = title
        config.image = UIImage(systemName: systemName,
                               withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .bold))
        config.imagePadding = 6
        config.cornerStyle = .capsule
        config.baseBackgroundColor = filled ? Constants.Colors.primary : nil
        config.baseForegroundColor = filled ? .white : Constants.Colors.label
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var outgoing = incoming
            outgoing.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
            return outgoing
        }
        config.contentInsets = NSDirectionalEdgeInsets(top: 11, leading: 14, bottom: 11, trailing: 14)
        let button = UIButton(configuration: config)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    /// Icon + short title on a tinted card: the Directions / Website / Call /
    /// Check In row on the place page.
    static func rowButton(title: String, systemName: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: systemName), for: .normal)
        button.setTitle(" \(title)", for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.8
        button.tintColor = Constants.Colors.primary
        button.setTitleColor(Constants.Colors.primary, for: .normal)
        button.backgroundColor = Constants.Colors.secondaryBackground
        button.layer.cornerRadius = 10
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    /// Looks like a text field, acts like a button: a row that opens a picker
    /// and shows the current choice as its title.
    static func fieldButton() -> UIButton {
        let button = UIButton(type: .system)
        button.contentHorizontalAlignment = .leading
        button.titleLabel?.font = UIFont.systemFont(ofSize: 16)
        button.setTitleColor(Constants.Colors.label, for: .normal)
        button.backgroundColor = Constants.Colors.secondaryBackground
        button.layer.cornerRadius = 12
        button.contentEdgeInsets = UIEdgeInsets(top: 14, left: 16, bottom: 14, right: 16)
        return button
    }

    /// A bordered field whose primary action is a pull-down menu (privacy
    /// picker). Set `menu` on it.
    static func menuFieldButton() -> UIButton {
        let button = UIButton(type: .system)
        var config = UIButton.Configuration.bordered()
        config.baseForegroundColor = Constants.Colors.primary
        config.cornerStyle = .medium
        config.titleAlignment = .leading
        button.configuration = config
        button.contentHorizontalAlignment = .leading
        button.showsMenuAsPrimaryAction = true
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    /// A tappable card: a tinted icon tile, a title with a line under it, and
    /// a chevron ("Add places from your photos" on Add Place).
    /// One tile of a place page's action bar (2026-12-04): a symbol over a
    /// short title and an optional line under it. Style it with `styleActionTile`.
    static func actionTile() -> UIButton {
        var config = UIButton.Configuration.filled()
        config.cornerStyle = .large
        config.imagePlacement = .top
        config.imagePadding = 5
        config.titleAlignment = .center
        config.titlePadding = 1
        config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 2, bottom: 9, trailing: 2)
        config.preferredSymbolConfigurationForImage = UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold)
        let button = UIButton(configuration: config)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    /// Colors and words for an action tile: `background`/`foreground` per tile style
    func styleActionTile(symbol: String, title: String, subtitle: String?, background: UIColor, foreground: UIColor) {
        guard var config = configuration else { return }
        config.image = UIImage(systemName: symbol)
        config.baseBackgroundColor = background
        config.baseForegroundColor = foreground
        config.attributedTitle = AttributedString(title, attributes: AttributeContainer([
            .font: UIFont.systemFont(ofSize: 13, weight: .bold)
        ]))
        config.attributedSubtitle = subtitle.map {
            AttributedString($0, attributes: AttributeContainer([
                .font: UIFont.systemFont(ofSize: 11, weight: .semibold),
                .foregroundColor: foreground.withAlphaComponent(0.8)
            ]))
        }
        configuration = config
        accessibilityLabel = [title, subtitle].compactMap { $0 }.joined(separator: ", ")
    }

    static func cardButton(title: String, subtitle: String, systemName: String) -> UIButton {
        var config = UIButton.Configuration.filled()
        config.baseBackgroundColor = Constants.Colors.secondaryBackground
        config.baseForegroundColor = Constants.Colors.label
        config.cornerStyle = .large
        config.title = title
        config.subtitle = subtitle
        config.titleAlignment = .leading
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
            return attributes
        }
        config.subtitleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = UIFont.systemFont(ofSize: 13)
            attributes.foregroundColor = Constants.Colors.secondaryLabel
            return attributes
        }
        config.titlePadding = 2
        config.image = iconTile(systemName: systemName)
        config.imagePadding = 12
        config.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 36)
        let button = UIButton(configuration: config)
        button.contentHorizontalAlignment = .leading
        let chevron = UIImageView(image: UIImage(systemName: "chevron.right",
                                                 withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)))
        chevron.tintColor = Constants.Colors.secondaryLabel
        chevron.isUserInteractionEnabled = false
        chevron.translatesAutoresizingMaskIntoConstraints = false
        button.addSubview(chevron)
        NSLayoutConstraint.activate([
            chevron.trailingAnchor.constraint(equalTo: button.trailingAnchor, constant: -14),
            chevron.centerYAnchor.constraint(equalTo: button.centerYAnchor)
        ])
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    /// A white symbol on a rounded brand-color tile, drawn once to pixels.
    private static func iconTile(systemName: String, side: CGFloat = 40) -> UIImage? {
        guard let symbol = UIImage(systemName: systemName,
                                   withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold))?
            .withTintColor(.white, renderingMode: .alwaysOriginal) else { return nil }
        let size = CGSize(width: side, height: side)
        return UIGraphicsImageRenderer(size: size).image { _ in
            Constants.Colors.primary.setFill()
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 10).fill()
            symbol.draw(at: CGPoint(x: (side - symbol.size.width) / 2, y: (side - symbol.size.height) / 2))
        }.withRenderingMode(.alwaysOriginal)
    }

    /// A person's photo, name and a line under it, with a chevron: tap to open
    /// their profile (the circle page's owner row, 2026-11-08). Set the photo
    /// later with `setProfileLinkPhoto(_:)`.
    static func profileLinkButton(name: String, subtitle: String) -> UIButton {
        var config = UIButton.Configuration.plain()
        config.title = name
        config.subtitle = subtitle
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var a = attributes
            a.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .semibold)
            a.foregroundColor = Constants.Colors.label
            return a
        }
        config.subtitleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var a = attributes
            a.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
            a.foregroundColor = Constants.Colors.secondaryLabel
            return a
        }
        config.image = roundedPhoto(UIImage(systemName: "person.crop.circle.fill")?
            .withTintColor(Constants.Colors.secondaryLabel, renderingMode: .alwaysOriginal))
        config.imagePadding = 10
        config.titlePadding = 2
        config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0)
        let button = UIButton(configuration: config)
        button.contentHorizontalAlignment = .leading
        let chevron = UIImageView(image: UIImage(systemName: "chevron.right",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)))
        chevron.tintColor = Constants.Colors.tertiaryLabel
        chevron.translatesAutoresizingMaskIntoConstraints = false
        chevron.isUserInteractionEnabled = false
        button.addSubview(chevron)
        NSLayoutConstraint.activate([
            chevron.trailingAnchor.constraint(equalTo: button.trailingAnchor),
            chevron.centerYAnchor.constraint(equalTo: button.centerYAnchor)
        ])
        button.accessibilityHint = "Opens their profile"
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    /// The profile link's photo, cropped to a 32 pt circle
    func setProfileLinkPhoto(_ image: UIImage?) {
        guard let image, var config = configuration else { return }
        config.image = UIButton.roundedPhoto(image)
        configuration = config
    }

    fileprivate static func roundedPhoto(_ image: UIImage?, side: CGFloat = 32) -> UIImage? {
        guard let image else { return nil }
        let size = CGSize(width: side, height: side)
        return UIGraphicsImageRenderer(size: size).image { _ in
            UIBezierPath(ovalIn: CGRect(origin: .zero, size: size)).addClip()
            let scale = max(side / image.size.width, side / image.size.height)
            let drawn = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            image.draw(in: CGRect(x: (side - drawn.width) / 2, y: (side - drawn.height) / 2,
                                  width: drawn.width, height: drawn.height))
        }.withRenderingMode(.alwaysOriginal)
    }

    /// Small secondary-coloured text under a field ("Edit list").
    static func captionLinkButton() -> UIButton {
        let button = UIButton(type: .system)
        button.titleLabel?.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
        button.contentHorizontalAlignment = .leading
        button.setTitleColor(Constants.Colors.secondaryLabel, for: .normal)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }

    // MARK: - Button Style Enum
    
    enum FactoryButtonStyle {
        case primary
        case secondary
        case danger
        case disabled
        case following
    }
    
    // MARK: - Convenience Methods
    
    private enum TapFeedbackKeys {
        static var savedTitle = "fc.button.savedTitle"
    }

    /// Updates button to loading state. Captures and restores its own title so
    /// callers don't have to (the previous version left the title cleared).
    func setLoading(_ isLoading: Bool) {
        self.isEnabled = !isLoading
        self.alpha = isLoading ? 0.6 : 1.0

        if isLoading {
            guard viewWithTag(999) == nil else { return } // already loading
            objc_setAssociatedObject(self, &TapFeedbackKeys.savedTitle, currentTitle, .OBJC_ASSOCIATION_RETAIN)

            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.translatesAutoresizingMaskIntoConstraints = false
            spinner.startAnimating()
            spinner.color = self.titleColor(for: .normal)
            spinner.tag = 999 // Tag for removal

            self.addSubview(spinner)
            NSLayoutConstraint.activate([
                spinner.centerXAnchor.constraint(equalTo: self.centerXAnchor),
                spinner.centerYAnchor.constraint(equalTo: self.centerYAnchor)
            ])

            self.setTitle("", for: .normal)
        } else {
            self.viewWithTag(999)?.removeFromSuperview()
            if let saved = objc_getAssociatedObject(self, &TapFeedbackKeys.savedTitle) as? String {
                self.setTitle(saved, for: .normal)
                objc_setAssociatedObject(self, &TapFeedbackKeys.savedTitle, nil, .OBJC_ASSOCIATION_RETAIN)
            }
        }
    }

    /// Adds instant tap feedback — a light haptic and a brief press dip — so a
    /// tap always registers visibly/physically even before a slow action (a
    /// network call, or the photo picker warming up) follows through. Called
    /// automatically by the factory methods; call it manually on non-factory
    /// buttons to opt in.
    func enableTapFeedback() {
        addTarget(self, action: #selector(_fcTapFeedbackDown), for: [.touchDown, .touchDragEnter])
        addTarget(self, action: #selector(_fcTapFeedbackUp), for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
    }

    @objc private func _fcTapFeedbackDown() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        UIView.animate(withDuration: 0.06, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.transform = CGAffineTransform(scaleX: 0.96, y: 0.96)
        }
    }

    @objc private func _fcTapFeedbackUp() {
        UIView.animate(withDuration: 0.12, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.transform = .identity
        }
    }
    
    /// Updates button style
    func setStyle(_ style: FactoryButtonStyle) {
        switch style {
        case .primary:
            self.setTitleColor(.white, for: .normal)
            self.backgroundColor = Constants.Colors.primary
            self.layer.borderWidth = 0
        case .secondary:
            self.setTitleColor(Constants.Colors.primary, for: .normal)
            self.backgroundColor = .clear
            self.layer.borderWidth = 1
            self.layer.borderColor = Constants.Colors.primary.cgColor
        case .danger:
            self.setTitleColor(.white, for: .normal)
            self.backgroundColor = Constants.Colors.danger
            self.layer.borderWidth = 0
        case .disabled:
            self.setTitleColor(.label, for: .normal)
            self.backgroundColor = .systemGray5
            self.layer.borderWidth = 0
            self.isEnabled = false
        case .following:
            self.setTitleColor(.systemGray, for: .normal)
            self.backgroundColor = .systemGray5
            self.layer.borderWidth = 0
        }
    }
}

// Example usage:
// Instead of:
// let button = UIButton(type: .system)
// button.setTitle("Sign In", for: .normal)
// button.setTitleColor(.white, for: .normal)
// button.backgroundColor = Constants.Colors.primary
// button.layer.cornerRadius = 6
// button.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
// button.translatesAutoresizingMaskIntoConstraints = false
//
// Now you can write:
// let button = UIButton.primaryButton(title: "Sign In")