import UIKit

/// Past months (Wes, 2026-12-18: "tap on my activity dashboard to see more
/// monthly history"). Opened from the month card in Profile › Activity: a
/// year of bars for one number (check-ins, places, moments or postcards),
/// then every month as its own card, newest first.
final class ActivityMonthHistoryViewController: BaseViewController {

    private var months: [OwnActivityMonth] = []
    private var metric: ActivityMonthHistory.Metric = .checkins

    override var loadsDataOnViewDidLoad: Bool { true }
    override var showsLoadingIndicator: Bool { true }

    private let scrollView = UIScrollView()
    private let stack = UIStackView()
    private let chartCard = UIView()
    private let chart = MonthBarsView()
    private let busiestLabel = UILabel()
    private lazy var metricControl: UISegmentedControl = {
        let control = UISegmentedControl(items: ActivityMonthHistory.Metric.allCases.map(\.title))
        control.selectedSegmentIndex = 0
        control.addTarget(self, action: #selector(metricChanged), for: .valueChanged)
        control.accessibilityLabel = "What the chart counts"
        return control
    }()
    private let monthsStack = UIStackView()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Past months"
        view.backgroundColor = Constants.Colors.background
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        view.addSubview(scrollView)
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(stack)

        chartCard.backgroundColor = Self.navy
        chartCard.layer.cornerRadius = 14
        chartCard.layer.cornerCurve = .continuous
        busiestLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        busiestLabel.textColor = UIColor.white.withAlphaComponent(0.8)
        busiestLabel.numberOfLines = 0
        let chartStack = UIStackView(arrangedSubviews: [busiestLabel, chart])
        chartStack.axis = .vertical
        chartStack.spacing = 12
        chartStack.translatesAutoresizingMaskIntoConstraints = false
        chartCard.addSubview(chartStack)
        chart.translatesAutoresizingMaskIntoConstraints = false

        monthsStack.axis = .vertical
        monthsStack.spacing = 12

        [metricControl, chartCard, monthsStack].forEach { stack.addArrangedSubview($0) }
        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -32),
            stack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: Constants.Spacing.medium),
            stack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -Constants.Spacing.medium),
            chartStack.topAnchor.constraint(equalTo: chartCard.topAnchor, constant: 14),
            chartStack.bottomAnchor.constraint(equalTo: chartCard.bottomAnchor, constant: -12),
            chartStack.leadingAnchor.constraint(equalTo: chartCard.leadingAnchor, constant: 14),
            chartStack.trailingAnchor.constraint(equalTo: chartCard.trailingAnchor, constant: -14),
            chart.heightAnchor.constraint(equalToConstant: 150)
        ])
        stack.isHidden = true
    }

    override func loadData(completion: (() -> Void)? = nil) {
        ProfileActivityService.shared.fetchHistory(months: 12) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let months):
                self.months = months
                self.stack.isHidden = false
                self.render()
            case .failure(let error):
                self.showError(error)
            }
            completion?()
        }
    }

    @objc private func metricChanged() {
        metric = ActivityMonthHistory.Metric.allCases[metricControl.selectedSegmentIndex]
        renderChart()
    }

    private func render() {
        renderChart()
        monthsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for month in months { monthsStack.addArrangedSubview(MonthCardView(month: month)) }
    }

    private func renderChart() {
        let bars = ActivityMonthHistory.bars(months, metric: metric)
        chart.bars = bars
        busiestLabel.text = ActivityMonthHistory.busiest(months, metric: metric) ?? "No \(metric.title.lowercased()) in the last year yet"
        chart.accessibilityLabel = "\(metric.title) by month: " + bars.map { "\(ProfileActivityTimeline.monthName($0.month)) \($0.value)" }.joined(separator: ", ")
    }

    static let navy = UIColor(red: 0.06, green: 0.11, blue: 0.18, alpha: 1)
}

