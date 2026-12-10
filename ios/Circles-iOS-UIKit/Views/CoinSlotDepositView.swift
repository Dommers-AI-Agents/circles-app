import UIKit

/// FavCoins earned, shown plainly: one minted gold coin falls into a slot
/// and the exact amount appears under it (Wes, 2026-12-08). The same card
/// for every amount, whole or fractional. No character, no sound; one soft
/// tap as the coin lands. `PiggyBankDepositView.play(credit:)` presents it.
/// The coin stops half in the slot and the new balance shows under the
/// amount (Wes, 2026-12-10: the space above the slot read as blank once the
/// coin fell all the way through).
final class CoinSlotDepositView: UIView {

    static let width: CGFloat = 216

    private static let gold = UIColor(red: 0.96, green: 0.85, blue: 0.47, alpha: 1)
    private static let wellHeight: CGFloat = 70
    private static let coinSize: CGFloat = 52

    /// The coin falls inside this; its bottom edge is the slot's mouth, so
    /// the coin is cut off as it goes in.
    private let well: UIView = {
        let view = UIView()
        view.clipsToBounds = true
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    /// Carries the fall; `face` inside it carries the flip.
    private let coin: UIView = {
        let view = UIView()
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private let face = MintedCoinView()

    private let slot: UIView = {
        let view = UIView()
        view.backgroundColor = .black
        view.layer.cornerRadius = 4.5
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor(white: 1, alpha: 0.10).cgColor
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    /// The lip under the slot; it glints as the coin goes in
    private let lip: UIView = {
        let view = UIView()
        view.backgroundColor = UIColor(white: 1, alpha: 0.16)
        view.layer.cornerRadius = 0.5
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private let amountLabel: UILabel = {
        let label = UILabel()
        let base = UIFont.systemFont(ofSize: 21, weight: .bold)
        label.font = UIFont.monospacedDigitSystemFont(ofSize: base.pointSize, weight: .bold)
        label.textColor = CoinSlotDepositView.gold
        label.textAlignment = .center
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.7
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    /// "Balance 12.50 FavCoins": every coin the person now has
    private let balanceLabel: UILabel = {
        let label = UILabel()
        label.font = UIFont.monospacedDigitSystemFont(ofSize: 13, weight: .semibold)
        label.textColor = UIColor(white: 1, alpha: 0.62)
        label.textAlignment = .center
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.75
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    init(coins: Double, balance: Double? = nil) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        // One look in light and dark: a dark card, like a payment confirmation
        backgroundColor = UIColor(red: 0.04, green: 0.055, blue: 0.08, alpha: 1)
        layer.cornerRadius = 24
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = UIColor(white: 1, alpha: 0.12).cgColor
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.35
        layer.shadowRadius = 18
        layer.shadowOffset = CGSize(width: 0, height: 8)
        // Never blocks a tap: it floats over whatever the person does next
        isUserInteractionEnabled = false

        let amount = "+\(PiggyBankFormatting.amount(coins)) \(PiggyBankFormatting.coinUnit(coins))"
        amountLabel.text = amount
        let total = balance.map { "Balance \(PiggyBankFormatting.amount($0)) \(PiggyBankFormatting.coinUnit($0))" }
        balanceLabel.text = total
        balanceLabel.isHidden = total == nil
        isAccessibilityElement = true
        accessibilityLabel = ["\(amount) earned", total].compactMap { $0 }.joined(separator: ". ")

        face.frame = CGRect(x: 0, y: 0, width: Self.coinSize, height: Self.coinSize)
        coin.addSubview(face)
        well.addSubview(coin)
        addSubview(well)
        addSubview(slot)
        addSubview(lip)
        addSubview(amountLabel)
        addSubview(balanceLabel)

        NSLayoutConstraint.activate([
            well.topAnchor.constraint(equalTo: topAnchor, constant: 14),
            well.leadingAnchor.constraint(equalTo: leadingAnchor),
            well.trailingAnchor.constraint(equalTo: trailingAnchor),
            well.heightAnchor.constraint(equalToConstant: Self.wellHeight),

            // At rest the coin sits just above the slot
            coin.centerXAnchor.constraint(equalTo: well.centerXAnchor),
            coin.bottomAnchor.constraint(equalTo: well.bottomAnchor, constant: -8),
            coin.widthAnchor.constraint(equalToConstant: Self.coinSize),
            coin.heightAnchor.constraint(equalToConstant: Self.coinSize),

            slot.topAnchor.constraint(equalTo: well.bottomAnchor),
            slot.centerXAnchor.constraint(equalTo: centerXAnchor),
            slot.widthAnchor.constraint(equalToConstant: 124),
            slot.heightAnchor.constraint(equalToConstant: 9),

            lip.topAnchor.constraint(equalTo: slot.bottomAnchor, constant: 1),
            lip.centerXAnchor.constraint(equalTo: slot.centerXAnchor),
            lip.widthAnchor.constraint(equalTo: slot.widthAnchor, constant: -8),
            lip.heightAnchor.constraint(equalToConstant: 1),

            amountLabel.topAnchor.constraint(equalTo: slot.bottomAnchor, constant: 14),
            amountLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            amountLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),

            balanceLabel.topAnchor.constraint(equalTo: amountLabel.bottomAnchor, constant: 4),
            balanceLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            balanceLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            (balance == nil ? amountLabel.bottomAnchor : balanceLabel.bottomAnchor)
                .constraint(equalTo: bottomAnchor, constant: -18)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Plays once (~3.2s, inside `PiggyBankDepositView.totalDuration`), then
    /// calls `finished` so the presenter can take the card down. Reduce
    /// Motion keeps the drop (it's the whole point of the card: Wes,
    /// 2026-12-09, a still coin read as "no coin animation") and drops only
    /// the spinning flips.
    func play(finished: @escaping () -> Void) {
        let above = CGAffineTransform(translationX: 0, y: -(Self.wellHeight + 8))
        // Stops part way in: the slot's mouth cuts the coin below its middle
        let inside = CGAffineTransform(translationX: 0, y: 8 + Self.coinSize * 0.4)
        let reduceMotion = UIAccessibility.isReduceMotionEnabled

        alpha = 0
        amountLabel.alpha = 0
        balanceLabel.alpha = 0
        amountLabel.transform = reduceMotion ? .identity : CGAffineTransform(translationX: 0, y: 5)
        coin.transform = above

        UIView.animate(withDuration: 0.25) { self.alpha = 1 }

        // The fall: gravity (ease-in), straight down into the slot
        UIView.animate(withDuration: 0.75, delay: 0.3, options: [.curveEaseIn], animations: {
            self.coin.transform = inside
        }, completion: { _ in
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        })

        if !reduceMotion {
            // Two edge-on flips on the way down
            let flip = CAKeyframeAnimation(keyPath: "transform.scale.x")
            flip.values = [1, 0.12, 1, 0.12, 1]
            flip.keyTimes = [0, 0.2, 0.42, 0.64, 0.86]
            flip.beginTime = CACurrentMediaTime() + 0.3
            flip.duration = 0.75
            face.layer.add(flip, forKey: "flip")
        }

        // The lip glints gold as the coin goes in, then the amount settles
        UIView.animateKeyframes(withDuration: 0.7, delay: 0.95, options: []) {
            UIView.addKeyframe(withRelativeStartTime: 0, relativeDuration: 0.3) {
                self.lip.backgroundColor = Self.gold
            }
            UIView.addKeyframe(withRelativeStartTime: 0.3, relativeDuration: 0.7) {
                self.lip.backgroundColor = UIColor(white: 1, alpha: 0.16)
            }
        }
        UIView.animate(withDuration: 0.3, delay: 1.0, options: [.curveEaseOut]) {
            self.amountLabel.alpha = 1
            self.amountLabel.transform = .identity
        }
        UIView.animate(withDuration: 0.3, delay: 1.35, options: [.curveEaseOut]) {
            self.balanceLabel.alpha = 1
        }

        UIView.animate(withDuration: 0.35, delay: 2.8, options: [.curveEaseIn], animations: {
            self.alpha = 0
        }, completion: { _ in finished() })
    }
}

/// A struck gold coin with the FavCoin "F". Drawn, so it stays crisp at any
/// size and needs no asset.
private final class MintedCoinView: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        let disc = bounds.insetBy(dx: 1, dy: 1)
        let highlight = UIColor(red: 0.98, green: 0.88, blue: 0.52, alpha: 1)
        let gold = UIColor(red: 0.85, green: 0.65, blue: 0.13, alpha: 1)
        let shade = UIColor(red: 0.62, green: 0.44, blue: 0.04, alpha: 1)
        let struck = UIColor(red: 0.40, green: 0.27, blue: 0.0, alpha: 1)

        // The face: light from the upper left
        context.saveGState()
        context.addEllipse(in: disc)
        context.clip()
        if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                                     colors: [highlight.cgColor, gold.cgColor, shade.cgColor] as CFArray,
                                     locations: [0, 0.55, 1]) {
            context.drawRadialGradient(gradient,
                                       startCenter: CGPoint(x: disc.minX + disc.width * 0.32, y: disc.minY + disc.height * 0.28),
                                       startRadius: 0,
                                       endCenter: CGPoint(x: disc.midX, y: disc.midY),
                                       endRadius: disc.width * 0.64,
                                       options: [.drawsAfterEndLocation])
        }
        context.restoreGState()

        // The rim, and the raised ring inside it
        context.setStrokeColor(UIColor(white: 1, alpha: 0.4).cgColor)
        context.setLineWidth(1)
        context.strokeEllipse(in: disc)
        context.setStrokeColor(struck.withAlphaComponent(0.45).cgColor)
        context.setLineWidth(1.5)
        context.strokeEllipse(in: disc.insetBy(dx: disc.width * 0.12, dy: disc.height * 0.12))

        // The mark
        let font = UIFont.systemFont(ofSize: disc.width * 0.46, weight: .heavy)
        let mark = NSAttributedString(string: "F", attributes: [.font: font, .foregroundColor: struck])
        let size = mark.size()
        mark.draw(at: CGPoint(x: disc.midX - size.width / 2, y: disc.midY - size.height / 2))
    }
}
