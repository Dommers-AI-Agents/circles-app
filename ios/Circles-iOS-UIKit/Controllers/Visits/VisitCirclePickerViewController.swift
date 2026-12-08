import UIKit

class VisitCirclePickerViewController: BaseViewController {

    // MARK: - Properties
    var onCirclesSelected: (([String]) -> Void)?
    private var circles: [Circle] = []
    private var selectedCircleIds: Set<String> = []

    // MARK: - UI Elements
    private lazy var tableView: UITableView = {
        let table = UITableView(frame: .zero, style: .plain)
        table.translatesAutoresizingMaskIntoConstraints = false
        table.delegate = self
        table.dataSource = self
        table.rowHeight = UITableView.automaticDimension
        table.estimatedRowHeight = 84
        table.register(RichRowCardCell.self, forCellReuseIdentifier: RichRowCardCell.reuseId)
        table.allowsMultipleSelection = true
        return table
    }()

    private let chrome = RichListChrome(compactTitle: "Select Circles", showsHero: false)

    // MARK: - BaseViewController Configuration
    override var emptyStateMessage: String? {
        "No circles created yet\n\nCreate a circle first to add places to it."
    }

    // MARK: - Lifecycle
    override func viewDidLoad() {
        super.viewDidLoad()
        setupView()
    }

    // MARK: - Setup
    private func setupView() {
        title = "Select Circles"

        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel,
            target: self,
            action: #selector(cancelTapped)
        )

        navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: "Add",
            style: .done,
            target: self,
            action: #selector(addTapped)
        )
        navigationItem.rightBarButtonItem?.isEnabled = false

        view.addSubview(tableView)

        NSLayoutConstraint.activate([
            tableView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            tableView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tableView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tableView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chrome.install(in: self, tableView: tableView)
    }

    // MARK: - Data Loading
    override func loadData(completion: (() -> Void)? = nil) {
        // Own circles come from /circles/me: the same profile-ordered list every
        // other picker uses, and — unlike users/<id>/circles — it includes the
        // user's private / my-network circles.
        CircleService.shared.fetchUserCircles { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let circles):
                    self?.circles = circles
                    self?.tableView.reloadData()

                case .failure(let error):
                    self?.showError(error)
                }
                completion?()
            }
        }
    }

    // MARK: - Actions
    @objc private func cancelTapped() {
        dismiss(animated: true)
    }

    @objc private func addTapped() {
        let selectedIds = Array(selectedCircleIds)
        dismiss(animated: true) { [weak self] in
            self?.onCirclesSelected?(selectedIds)
        }
    }

    private func updateAddButton() {
        navigationItem.rightBarButtonItem?.isEnabled = !selectedCircleIds.isEmpty
    }
}

// MARK: - UITableViewDataSource
extension VisitCirclePickerViewController: UITableViewDataSource {
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return circles.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: RichRowCardCell.reuseId, for: indexPath) as! RichRowCardCell
        let circle = circles[indexPath.row]
        cell.configure(circle.richRowCard(trailing: .check(selectedCircleIds.contains(circle.id))))
        return cell
    }
}

// MARK: - UITableViewDelegate
extension VisitCirclePickerViewController: UITableViewDelegate {
    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        chrome.didScroll(scrollView)
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let circle = circles[indexPath.row]

        if selectedCircleIds.contains(circle.id) {
            selectedCircleIds.remove(circle.id)
        } else {
            selectedCircleIds.insert(circle.id)
        }

        tableView.deselectRow(at: indexPath, animated: true)
        tableView.reloadRows(at: [indexPath], with: .none)
        updateAddButton()
    }
}