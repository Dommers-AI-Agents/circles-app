import UIKit
import AVFoundation

/// The moment FavCoins are earned: a window-level card, centered on screen
/// (~3s, non-blocking, survives navigation). `play(credit:)` is the one
/// entry point for every earn.
///
/// Two looks. The current one is `CoinSlotDepositView`: one gold coin drops
/// into a slot (Wes, 2026-12-08: the leprechaun read as tacky; coins should
/// feel like real money). This class draws the earlier one, kept as the way
/// back (`CoinDepositPreference` off): a coin into the piggy bank for whole
/// coins, the dancing leprechaun for fractions.
final class PiggyBankDepositView: UIView {

    private static var activeView: UIView?

    // Fractional ("nickel") deposits play the dancing-leprechaun clip
    // (HEVC-with-alpha, composited over the card) instead of the coin drop.
    private var leprechaunPlayer: AVPlayer?
    private var leprechaunLayer: AVPlayerLayer?
    private var isLeprechaunMode = false

    /// How long the celebration owns the screen. Anything else that wants to
    /// pop (milestone celebrations) should wait this long when play() returns
    /// true — the two firing together buried the coin drop.
    static let totalDuration: TimeInterval = 3.4

    /// Plays the deposit animation for a successful credit. Safe to call with
    /// anything — plays only when coins were actually credited. Returns
    /// whether an animation will play, so callers can sequence after it.
    @discardableResult
    static func play(credit: PiggyBankCredit?) -> Bool {
        guard let credit = credit, credit.credited, let coins = credit.coins, coins > 0 else { return false }
        // The first run already celebrates its saves: the coins are credited,
        // the coin drop waits (Wes, 2026-11-01: "too much in the new user flow")
        if OnboardingManager.shared.isFirstSessionFlowActive { return false }
        DispatchQueue.main.async { show(coins: coins, balance: credit.balance) }
        return true
    }

    private static func show(coins: Double, balance: Double?) {
        guard let window = UIApplication.shared.connectedScenes
            .compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else { return }

        // One at a time — a rapid second earn replaces the first.
        activeView?.removeFromSuperview()

        if CoinDepositPreference.isOn {
            let view = CoinSlotDepositView(coins: coins, balance: balance)
            activeView = view
            window.addSubview(view)
            NSLayoutConstraint.activate([
                view.centerXAnchor.constraint(equalTo: window.centerXAnchor),
                view.centerYAnchor.constraint(equalTo: window.centerYAnchor),
                view.widthAnchor.constraint(equalToConstant: CoinSlotDepositView.width)
            ])
            // Placed before the drop starts, so the fall isn't folded into the first layout
            window.layoutIfNeeded()
            view.play { [weak view] in
                view?.removeFromSuperview()
                if activeView === view { activeView = nil }
            }
            return
        }

        let view = PiggyBankDepositView(coins: coins)
        activeView = view
        window.addSubview(view)
        NSLayoutConstraint.activate([
            view.centerXAnchor.constraint(equalTo: window.centerXAnchor),
            view.centerYAnchor.constraint(equalTo: window.centerYAnchor),
            view.widthAnchor.constraint(equalToConstant: 240)
        ])
        view.animateIn()
    }

