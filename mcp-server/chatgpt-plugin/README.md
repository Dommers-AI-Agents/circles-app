# FavCircles plugin package for the ChatGPT plugin directory

OpenAI's directory (platform.openai.com → Plugins) takes a ZIP with `plugin.json`
(listing text, review test cases, release notes) and `mcp.json` (our remote MCP
server and its OAuth). Rules read 2026-12-04 from developers.openai.com/plugins
(deploy/submission, deploy/app-review, deploy/submission-errors).

Build the ZIP (README stays out of it):

    cd mcp-server/chatgpt-plugin && zip -r -X favcircles-plugin.zip plugin.json mcp.json assets

- Domain verification: the portal gives a token; `npx wrangler secret put
  OPENAI_APPS_CHALLENGE` in `mcp-server/worker`, and
  `https://mcp.favcircles.com/.well-known/openai-apps-challenge` answers with it.
- Reviewer login and sign-in steps go in the portal (Review details), never in the ZIP.
- `review.demo_recording_url` must be a real video of FavCircles working in ChatGPT.
- A new release needs a new `version`. After approval, new or changed tools stay
  unavailable to users until the update passes review.
