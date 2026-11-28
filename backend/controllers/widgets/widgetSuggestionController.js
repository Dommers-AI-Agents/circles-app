// backend/controllers/widgets/widgetSuggestionController.js
// "Suggest a widget" from the Manage sheet: see services/widgetSuggestionService.js.
const { sendServiceError } = require('../../utils/serviceError');
const { submitSuggestion } = require('../../services/widgetSuggestionService');

// @desc    Send a widget idea to the team
// @route   POST /api/widgets/suggestions
// @access  Private
exports.submit = async (req, res) => {
  try {
    const data = await submitSuggestion(req.user, req.body);
    res.json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error, { log: '❌ widget suggestion failed', fallbackMessage: "Couldn't send your idea. Please try again." });
  }
};
