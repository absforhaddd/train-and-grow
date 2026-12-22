# Train and Grow Chess

A mobile-first, desktop-ready, 100% static web chess app combining a **Magnus Carlsen Classical AI Bot**, a **Stockfish 19 NNUE Engine Bot (Levels 0 to 20)**, local PGN match history, and an integrated **Game Review / PGN Analyzer** in one zero-backend repository.

## Features

- **Magnus Carlsen Bot (3-Phase AI Brain):**
  - **Opening Phase:** Powered by **1,791 verified FIDE Classical games** (2001 to 2026, strictly filtered to exclude blitz, bullet, rapid, and online time-pressure games), compiled into **16,003 unique positions** (`bots/books/magnus-carlsen.json`) covering both White and Black repertoires.
  - **Middlegame Style Scorer (Peak 2882):** Queries Stockfish 19 (`MultiPV 4`) and favors Magnus-style traits (active pieces, central control, avoiding premature draws and threefold repetitions when equal or better, keeping queens to press small edges, and simplifying cleanly when winning).
  - **Endgame Grinder:** Detects sparse, queenless, and rook-and-pawn endgames automatically and switches to deeper precision mode.
  - **4 Strength Tiers:** Peak Magnus (`2882`), Master Magnus (`2000`), Club Magnus (`1400`), and Training Magnus (`800`).
- **Stockfish 19 NNUE Bot:**
  - Direct, fast moves powered by **Stockfish 19.0.1 Lite Single-Threaded WebAssembly** with embedded **SFNNv16 NNUE** running locally in a Web Worker.
  - Adjustable **Skill Level 0 to 20** (`~400` to `~3550` Elo) with White, Random, or Black color selection.
- **Interactive Mobile-First Board & Controls:**
  - Smooth **tap-to-move** and **drag-to-move** on touchscreens and mouse, with legal move dots, capture rings, yellow last-move highlights, check glow, and pawn promotion picker.
  - **Visual-Only `<` Backward and `>` Forward Arrows:** Step back to inspect earlier moves at any time without affecting the live match.
  - **Stockfish 19 Hint:** Highlights the top suggested move with a tactical arrow (including L-shaped Knight arrows).
  - **Safe Undo, Resign, Board Flip & Web Audio SFX:** Undo rolls back your move plus the bot's reply; 11 synthesized chess sound effects with zero external audio files.
- **Local Match History & 1-Tap Game Review:**
  - Every finished match is saved privately on your device (`localStorage`) in official PGN format with **Copy PGN**, **Download `.pgn`**, **Delete**, and **1-Tap Game Review**.
  - Built-in **CBMR Game Review (`review.html`)** uses the same local Stockfish 19 engine for move-by-move accuracy, eval bar, and tactical arrows.
- **Installable Mobile PWA:** Includes `manifest.json` so you can add **Train and Grow** directly to your phone's home screen.

## Project Structure

```text
.
├── index.html                          # Main Play, Home, Setup Modals & History app
├── review.html                         # Merged CBMR Game Review / PGN Analyzer
├── manifest.json                       # PWA manifest for mobile home-screen install
├── .nojekyll                           # Disables Jekyll processing on GitHub Pages
├── css/
│   └── style.css                       # Mobile-first & desktop dark-mode design system
├── js/
│   ├── app.js                          # App shell, modals, navigation & keyboard shortcuts
│   ├── board.js                        # Interactive board, tap/drag, hints, undo & PGN export
│   ├── engine.js                       # Stockfish 19 Web Worker UCI controller
│   ├── magnus-brain.js                 # 3-phase Legend AI brain
│   ├── history.js                      # Local match history & 1-tap Review handoff
│   ├── pieces.js                       # Offline Neo-Staunton vector SVG chess pieces
│   ├── sounds.js                       # Web Audio API tactile chess sound synthesizer
│   └── vendor/chess.js                 # Bundled chess.js v0.10.3 rules engine
├── engine/
│   ├── stockfish-19-lite-single.js     # Stockfish 19.0.1 Lite WASM loader
│   ├── stockfish-19-lite-single.wasm   # Stockfish 19.0.1 Lite WASM + SFNNv16 NNUE
│   ├── LICENSE-GPL3.txt                # GNU GPL v3.0 license
│   └── SOURCE.txt                      # Engine build & upstream source notes
├── bots/
│   ├── bots.json                       # Plug-and-play bot registry
│   ├── avatars/                        # Custom vector bot & player avatars
│   ├── books/magnus-carlsen.json       # Compiled Magnus FIDE Classical opening book
│   └── pgn/magnus-classical-clean.pgn  # Cleaned 1,791-game Classical PGN archive
└── assets/
    ├── logo.svg                        # Train and Grow splash & brand emblem
    └── icon.svg                        # PWA app icon
```

## Adding Future Legend Bots

**Train and Grow** reads its bot roster dynamically from `bots/bots.json`. To add a new player (such as Javokhir Sindarov, Bobby Fischer, or Garry Kasparov):

1. Place their compiled opening book JSON in `bots/books/<player-id>.json`.
2. Add an avatar SVG/PNG in `bots/avatars/<player-id>.svg`.
3. Add a new entry under `"bots"` in `bots/bots.json` pointing to `bookUrl` and `avatar`.

No changes to `index.html`, `app.js`, or `board.js` are required.

## Hosting ($0 Static Deployment)

This repository is 100% static HTML, CSS, JavaScript, JSON, and WebAssembly with zero backend server required. Upload the files to any free static host (such as **GitHub Pages**, **Render Static Site**, **Cloudflare Pages**, or **Vercel**) and serve over HTTPS/HTTP.

> Note: Because browsers block Web Workers on raw `file://` URLs, always open the app through a live web host or a local HTTP server (for example `python3 -m http.server 8000`).

## Credits & Licensing

- **Chess Engine:** [Stockfish 19](https://stockfishchess.org/) compiled via [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js) (`stockfish@19.0.1`, GNU GPL v3.0 — see `engine/LICENSE-GPL3.txt`).
- **Chess Rules:** `chess.js` v0.10.3 (BSD-2-Clause).
- **Classical PGN Data:** Curated from public FIDE Classical archives (PGN Mentor and The Week in Chess).
