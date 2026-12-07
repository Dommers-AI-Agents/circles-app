import UIKit

protocol EditCircleDelegate: AnyObject {
    func didUpdateCircle(_ circle: Circle)
    func didDeleteCircle(_ circleId: String)
}

class EditCircleViewController: UIViewController, UIGestureRecognizerDelegate {
    
    // MARK: - Properties
    weak var delegate: EditCircleDelegate?
    private let circle: Circle
    private var selectedCategory: CategoryItem?
    private var selectedCategoryType: CircleCategory
    private var selectedDefaultImageName: String?
    /// The server's suggested category for a circle with none yet (from the
    /// places in it; backend services/circleCategorySuggestion). A hint only:
    /// tapping it fills the picker, Save writes it.
    private var suggestedCategory: CircleCategory?
    private lazy var categorySuggestionButton: UIButton = {
        let button = UIButton.smallActionButton(title: "", style: .secondary)
        button.setImage(UIImage(systemName: "sparkles"), for: .normal)
        button.imageEdgeInsets = UIEdgeInsets(top: 0, left: -4, bottom: 0, right: 4)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.8
        button.isHidden = true
        button.accessibilityIdentifier = "editCircle.categorySuggestion"
        return button
    }()
    private var categorySuggestionTop: NSLayoutConstraint?
    private var categorySuggestionHeight: NSLayoutConstraint?
    
    // MARK: - UI Elements
    private let scrollView: UIScrollView = {
        let scrollView = UIScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        return scrollView
    }()
    