    private let piggyLabel: UILabel = {
        let label = UILabel()
        label.text = "🐷"
        label.font = .systemFont(ofSize: 88)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let coinLabel: UILabel = {
        let label = UILabel()
        label.text = "🪙"
        label.font = .systemFont(ofSize: 44)
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let amountLabel: UILabel = {
        let label = UILabel()
        label.font = .systemFont(ofSize: 26, weight: .heavy)
        label.textColor = Constants.Colors.primary
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private init(coins: Double) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = Constants.Colors.background
        layer.cornerRadius = 28
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.25
        layer.shadowRadius = 18
        layer.shadowOffset = CGSize(width: 0, height: 8)
        // Never blocks a tap — the celebration floats over whatever the user
        // is doing next.
        isUserInteractionEnabled = false

        amountLabel.text = "+\(PiggyBankFormatting.amount(coins)) \(PiggyBankFormatting.coinUnit(coins))"
        // Fractional earns are "nickels": a smaller silver coin and a silver
        // amount, so pocket change reads differently from a full gold coin.
        // (The dancing-leprechaun sprite drops into this same slot in Phase C.)
        if coins < 1 {
            coinLabel.text = "⚪️"
            coinLabel.font = .systemFont(ofSize: 34)
            amountLabel.textColor = .systemGray
            if let url = Bundle.main.url(forResource: "LeprechaunDeposit", withExtension: "mov") {
                isLeprechaunMode = true
                piggyLabel.alpha = 0
                coinLabel.alpha = 0
                let player = AVPlayer(url: url)
                player.isMuted = true
                let layer = AVPlayerLayer(player: player)
                layer.videoGravity = .resizeAspect
                layer.pixelBufferAttributes = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
                self.layer.addSublayer(layer)
                leprechaunPlayer = player
                leprechaunLayer = layer
            }
        }
        addSubview(piggyLabel)
        addSubview(amountLabel)
        addSubview(coinLabel)

        NSLayoutConstraint.activate([
            // Room above the piggy for the coin's drop arc
            piggyLabel.topAnchor.constraint(equalTo: topAnchor, constant: 56),
            piggyLabel.centerXAnchor.constraint(equalTo: centerXAnchor),

            amountLabel.topAnchor.constraint(equalTo: piggyLabel.bottomAnchor, constant: 10),
            amountLabel.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            amountLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            amountLabel.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -22),

            // Coin starts high above the piggy, falls "into" it
            coinLabel.centerXAnchor.constraint(equalTo: piggyLabel.centerXAnchor),
            coinLabel.centerYAnchor.constraint(equalTo: piggyLabel.topAnchor, constant: -18)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        // 4:3 clip pinned to the card's top, full width
        leprechaunLayer?.frame = CGRect(x: 8, y: 6, width: bounds.width - 16, height: (bounds.width - 16) * 0.75)
    }

    private func animateIn() {
        alpha = 0
        transform = CGAffineTransform(scaleX: 0.7, y: 0.7)
        coinLabel.alpha = 0
        amountLabel.alpha = 0
        amountLabel.transform = CGAffineTransform(scaleX: 0.6, y: 0.6)

        // Card pops in
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.7,
                       initialSpringVelocity: 0.5, options: [], animations: {
            self.alpha = 1
            self.transform = .identity
        })

        if isLeprechaunMode {
            // The clip is muted, but playing it still claims the audio session
            // and would stop whatever the person is listening to. Ambient
            // mixes, so the music keeps going.
            AudioSessionManager.shared.allowSilentDecoration()
            leprechaunPlayer?.play()
            UIView.animate(withDuration: 0.4, delay: 2.7, usingSpringWithDamping: 0.6,
                           initialSpringVelocity: 0.6, options: [], animations: {
                self.amountLabel.alpha = 1
                self.amountLabel.transform = .identity
            })
            UIView.animate(withDuration: 0.45, delay: 3.8, options: [.curveEaseIn], animations: {
                self.alpha = 0
                self.transform = CGAffineTransform(translationX: 0, y: -24).scaledBy(x: 0.9, y: 0.9)
            }, completion: { _ in
                self.removeFromSuperview()
                if PiggyBankDepositView.activeView === self { PiggyBankDepositView.activeView = nil }
            })
            return
        }

        // Coin drop: appear high, fall into the piggy, vanish behind it
        UIView.animateKeyframes(withDuration: 1.1, delay: 0.3, options: []) {
            UIView.addKeyframe(withRelativeStartTime: 0, relativeDuration: 0.25) {
                self.coinLabel.alpha = 1
            }
            UIView.addKeyframe(withRelativeStartTime: 0.3, relativeDuration: 0.7) {
                self.coinLabel.transform = CGAffineTransform(translationX: 0, y: 64)
                    .scaledBy(x: 0.45, y: 0.45)
                self.coinLabel.alpha = 0
            }
        }

        // Piggy bounces on receipt
        UIView.animateKeyframes(withDuration: 0.5, delay: 1.25, options: []) {
            UIView.addKeyframe(withRelativeStartTime: 0, relativeDuration: 0.4) {
                self.piggyLabel.transform = CGAffineTransform(scaleX: 1.22, y: 1.22)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.4, relativeDuration: 0.6) {
                self.piggyLabel.transform = .identity
            }
        }

        // "+N FavCoins" pops as the piggy bounces
        UIView.animate(withDuration: 0.4, delay: 1.3, usingSpringWithDamping: 0.6,
                       initialSpringVelocity: 0.6, options: [], animations: {
            self.amountLabel.alpha = 1
            self.amountLabel.transform = .identity
        })

        // Linger, then float away (~3.2s total on screen)
        UIView.animate(withDuration: 0.45, delay: 2.75, options: [.curveEaseIn], animations: {
            self.alpha = 0
            self.transform = CGAffineTransform(translationX: 0, y: -24).scaledBy(x: 0.9, y: 0.9)
        }, completion: { _ in
            self.removeFromSuperview()
            if PiggyBankDepositView.activeView === self { PiggyBankDepositView.activeView = nil }
        })
    }
}
