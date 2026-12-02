# "Run FavCircles from your AI assistant" (76 s, 1920x1080)

Wes, 2026-12-02: "a new short video showing how to use an AI Chatbot (Claude,
ChatGPT, Muse) to interact and manage your FavCircles account."

Connect once → ask what circles you have → make a circle and add a place →
make it private → a store owner sets hours. Output:
`../favcircles-ai-assistant-76s.mp4`, live at
favcircles.com/videos/ai-assistant.mp4.

    cd beats && python gen.py     # narration (edge-tts Ava)
    python3 build.py              # out/favcircles-ai-assistant.mp4

## What is real and what is drawn

- **Real:** every request was run through the connector
  (`mcp.favcircles.com/mcp`) as the demo account demo-sam, with a short-lived
  token from `mcp-server/scripts/mint-token.cjs`, and the replies in the chat
  are what the connector answered. The phone on the right is the app on the
  demo simulator, filmed right after each request (`raw/*.mp4`).
  `art/connect.png` is the live connect page (a client registered through
  `/register`, then `/authorize` in headless Chrome).
- **Drawn:** the chat panel. It is a plain panel labelled "Your AI assistant",
  not a capture of Claude or ChatGPT and not styled like either. A real
  capture needs someone signed in to that assistant with a demo account.
- **Connect step (Wes, 2026-12-02):** "I simply told muse to connect and it
  found the mcp connector and made the call itself. I signed in with my
  FavCircles info and it worked. The others should be the same." So the video
  says: tell your assistant to connect to your FavCircles account, then sign
  in; the address is the fallback for when it asks or for Settings →
  Connectors. Muse is Wes's first-hand result. Claude and ChatGPT connecting
  from a chat request alone is his expectation, not yet tried; their published
  route is adding a custom connector in settings.

## Left on the demo data

demo-sam has a private circle "Date Night" with Beef 'N Bottle Steakhouse;
Sal's Bakery (Demo) hours are Mon–Fri 7–6, Sat 8–2, Sun closed. For a retake
of the "make" scene, delete the circle first.