    private let contentView: UIView = {
        let view = UIView()
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()
    
    private let coverImageView: UIImageView = {
        let imageView = UIImageView()
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.backgroundColor = Constants.Colors.lightGray
        imageView.layer.cornerRadius = 12
        imageView.translatesAutoresizingMaskIntoConstraints = false
        return imageView
    }()
    
    private let addCoverPhotoButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Change Cover Photo", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = Constants.Colors.primary.withAlphaComponent(0.7)
        button.layer.cornerRadius = 8
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let useDefaultImageButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Use Default Image", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = Constants.Colors.secondary.withAlphaComponent(0.7)
        button.layer.cornerRadius = 8
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let nameLabel: UILabel = {
        let label = UILabel()
        label.text = "Circle Name"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .bold)
        label.textColor = Constants.Colors.darkGray
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let nameTextField: UITextField = {
        let textField = UITextField()
        textField.placeholder = "Enter circle name"
        textField.borderStyle = .roundedRect
        textField.translatesAutoresizingMaskIntoConstraints = false
        return textField
    }()
    
    private let descriptionLabel: UILabel = {
        let label = UILabel()
        label.text = "Description (optional)"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .bold)
        label.textColor = Constants.Colors.darkGray
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let descriptionTextView: UITextView = {
        let textView = UITextView()
        textView.font = UIFont.systemFont(ofSize: Constants.FontSize.medium)
        textView.layer.borderWidth = 0.5
        textView.layer.borderColor = UIColor.lightGray.cgColor
        textView.layer.cornerRadius = 5
        textView.translatesAutoresizingMaskIntoConstraints = false
        return textView
    }()
    
    private let categoryLabel: UILabel = {
        let label = UILabel()
        label.text = "Category"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .bold)
        label.textColor = Constants.Colors.darkGray
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let categoryButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Select Category", for: .normal)
        button.contentHorizontalAlignment = .left
        button.titleEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
        button.layer.borderWidth = 0.5
        button.layer.borderColor = UIColor.lightGray.cgColor
        button.layer.cornerRadius = 5
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let privacyLabel: UILabel = {
        let label = UILabel()
        label.text = "Privacy"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .bold)
        label.textColor = Constants.Colors.darkGray
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    // A segmented control has nowhere to put the one line that explains each
    // tier, which is how "My Network" ended up meaning something different from
    // the "Friends" option on the place screen. See PrivacyPickerButton.
    private lazy var privacyPicker: PrivacyPickerButton = {
        let picker = PrivacyPickerButton(entity: .circle, selected: .tier(.public))
        picker.onEditInnerCircle = { [weak self] in
            self?.navigationController?.pushViewController(InnerCircleListsViewController(), animated: true)
        }
        return picker
    }()
    
    /// "Include on my map" with what each position means
    private let showOnMapRow = IncludeOnMapRow()


    private let locationLabel: UILabel = {
        let label = UILabel()
        label.text = "Location (optional)"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .bold)
        label.textColor = Constants.Colors.darkGray
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let locationTextField: UITextField = {
        let textField = UITextField()
        textField.placeholder = "e.g. New York, Paris, etc."
        textField.borderStyle = .roundedRect
        textField.translatesAutoresizingMaskIntoConstraints = false
        return textField
    }()
    
    private let tagsLabel: UILabel = {
        let label = UILabel()
        label.text = "Tags (optional, comma separated)"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .bold)
        label.textColor = Constants.Colors.darkGray
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let tagsTextField: UITextField = {
        let textField = UITextField()
        textField.placeholder = "e.g. vacation, foodie, nyc"
        textField.borderStyle = .roundedRect
        textField.translatesAutoresizingMaskIntoConstraints = false
        return textField
    }()
    
    // Editors section
    private let editorsLabel: UILabel = {
        let label = UILabel()
        label.text = "Circle Editors"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.large, weight: .semibold)
        label.textColor = Constants.Colors.label
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let editorsDescriptionLabel: UILabel = {
        let label = UILabel()
        label.text = "Editors can add and remove places from this circle"
        label.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
        label.textColor = Constants.Colors.secondaryLabel
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()
    
    private let editorsStackView: UIStackView = {
        let stackView = UIStackView()
        stackView.axis = .vertical
        stackView.spacing = 8
        stackView.translatesAutoresizingMaskIntoConstraints = false
        return stackView
    }()
    
    private let addEditorButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("+ Add Editor", for: .normal)
        button.titleLabel?.font = UIFont.systemFont(ofSize: Constants.FontSize.medium, weight: .medium)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let saveButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Save Changes", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = Constants.Colors.primary
        button.layer.cornerRadius = 8
        button.titleLabel?.font = UIFont.systemFont(ofSize: Constants.FontSize.large, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    private let deleteButton: UIButton = {
        let button = UIButton(type: .system)
        button.setTitle("Delete Circle", for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor.systemRed
        button.layer.cornerRadius = 8
        button.titleLabel?.font = UIFont.systemFont(ofSize: Constants.FontSize.large, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()
    
    // MARK: - Properties
    private var editors: [User] = []
    private var selectedImage: UIImage? {
        didSet {
            updateCoverImage()
        }
    }
    
    private func updateCoverImage() {
        if let image = selectedImage {
            coverImageView.image = image
            coverImageView.contentMode = .scaleAspectFill
            addCoverPhotoButton.setTitle("Change Photo", for: .normal)
            useDefaultImageButton.setTitle("Change Default", for: .normal)
        } else if let defaultImageName = selectedDefaultImageName {
            // Show the selected default image
            if let defaultCase = DefaultImages.CircleDefault.allCases.first(where: { $0.rawValue == defaultImageName }) {
                coverImageView.image = defaultCase.image(size: 100)
                coverImageView.tintColor = defaultCase.color
                coverImageView.contentMode = .scaleAspectFit
                addCoverPhotoButton.setTitle("Change Photo", for: .normal)
                useDefaultImageButton.setTitle("Change Default", for: .normal)
            }
        } else {
            loadCurrentCoverImage()
            addCoverPhotoButton.setTitle("Change Cover Photo", for: .normal)
            useDefaultImageButton.setTitle("Use Default Image", for: .normal)
        }
    }
    
    private var hasUnsavedChanges: Bool {
        return nameTextField.text != circle.name ||
               descriptionTextView.text != (circle.description ?? "") ||
               getCurrentCategory() != circle.category ||
               (getCurrentPrivacy().map { $0 != circle.privacy } ?? false) ||
               showOnMapRow.isOn != (circle.showOnMap ?? true) ||
               locationTextField.text != (circle.location ?? "") ||
               getCurrentTags() != (circle.tags ?? []) ||
               selectedImage != nil ||
               selectedDefaultImageName != nil
    }
    
    // MARK: - Lifecycle
    init(circle: Circle) {
        self.circle = circle
        self.selectedCategoryType = circle.category
        super.init(nibName: nil, bundle: nil)
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    override func viewDidLoad() {
        super.viewDidLoad()
        setupUI()
        setupActions()
        populateFields()
        loadCategorySuggestion()
    }
    
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        
        if hasUnsavedChanges && isMovingFromParent {
            // Show confirmation dialog for unsaved changes
            presentUnsavedChangesAlert()
        }
    }
    
    // MARK: - UI Setup
    private func setupUI() {
        view.backgroundColor = Constants.Colors.background
        title = "Edit Circle"
        
        // Add navigation bar buttons
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .save, target: self, action: #selector(saveTapped))
        
        // Add subviews
        view.addSubview(scrollView)
        scrollView.addSubview(contentView)
        
        contentView.addSubview(coverImageView)
        contentView.addSubview(addCoverPhotoButton)
        contentView.addSubview(useDefaultImageButton)
        contentView.addSubview(nameLabel)
        contentView.addSubview(nameTextField)
        contentView.addSubview(descriptionLabel)
        contentView.addSubview(descriptionTextView)
        contentView.addSubview(categoryLabel)
        contentView.addSubview(categoryButton)
        contentView.addSubview(categorySuggestionButton)
        contentView.addSubview(privacyLabel)
        contentView.addSubview(privacyPicker)
        contentView.addSubview(showOnMapRow)
        contentView.addSubview(locationLabel)
        contentView.addSubview(locationTextField)
        contentView.addSubview(tagsLabel)
        contentView.addSubview(tagsTextField)
        contentView.addSubview(editorsLabel)
        contentView.addSubview(editorsDescriptionLabel)
        contentView.addSubview(editorsStackView)
        contentView.addSubview(addEditorButton)
        contentView.addSubview(saveButton)
        contentView.addSubview(deleteButton)
        
        // Layout constraints
        NSLayoutConstraint.activate([
            // Scroll view
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            
            // Content view
            contentView.topAnchor.constraint(equalTo: scrollView.topAnchor),
            contentView.leadingAnchor.constraint(equalTo: scrollView.leadingAnchor),
            contentView.trailingAnchor.constraint(equalTo: scrollView.trailingAnchor),
            contentView.bottomAnchor.constraint(equalTo: scrollView.bottomAnchor),
            contentView.widthAnchor.constraint(equalTo: scrollView.widthAnchor),
            
            // Cover image view
            coverImageView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: Constants.Spacing.large),
            coverImageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: Constants.Spacing.large),
            coverImageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -Constants.Spacing.large),
            coverImageView.heightAnchor.constraint(equalToConstant: 200),
            
            // Add cover photo button
            addCoverPhotoButton.centerXAnchor.constraint(equalTo: coverImageView.centerXAnchor),
            addCoverPhotoButton.centerYAnchor.constraint(equalTo: coverImageView.centerYAnchor, constant: -25),
            addCoverPhotoButton.widthAnchor.constraint(equalToConstant: 180),
            addCoverPhotoButton.heightAnchor.constraint(equalToConstant: 40),
            
            // Use default image button
            useDefaultImageButton.centerXAnchor.constraint(equalTo: coverImageView.centerXAnchor),
            useDefaultImageButton.topAnchor.constraint(equalTo: addCoverPhotoButton.bottomAnchor, constant: 10),
            useDefaultImageButton.widthAnchor.constraint(equalToConstant: 180),
            useDefaultImageButton.heightAnchor.constraint(equalToConstant: 40),
            
            // Name label
            nameLabel.topAnchor.constraint(equalTo: coverImageView.bottomAnchor, constant: Constants.Spacing.large),
            nameLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Name text field
            nameTextField.topAnchor.constraint(equalTo: nameLabel.bottomAnchor, constant: Constants.Spacing.small),
            nameTextField.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            nameTextField.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            nameTextField.heightAnchor.constraint(equalToConstant: 40),
            
            // Description label
            descriptionLabel.topAnchor.constraint(equalTo: nameTextField.bottomAnchor, constant: Constants.Spacing.medium),
            descriptionLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Description text view
            descriptionTextView.topAnchor.constraint(equalTo: descriptionLabel.bottomAnchor, constant: Constants.Spacing.small),
            descriptionTextView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            descriptionTextView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            descriptionTextView.heightAnchor.constraint(equalToConstant: 100),
            
            // Category label
            categoryLabel.topAnchor.constraint(equalTo: descriptionTextView.bottomAnchor, constant: Constants.Spacing.medium),
            categoryLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Category button
            categoryButton.topAnchor.constraint(equalTo: categoryLabel.bottomAnchor, constant: Constants.Spacing.small),
            categoryButton.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            categoryButton.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            categoryButton.heightAnchor.constraint(equalToConstant: 40),
            
            // Suggested category (collapsed until there is one)
            categorySuggestionButton.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            categorySuggestionButton.trailingAnchor.constraint(lessThanOrEqualTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),

            // Privacy label
            privacyLabel.topAnchor.constraint(equalTo: categorySuggestionButton.bottomAnchor, constant: Constants.Spacing.medium),
            privacyLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Privacy segmented control
            privacyPicker.topAnchor.constraint(equalTo: privacyLabel.bottomAnchor, constant: Constants.Spacing.small),
            privacyPicker.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            privacyPicker.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),

            // Show on home map row
            showOnMapRow.topAnchor.constraint(equalTo: privacyPicker.bottomAnchor, constant: Constants.Spacing.medium),
            showOnMapRow.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            showOnMapRow.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),

            // Location label
            locationLabel.topAnchor.constraint(equalTo: showOnMapRow.bottomAnchor, constant: Constants.Spacing.medium),
            locationLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Location text field
            locationTextField.topAnchor.constraint(equalTo: locationLabel.bottomAnchor, constant: Constants.Spacing.small),
            locationTextField.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            locationTextField.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            locationTextField.heightAnchor.constraint(equalToConstant: 40),
            
            // Tags label
            tagsLabel.topAnchor.constraint(equalTo: locationTextField.bottomAnchor, constant: Constants.Spacing.medium),
            tagsLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Tags text field
            tagsTextField.topAnchor.constraint(equalTo: tagsLabel.bottomAnchor, constant: Constants.Spacing.small),
            tagsTextField.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            tagsTextField.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            tagsTextField.heightAnchor.constraint(equalToConstant: 40),
            
            // Editors label
            editorsLabel.topAnchor.constraint(equalTo: tagsTextField.bottomAnchor, constant: Constants.Spacing.large),
            editorsLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Editors description
            editorsDescriptionLabel.topAnchor.constraint(equalTo: editorsLabel.bottomAnchor, constant: Constants.Spacing.xsmall),
            editorsDescriptionLabel.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            editorsDescriptionLabel.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            
            // Editors stack view
            editorsStackView.topAnchor.constraint(equalTo: editorsDescriptionLabel.bottomAnchor, constant: Constants.Spacing.small),
            editorsStackView.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            editorsStackView.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            
            // Add editor button
            addEditorButton.topAnchor.constraint(equalTo: editorsStackView.bottomAnchor, constant: Constants.Spacing.small),
            addEditorButton.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            
            // Save button
            saveButton.topAnchor.constraint(equalTo: addEditorButton.bottomAnchor, constant: Constants.Spacing.large),
            saveButton.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            saveButton.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            saveButton.heightAnchor.constraint(equalToConstant: 50),
            
            // Delete button
            deleteButton.topAnchor.constraint(equalTo: saveButton.bottomAnchor, constant: Constants.Spacing.medium),
            deleteButton.leadingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.leadingAnchor, constant: Constants.Spacing.large),
            deleteButton.trailingAnchor.constraint(equalTo: contentView.safeAreaLayoutGuide.trailingAnchor, constant: -Constants.Spacing.large),
            deleteButton.heightAnchor.constraint(equalToConstant: 50),
            deleteButton.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -Constants.Spacing.large)
        ])
    }
    
    private func setupActions() {
        addCoverPhotoButton.addTarget(self, action: #selector(addCoverPhotoButtonTapped), for: .touchUpInside)
        useDefaultImageButton.addTarget(self, action: #selector(useDefaultImageButtonTapped), for: .touchUpInside)
        categoryButton.addTarget(self, action: #selector(categoryButtonTapped), for: .touchUpInside)
        categorySuggestionButton.addTarget(self, action: #selector(categorySuggestionTapped), for: .touchUpInside)
        saveButton.addTarget(self, action: #selector(saveTapped), for: .touchUpInside)
        deleteButton.addTarget(self, action: #selector(deleteButtonTapped), for: .touchUpInside)
        addEditorButton.addTarget(self, action: #selector(addEditorTapped), for: .touchUpInside)
        
        // Add gesture recognizer to dismiss keyboard when tapping on the view
        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(dismissKeyboard))
        tapGesture.cancelsTouchesInView = false
        view.addGestureRecognizer(tapGesture)
    }
    
    private func populateFields() {
        // Populate form with current circle data
        nameTextField.text = circle.name
        descriptionTextView.text = circle.description
        locationTextField.text = circle.location
        
        // Set category
        if circle.category == .other, let customCategoryId = circle.customCategoryId {
            // Load custom category
            categoryButton.setTitle(customCategoryId, for: .normal)
            selectedCategoryType = .other
            // We'll need to fetch the actual category details later
        } else {
            categoryButton.setTitle(circle.category.displayName, for: .normal)
            selectedCategoryType = circle.category
        }
        
        // Set privacy. A tier this build doesn't recognise disables the picker
        // rather than showing a narrower one we'd then save back over it.
        privacyPicker.select(circle.privacy.tier.map(PrivacyOption.tier), listId: circle.audienceListId)

        // Set map visibility (missing = shown)
        showOnMapRow.isOn = circle.showOnMap ?? true

        // Set tags
        if let tags = circle.tags {
            tagsTextField.text = tags.joined(separator: ", ")
        }
        
        // Load cover image
        loadCurrentCoverImage()
        
        // Load editors
        loadEditors()
    }
    
    private func loadCurrentCoverImage() {
        if let coverImageUrl = circle.coverImage {
            // Check if it's a default SF Symbol
            if coverImageUrl.starts(with: "sf-symbol:") {
                let symbolName = String(coverImageUrl.dropFirst("sf-symbol:".count))
                selectedDefaultImageName = symbolName
                updateCoverImage() // Update button states when loading default image
            } else {
                // Regular image URL
                ImageService.shared.loadImage(from: coverImageUrl) { [weak self] image in
                    DispatchQueue.main.async {
                        if let image = image {
                            self?.coverImageView.image = image
                            self?.coverImageView.contentMode = .scaleAspectFill
                        } else {
                            // If image failed to load, show default
                            self?.setDefaultCategoryImage()
                        }
                    }
                }
            }
        } else {
            setDefaultCategoryImage()
        }
    }
    
    private func setDefaultCategoryImage() {
        let defaultImage = DefaultImages.circleImageForCategory(circle.category)
        coverImageView.image = defaultImage.image(size: 100)
        coverImageView.tintColor = defaultImage.color
        coverImageView.contentMode = .scaleAspectFit
    }
    
    // MARK: - Suggested category
    private func setCategorySuggestionVisible(_ visible: Bool) {
        if categorySuggestionTop == nil {
            categorySuggestionTop = categorySuggestionButton.topAnchor.constraint(equalTo: categoryButton.bottomAnchor)
            categorySuggestionHeight = categorySuggestionButton.heightAnchor.constraint(equalToConstant: 0)
            categorySuggestionTop?.isActive = true
            categorySuggestionHeight?.isActive = true
        }
        categorySuggestionButton.isHidden = !visible
        categorySuggestionTop?.constant = visible ? Constants.Spacing.small : 0
        categorySuggestionHeight?.constant = visible ? 32 : 0
    }

    /// Only for a circle with no category of its own (Other, no custom one);
    /// silent on any failure — it's a hint.
    private func loadCategorySuggestion() {
        setCategorySuggestionVisible(false)
        guard circle.category == .other, circle.customCategoryId == nil else { return }
        CircleService.shared.fetchCategorySuggestion(circleId: circle.id) { [weak self] category in
            DispatchQueue.main.async {
                guard let self, let category, category != .other,
                      self.selectedCategoryType == .other, self.selectedCategory == nil else { return }
                self.suggestedCategory = category
                self.categorySuggestionButton.setTitle("Suggested: \(category.displayName) · Use it", for: .normal)
                self.categorySuggestionButton.accessibilityLabel = "Suggested category \(category.displayName). Double tap to use it."
                UIView.performWithoutAnimation { self.setCategorySuggestionVisible(true) }
            }
        }
    }

    @objc private func categorySuggestionTapped() {
        guard let category = suggestedCategory else { return }
        AnalyticsService.shared.logEvent("circle_category_suggestion_used", parameters: ["category": category.rawValue])
        selectedCategory = nil
        selectedCategoryType = category
        categoryButton.setTitle(category.displayName, for: .normal)
        UIView.animate(withDuration: 0.2) {
            self.setCategorySuggestionVisible(false)
            self.view.layoutIfNeeded()
        }
    }

    // MARK: - Helper Methods
    private func getCurrentCategory() -> CircleCategory {
        return selectedCategoryType
    }
    
    /// nil when the stored tier is one this build doesn't understand — the
    /// save then leaves `privacy` out rather than writing a stale default over
    /// it. CircleService.updateCircle takes it as an optional for exactly this.
    private func getCurrentPrivacy() -> PrivacyLevel? {
        privacyPicker.selectedCirclePrivacy
    }
    
    private func getCurrentTags() -> [String] {
        guard let tagsText = tagsTextField.text, !tagsText.isEmpty else { return [] }
        return tagsText.split(separator: ",").map { String($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }
    
    // MARK: - Actions
    @objc private func cancelTapped() {
        if hasUnsavedChanges {
            presentUnsavedChangesAlert()
        } else {
            // Check if we're in a navigation controller or presented modally
            if let navigationController = navigationController, navigationController.viewControllers.count > 1 {
                navigationController.popViewController(animated: true)
            } else {
                dismiss(animated: true, completion: nil)
            }
        }
    }
    
    @objc private func saveTapped() {
        // Validate required fields
        guard let name = nameTextField.text, !name.isEmpty else {
            presentAlert(title: "Oops", message: "Please enter a name for your circle")
            return
        }
        
        // Note: Duplicate name check removed - backend will validate
        
        // Get form data
        let description = descriptionTextView.text?.isEmpty == false ? descriptionTextView.text : nil
        let location = locationTextField.text?.isEmpty == false ? locationTextField.text : nil
        let tags = getCurrentTags().isEmpty ? nil : getCurrentTags()
        let category = getCurrentCategory()
        let privacy = getCurrentPrivacy()
        
        // Get cover image data - optimize for upload
        var coverImageData: Data? = nil
        var defaultImageUrl: String? = nil
        
        if let image = selectedImage {
            // Use optimized upload function to create small thumbnail image (100KB max)
            coverImageData = image.optimizedForUpload(maxDimension: 300, targetSizeKB: 100)
            
            // Log the final size for debugging
            if let data = coverImageData {
                let sizeKB = data.count / 1024
                Logger.debug("Optimized image size: \(sizeKB) KB")
                
                // Extra safety check - if still too large, make it even smaller
                if sizeKB > 100 {
                    Logger.debug("Image still too large, applying extra compression")
                    coverImageData = image.optimizedForUpload(maxDimension: 200, targetSizeKB: 50)
                    if let newData = coverImageData {
                        Logger.debug("Final compressed size: \(newData.count / 1024) KB")
                    }
                }
            }
        } else if let defaultImageName = selectedDefaultImageName {
            // Use the selected default image symbol name
            defaultImageUrl = "sf-symbol:\(defaultImageName)"
        }
        
        // Disable the save button and show loading
        saveButton.isEnabled = false
        saveButton.setTitle("Saving...", for: .normal)
        
        // If we have a default image URL and no custom image, pass it directly
        if defaultImageUrl != nil && coverImageData == nil {
            // Create updated body with default image URL
            var body: [String: Any] = [
                "name": name,
                "category": category.rawValue,
                "showOnMap": showOnMapRow.isOn
            ]
            // Omitted entirely when the picker is locked on a tier this build
            // doesn't understand, so the rest of the edit still saves without
            // demoting the setting.
            if let privacy = privacy { body["privacy"] = privacy.rawValue }
            
            // Add custom category ID if selected
            if let customCategoryId = selectedCategory?.customCategoryId {
                body["customCategoryId"] = customCategoryId
            }
            
            if let description = description {
                body["description"] = description
            }
            if let location = location {
                body["location"] = location
            }
            if let tags = tags {
                body["tags"] = tags
            }
            if let coverImage = defaultImageUrl {
                body["coverImage"] = coverImage
            }
            
            APIService.shared.request(
                endpoint: "circles/\(circle.id)",
                method: .put,
                body: body,
                requiresAuth: true
            ) { [weak self] (result: Result<CircleResponse, APIError>) in
                guard let self = self else { return }
                DispatchQueue.main.async {
                    self.saveButton.isEnabled = true
                    self.saveButton.setTitle("Save Changes", for: .normal)
                    
                    switch result {
                    case .success(let response):
                        self.presentAlert(title: "Success", message: "Circle updated successfully") { _ in
                            self.delegate?.didUpdateCircle(response.circle)
                            // The delegate only reaches the presenting screen —
                            // the home tab must also refetch, or a "Show on
                            // home map" toggle never reaches the map
                            NotificationCenter.default.post(name: .refreshCircles, object: nil)
                            if let navigationController = self.navigationController, navigationController.viewControllers.count > 1 {
                                navigationController.popViewController(animated: true)
                            } else {
                                self.dismiss(animated: true, completion: nil)
                            }
                        }
                    case .failure(let error):
                        self.presentAlert(title: "Oops", message: FriendlyError.message(for: error))
                    }
                }
            }
        } else {
            // Update the circle using CircleService with image upload
            CircleService.shared.updateCircle(
                id: circle.id,
                name: name,
                description: description,
                privacy: privacy,
                audienceListId: privacyPicker.selectedListId,
                category: category,
                customCategoryId: selectedCategory?.customCategoryId,
                location: location,
                tags: tags,
                showOnMap: showOnMapRow.isOn,
                coverImage: coverImageData
            ) { [weak self] result in
            DispatchQueue.main.async {
                self?.saveButton.isEnabled = true
                self?.saveButton.setTitle("Save Changes", for: .normal)
                
                switch result {
                case .success(let updatedCircle):
                    // Privacy changed: once this screen closes, ask whether the
                    // places with their own setting should match (2026-11-03)
                    let privacyChanged = updatedCircle.privacy != self?.circle.privacy
                    let askOn: UIViewController? = (self?.navigationController?.viewControllers.count ?? 0) > 1
                        ? self?.navigationController?.viewControllers.dropLast().last
                        : self?.presentingViewController
                    let ask = {
                        guard privacyChanged, let askOn else { return }
                        CirclePlacePrivacyPrompt.offer(circleId: updatedCircle.id, newPrivacy: updatedCircle.privacy, from: askOn)
                    }
                    self?.presentAlert(title: "Success", message: "Circle updated successfully") { _ in
                        self?.delegate?.didUpdateCircle(updatedCircle)
                        // See note in the other success branch: the home map
                        // must refetch or showOnMap changes never land there
                        NotificationCenter.default.post(name: .refreshCircles, object: nil)
                        if let navigationController = self?.navigationController, navigationController.viewControllers.count > 1 {
                            navigationController.popViewController(animated: true)
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: ask)
                        } else {
                            self?.dismiss(animated: true, completion: ask)
                        }
                    }
                    
                case .failure(let error):
                    self?.presentAlert(
                        title: "Error",
                        message: FriendlyError.message(for: error)
                    )
                }
            }
            }
        }
    }
    
    @objc private func deleteButtonTapped() {
        presentDeleteConfirmation()
    }
    
    @objc private func addCoverPhotoButtonTapped() {
        // The system picker needs no Photos permission
        presentImagePicker()
    }
    
    @objc private func useDefaultImageButtonTapped() {
        showDefaultImagePicker()
    }
    
    @objc private func categoryButtonTapped() {
        let categoryPicker = CategoryPickerViewController(categoryType: .circle)
        categoryPicker.delegate = self
        let navController = UINavigationController(rootViewController: categoryPicker)
        present(navController, animated: true)
    }
    
    @objc private func dismissKeyboard() {
        view.endEditing(true)
    }
    
    @objc private func dismissDefaultImagePicker() {
        dismiss(animated: true)
    }
    
    // MARK: - Alert Methods
    private func presentUnsavedChangesAlert() {
        let alert = UIAlertController(
            title: "Unsaved Changes",
            message: "You have unsaved changes. Do you want to save them before leaving?",
            preferredStyle: .alert
        )
        
        alert.addAction(UIAlertAction(title: "Save", style: .default) { [weak self] _ in
            self?.saveTapped()
        })
        
        alert.addAction(UIAlertAction(title: "Discard", style: .destructive) { [weak self] _ in
            if let navigationController = self?.navigationController, navigationController.viewControllers.count > 1 {
                navigationController.popViewController(animated: true)
            } else {
                self?.dismiss(animated: true, completion: nil)
            }
        })
        
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        
        present(alert, animated: true)
    }
    
    private func presentDeleteConfirmation() {
        let alert = UIAlertController(
            title: "Delete Circle",
            message: "Are you sure you want to delete this circle? This action cannot be undone.",
            preferredStyle: .alert
        )
        
        alert.addAction(UIAlertAction(title: "Delete", style: .destructive) { [weak self] _ in
            self?.performDelete()
        })
        
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        
        present(alert, animated: true)
    }
    
    private func performDelete() {
        // Disable the delete button and show loading
        deleteButton.isEnabled = false
        deleteButton.setTitle("Deleting...", for: .normal)
        
        CircleService.shared.deleteCircle(id: circle.id) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(_):
                    self?.delegate?.didDeleteCircle(self?.circle.id ?? "")
                    self?.dismiss(animated: true, completion: nil)
                    
                case .failure(let error):
                    self?.deleteButton.isEnabled = true
                    self?.deleteButton.setTitle("Delete Circle", for: .normal)
                    self?.presentAlert(
                        title: "Error",
                        message: FriendlyError.message(for: error)
                    )
                }
            }
        }
    }
    
    // MARK: - Photo Methods
    private func presentImagePicker() {
        let imagePicker = UIImagePickerController()
        imagePicker.sourceType = .photoLibrary
        imagePicker.delegate = self
        imagePicker.allowsEditing = true
        present(imagePicker, animated: true)
    }
    
    private func showDefaultImagePicker() {
        let defaultImageView = DefaultImageSelectionView(type: .circle)
        defaultImageView.onImageSelected = { [weak self] symbolName in
            self?.selectedDefaultImageName = symbolName
            self?.selectedImage = nil // Clear any selected photo
            self?.dismiss(animated: true)
        }
        
        let containerVC = UIViewController()
        containerVC.view.backgroundColor = UIColor.black.withAlphaComponent(0.5)
        containerVC.modalPresentationStyle = .overFullScreen
        containerVC.modalTransitionStyle = .crossDissolve
        
        containerVC.view.addSubview(defaultImageView)
        defaultImageView.translatesAutoresizingMaskIntoConstraints = false
        
        NSLayoutConstraint.activate([
            defaultImageView.centerXAnchor.constraint(equalTo: containerVC.view.centerXAnchor),
            defaultImageView.centerYAnchor.constraint(equalTo: containerVC.view.centerYAnchor),
            defaultImageView.widthAnchor.constraint(equalTo: containerVC.view.widthAnchor, constant: -40),
            defaultImageView.heightAnchor.constraint(lessThanOrEqualToConstant: 400)
        ])
        
        // Add tap gesture to dismiss
        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(dismissDefaultImagePicker))
        tapGesture.delegate = self
        containerVC.view.addGestureRecognizer(tapGesture)
        
        present(containerVC, animated: true)
    }
    
    private func presentAlert(title: String, message: String, completion: ((UIAlertAction) -> Void)? = nil) {
        let alertController = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alertController.addAction(UIAlertAction(title: "OK", style: .default, handler: completion))
        present(alertController, animated: true)
    }
    
    // MARK: - Editor Management
    
    private func loadEditors() {
        CircleService.shared.getEditors(circleId: circle.id) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success(let editors):
                    self?.editors = editors
                    self?.updateEditorsDisplay()
                case .failure(let error):
                    Logger.debug("Failed to load editors: \(error)")
                }
            }
        }
    }
    
    private func updateEditorsDisplay() {
        // Clear existing editor views
        editorsStackView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        
        // Add editor views
        for editor in editors {
            let editorView = createEditorView(for: editor)
            editorsStackView.addArrangedSubview(editorView)
        }
        
        // Show/hide stack view based on whether there are editors
        editorsStackView.isHidden = editors.isEmpty
    }
    
    private func createEditorView(for user: User) -> UIView {
        let containerView = UIView()
        containerView.backgroundColor = Constants.Colors.secondaryBackground
        containerView.layer.cornerRadius = 8
        containerView.translatesAutoresizingMaskIntoConstraints = false
        
        let nameLabel = UILabel()
        nameLabel.text = user.displayName
        nameLabel.font = UIFont.systemFont(ofSize: Constants.FontSize.medium)
        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        
        let removeButton = UIButton(type: .system)
        removeButton.setTitle("Remove", for: .normal)
        removeButton.setTitleColor(.systemRed, for: .normal)
        removeButton.titleLabel?.font = UIFont.systemFont(ofSize: Constants.FontSize.small)
        removeButton.tag = editors.firstIndex(where: { $0.id == user.id }) ?? 0
        removeButton.addTarget(self, action: #selector(removeEditorTapped(_:)), for: .touchUpInside)
        removeButton.translatesAutoresizingMaskIntoConstraints = false
        
        containerView.addSubview(nameLabel)
        containerView.addSubview(removeButton)
        
        NSLayoutConstraint.activate([
            containerView.heightAnchor.constraint(equalToConstant: 44),
            
            nameLabel.leadingAnchor.constraint(equalTo: containerView.leadingAnchor, constant: 12),
            nameLabel.centerYAnchor.constraint(equalTo: containerView.centerYAnchor),
            
            removeButton.trailingAnchor.constraint(equalTo: containerView.trailingAnchor, constant: -12),
            removeButton.centerYAnchor.constraint(equalTo: containerView.centerYAnchor)
        ])
        
        return containerView
    }
    
    @objc private func addEditorTapped() {
        let searchVC = UserSearchViewController()
        searchVC.delegate = self
        searchVC.excludedUserIds = [circle.owner] + (editors.map { $0.id })
        searchVC.title = "Add Editor"
        let navController = UINavigationController(rootViewController: searchVC)
        present(navController, animated: true)
    }
    
    @objc private func removeEditorTapped(_ sender: UIButton) {
        guard sender.tag < editors.count else { return }
        let editor = editors[sender.tag]
        
        let alert = UIAlertController(
            title: "Remove Editor",
            message: "Remove \(editor.displayName) as an editor?",
            preferredStyle: .alert
        )
        
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Remove", style: .destructive) { [weak self] _ in
            self?.removeEditor(userId: editor.id)
        })
        
        present(alert, animated: true)
    }
    
    private func removeEditor(userId: String) {
        CircleService.shared.removeEditor(circleId: circle.id, userId: userId) { [weak self] result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    self?.editors.removeAll { $0.id == userId }
                    self?.updateEditorsDisplay()
                case .failure(let error):
                    self?.presentAlert(
                        title: "Error",
                        message: FriendlyError.message(for: error)
                    )
                }
            }
        }
    }
}