/// A year of bars, oldest left, the value over each bar that has one.
private final class MonthBarsView: UIView {
    var bars: [ActivityMonthHistory.Bar] = [] { didSet { setNeedsLayout(); rebuild() } }
    private var columns: [(bar: UIView, value: UILabel, label: UILabel, height: NSLayoutConstraint)] = []
    private let row = UIStackView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isAccessibilityElement = true
        row.axis = .horizontal
        row.distribution = .fillEqually
        row.alignment = .fill
        row.spacing = 6
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: topAnchor),
            row.bottomAnchor.constraint(equalTo: bottomAnchor),
            row.leadingAnchor.constraint(equalTo: leadingAnchor),
            row.trailingAnchor.constraint(equalTo: trailingAnchor)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private func rebuild() {
        if columns.count != bars.count {
            row.arrangedSubviews.forEach { $0.removeFromSuperview() }
            columns = bars.map { _ in
                let column = UIView()
                let bar = UIView()
                bar.backgroundColor = Constants.Colors.accent
                bar.layer.cornerRadius = 4
                bar.translatesAutoresizingMaskIntoConstraints = false
                let value = UILabel()
                value.font = .systemFont(ofSize: 10, weight: .semibold)
                value.textColor = .white
                value.textAlignment = .center
                value.translatesAutoresizingMaskIntoConstraints = false
                let label = UILabel()
                label.font = .systemFont(ofSize: 11, weight: .medium)
                label.textColor = UIColor.white.withAlphaComponent(0.65)
                label.textAlignment = .center
                label.translatesAutoresizingMaskIntoConstraints = false
                [bar, value, label].forEach { column.addSubview($0) }
                let height = bar.heightAnchor.constraint(equalToConstant: 2)
                NSLayoutConstraint.activate([
                    label.bottomAnchor.constraint(equalTo: column.bottomAnchor),
                    label.leadingAnchor.constraint(equalTo: column.leadingAnchor),
                    label.trailingAnchor.constraint(equalTo: column.trailingAnchor),
                    bar.bottomAnchor.constraint(equalTo: label.topAnchor, constant: -4),
                    bar.leadingAnchor.constraint(equalTo: column.leadingAnchor, constant: 2),
                    bar.trailingAnchor.constraint(equalTo: column.trailingAnchor, constant: -2),
                    height,
                    value.bottomAnchor.constraint(equalTo: bar.topAnchor, constant: -2),
                    value.leadingAnchor.constraint(equalTo: column.leadingAnchor, constant: -4),
                    value.trailingAnchor.constraint(equalTo: column.trailingAnchor, constant: 4)
                ])
                row.addArrangedSubview(column)
                return (bar, value, label, height)
            }
        }
        layoutIfNeeded()
        let usable = max(10, bounds.height - 18 - 16)
        let isLatest = { (i: Int) in i == self.bars.count - 1 }
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.25) {
            for (i, bar) in self.bars.enumerated() where i < self.columns.count {
                let col = self.columns[i]
                col.height.constant = max(2, CGFloat(bar.fraction) * usable)
                col.value.text = bar.value > 0 ? "\(bar.value)" : nil
                col.label.text = bar.label
                col.bar.alpha = isLatest(i) ? 1 : 0.6
            }
            self.layoutIfNeeded()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !bars.isEmpty, columns.count == bars.count else { return }
        let usable = max(10, bounds.height - 18 - 16)
        for (i, bar) in bars.enumerated() { columns[i].height.constant = max(2, CGFloat(bar.fraction) * usable) }
    }
}

/// One past month: its name, the four numbers, the streak and the favorite place.
private final class MonthCardView: UIView {
    init(month: OwnActivityMonth) {
        super.init(frame: .zero)
        backgroundColor = ActivityMonthHistoryViewController.navy
        layer.cornerRadius = 14
        layer.cornerCurve = .continuous

        let name = UILabel()
        name.text = ProfileActivityTimeline.monthName(month.month).uppercased()
        name.font = .systemFont(ofSize: 12, weight: .semibold)
        name.textColor = UIColor.white.withAlphaComponent(0.7)

        let numbers = UIStackView()
        numbers.distribution = .fillEqually
        numbers.spacing = 8
        let values: [(Int, String)] = [(month.counts.checkins, "check-ins"), (month.counts.places, "places"),
                                       (month.counts.moments, "moments"), (month.counts.postcards, "postcards")]
        for (value, caption) in values {
            let n = UILabel()
            n.text = "\(value)"
            n.font = .systemFont(ofSize: 20, weight: .bold)
            n.textColor = value > 0 ? .white : UIColor.white.withAlphaComponent(0.35)
            let c = UILabel()
            c.text = caption
            c.font = .systemFont(ofSize: 11)
            c.textColor = UIColor.white.withAlphaComponent(0.7)
            c.adjustsFontSizeToFitWidth = true
            let column = UIStackView(arrangedSubviews: [n, c])
            column.axis = .vertical
            column.spacing = 2
            numbers.addArrangedSubview(column)
        }

        let line = UILabel()
        line.text = ActivityMonthHistory.line(month)
        line.font = .systemFont(ofSize: 12)
        line.textColor = UIColor.white.withAlphaComponent(0.7)
        line.numberOfLines = 2
        line.isHidden = line.text?.isEmpty ?? true

        let stack = UIStackView(arrangedSubviews: [name, numbers, line])
        stack.axis = .vertical
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 14),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -14),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16)
        ])
        isAccessibilityElement = true
        accessibilityLabel = "\(ProfileActivityTimeline.monthName(month.month)): "
            + values.map { "\($0.0) \($0.1)" }.joined(separator: ", ")
            + (line.isHidden ? "" : ". \(line.text ?? "")")
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}