// MARK: - UserSearchViewControllerDelegate
extension EditCircleViewController: UserSearchViewControllerDelegate {
    func userSearchViewController(_ controller: UserSearchViewController, didSelectUser user: User) {
        dismiss(animated: true) { [weak self] in
            guard let self = self else { return }
            
            CircleService.shared.addEditor(circleId: self.circle.id, userId: user.id) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success:
                        self.editors.append(user)
                        self.updateEditorsDisplay()
                    case .failure(let error):
                        self.presentAlert(
                            title: "Error",
                            message: FriendlyError.message(for: error)
                        )
                    }
                }
            }
        }
    }
}

// MARK: - CategoryPickerDelegate
extension EditCircleViewController: CategoryPickerDelegate {
    func categoryPicker(_ picker: CategoryPickerViewController, didSelectCategory category: CategoryItem) {
        selectedCategory = category
        categoryButton.setTitle(category.name, for: .normal)
        setCategorySuggestionVisible(false)
        
        // Map the selected category to CircleCategory enum
        switch category.name.lowercased() {
        case "travel":
            selectedCategoryType = .travel
        case "food", "food & dining":
            selectedCategoryType = .food
        case "services":
            selectedCategoryType = .services
        case "shopping":
            selectedCategoryType = .shopping
        case "healthcare":
            selectedCategoryType = .healthcare
        case "entertainment":
            selectedCategoryType = .entertainment
        default:
            selectedCategoryType = .other
        }
        
        // If it's a custom category, we'll use .other with the customCategoryId
        if category.isCustom {
            selectedCategoryType = .other
        }
    }
}

// MARK: - UIGestureRecognizerDelegate
extension EditCircleViewController {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        // Ensure touch.view is valid and is a UIView
        guard let touchView = touch.view as? UIView else {
            return false
        }
        
        // Don't dismiss if the tap is on the defaultImageView itself
        // Check if the touch is on a subview of the defaultImageView
        var currentView: UIView? = touchView
        while currentView != nil {
            if currentView is DefaultImageSelectionView {
                return false // Don't receive the tap, let the view handle it
            }
            currentView = currentView?.superview
        }
        return true // Dismiss for taps outside the defaultImageView
    }
}

// MARK: - UIImagePickerControllerDelegate
extension EditCircleViewController: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey : Any]) {
        if let editedImage = info[.editedImage] as? UIImage {
            selectedImage = editedImage
            selectedDefaultImageName = nil // Clear default image if photo is selected
        } else if let originalImage = info[.originalImage] as? UIImage {
            selectedImage = originalImage
            selectedDefaultImageName = nil // Clear default image if photo is selected
        }
        
        picker.dismiss(animated: true)
    }
    
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
    }
}