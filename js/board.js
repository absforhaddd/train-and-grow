/**
 * Train and Grow - Interactive Chessboard & Live Match Controller
 * Supports:
 * - Tap-to-move & unified Pointer Events drag-to-move (touch + mouse)
 * - Visual-only < Backward / > Forward move inspection without altering live game
 * - Stockfish 19 Hint with crisp SVG arrows (straight + L-shaped Knight arrows)
 * - Safe Undo (reverts player move + bot reply, cancels in-flight search)
 * - Resign, Pawn Promotion picker, Board Flip, Captured pieces & Material diff
 * - Official PGN generation for History & 1-tap CBMR Game Review handoff
 */
(function (root) {
  'use strict';

  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const PIECE_GLYPHS = {
    w: { q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
    b: { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
  };

  class ChessBoardController {
    constructor(options) {
      this.boardEl = options.boardEl;
      this.arrowsSvgEl = options.arrowsSvgEl;
      this.Chess = options.Chess || root.Chess;
      this.pieces = options.pieces || root.TG_PIECES || {};
      this.sound = options.sound || null;
      this.engine = options.engine || null;
      this.legendBrain = options.legendBrain || null;

      // UI Callbacks wired by app.js in Phase 8
      this.onStateChange = options.onStateChange || (() => {});
      this.onGameOver = options.onGameOver || (() => {});
      this.onPromotionNeeded = options.onPromotionNeeded || null;
      this.onToast = options.onToast || (() => {});

      // Match state
      this.chess = new this.Chess();
      this.playerColor = 'w';
      this.orientation = 'w';
      this.matchConfig = null; // { mode: 'magnus'|'stockfish', botName, botRating, tierId, stockfishLevel }
      this.fenSnapshots = [this.chess.fen()];
      this.moveLog = []; // [{ san, from, to, color, flags, captured, promotion, source, phase, bookInfo }]
      this.viewPly = 0; // 0..moveLog.length (visual-only inspection cursor)
      this.selectedSq = null;
      this.legalTargets = [];
      this.hintMove = null; // { from, to }
      this.isBotThinking = false;
      this.isHintThinking = false;
      this.gameEnded = false;
      this.gameResult = null;
      this._matchToken = 0;

      // Persistent square DOM cache (prevents Android pointercancel on touch!)
      this._sqEls = Object.create(null);
      this._renderedOrientation = null;
      this._boardListenerBound = false;

      // Drag state
      this._dragState = null;
      this._activeGlides = [];
      this._boundBoardPointerDown = (e) => this._onBoardPointerDown(e);
      this._boundPointerMove = (e) => this._onPointerMove(e);
      this._boundPointerUp = (e) => this._onPointerUp(e);
    }

    /**
     * Starts a fresh match against either Magnus Carlsen or Stockfish 19.
     */
    startMatch(config) {
      this._matchToken++;
      if (this.engine) this.engine.cancelSearch();

      this.matchConfig = Object.assign({
        mode: 'magnus',
        botId: 'magnus-carlsen',
        botName: 'Magnus Carlsen',
        botRating: '2882',
        botAvatar: 'bots/avatars/magnus.svg',
        tierId: 'peak',
        stockfishLevel: 10,
        playerColor: 'w',
        matchId: null
      }, config || {});

      this.playerColor = this.matchConfig.playerColor === 'b' ? 'b' : 'w';
      this.orientation = this.playerColor;

      this.chess = new this.Chess();
      this.fenSnapshots = [this.chess.fen()];
      this.moveLog = [];
      this.viewPly = 0;
      this.selectedSq = null;
      this.legalTargets = [];
      this.hintMove = null;
      this.isBotThinking = false;
      this.isHintThinking = false;
      this.gameEnded = false;
      this.gameResult = null;

      this._clearGlides();
      if (this.sound) this.sound.play('gameStart');
      this.render();
      this._emitState();

      // If player chose Black, bot plays Move 1 immediately!
      if (this.playerColor === 'b') {
        this._triggerBotTurn();
      }
    }


    /**
     * Resumes a previously saved in-progress match from its official PGN.
     */
    resumeMatch(config, pgn) {
      this._matchToken++;
      if (this.engine) this.engine.cancelSearch();
      this._clearGlides();

      this.matchConfig = Object.assign({
        mode: 'magnus',
        botId: 'magnus-carlsen',
        botName: 'Magnus Carlsen',
        botRating: '2882',
        botAvatar: 'bots/avatars/magnus.svg',
        tierId: 'peak',
        stockfishLevel: 10,
        playerColor: 'w',
        matchId: null
      }, config || {});

      this.playerColor = this.matchConfig.playerColor === 'b' ? 'b' : 'w';
      this.orientation = this.playerColor;

      const loader = new this.Chess();
      if (pgn && pgn.trim()) {
        loader.load_pgn(pgn);
      }
      const verboseMoves = loader.history({ verbose: true });

      this.chess = new this.Chess();
      this.fenSnapshots = [this.chess.fen()];
      this.moveLog = [];
      for (const vm of verboseMoves) {
        const applied = this.chess.move({ from: vm.from, to: vm.to, promotion: vm.promotion });
        if (!applied) break;
        this.moveLog.push({
          san: applied.san,
          from: applied.from,
          to: applied.to,
          color: applied.color,
          flags: applied.flags,
          captured: applied.captured || null,
          promotion: applied.promotion || null,
          source: applied.color === this.playerColor ? 'player' : 'bot',
          phase: '',
          bookInfo: null
        });
        this.fenSnapshots.push(this.chess.fen());
      }

      this.viewPly = this.moveLog.length;
      this.selectedSq = null;
      this.legalTargets = [];
      this.hintMove = null;
      this.isBotThinking = false;
      this.isHintThinking = false;
      this.gameEnded = false;
      this.gameResult = null;

      this.render();
      this._emitState();

      if (!this._checkGameOver() && this.chess.turn() !== this.playerColor) {
        this._triggerBotTurn();
      }
    }

    isViewingLive() {
      return this.viewPly === this.moveLog.length;
    }

    flipBoard() {
      this.orientation = this.orientation === 'w' ? 'b' : 'w';
      this.render();
      this._emitState();
    }

    /**
     * Visual-only step backward (does NOT alter live match state).
     */
    stepBackward() {
      if (this.viewPly <= 0) return false;
      this.viewPly--;
      this.selectedSq = null;
      this.legalTargets = [];
      this.render();
      this._emitState();
      return true;
    }

    /**
     * Visual-only step forward back toward the live board.
     */
    stepForward() {
      if (this.viewPly >= this.moveLog.length) return false;
      this.viewPly++;
      this.selectedSq = null;
      this.legalTargets = [];
      this.render();
      this._emitState();
      return true;
    }

    jumpToPly(ply) {
      const clamped = Math.max(0, Math.min(this.moveLog.length, ply));
      this.viewPly = clamped;
      this.selectedSq = null;
      this.legalTargets = [];
      this.render();
      this._emitState();
    }

    jumpToLive() {
      this.jumpToPly(this.moveLog.length);
    }

    /**
     * Reverts player's last move (and bot's reply if bot already moved).
     */
    undoLastTurn() {
      if (this.gameEnded) return false;

      // Never undo the bot's opening move 1 when player is Black and hasn't moved yet
      const minPlies = this.playerColor === 'b' ? 1 : 0;
      if (this.moveLog.length <= minPlies) {
        this.onToast('Nothing to undo yet');
        return false;
      }

      // Cancel any running bot/hint search first
      this._matchToken++;
      if (this.engine) this.engine.cancelSearch();
      this.isBotThinking = false;
      this.isHintThinking = false;
      this.hintMove = null;
      this.selectedSq = null;
      this.legalTargets = [];

      // If it's currently player's turn, pop 2 plies (bot reply + player move).
      // If it's currently bot's turn, pop 1 ply (player's last move).
      let pliesToPop = this.chess.turn() === this.playerColor ? 2 : 1;
      if (this.moveLog.length - pliesToPop < minPlies) {
        pliesToPop = this.moveLog.length - minPlies;
      }

      for (let i = 0; i < pliesToPop; i++) {
        this.chess.undo();
        this.moveLog.pop();
        this.fenSnapshots.pop();
      }

      this.viewPly = this.moveLog.length;
      if (this.sound) this.sound.play('move');
      this.render();
      this._emitState();
      this.onToast('Move undone');
      return true;
    }

    /**
     * Requests a full-strength Stockfish 19 hint for the player's current turn.
     */
    async requestHint() {
      if (this.gameEnded || this.isBotThinking || this.isHintThinking) return null;
      if (this.chess.turn() !== this.playerColor) {
        this.onToast('Wait for your turn to get a hint');
        return null;
      }
      if (!this.isViewingLive()) {
        this.jumpToLive();
      }
      if (!this.engine) return null;

      const token = this._matchToken;
      this.isHintThinking = true;
      this._emitState();

      try {
        const res = await this.engine.getHint(this.chess.fen(), 450);
        if (token !== this._matchToken || res.cancelled || !res.uci) {
          return null;
        }
        this.hintMove = {
          from: res.uci.slice(0, 2),
          to: res.uci.slice(2, 4)
        };
        if (this.sound) this.sound.play('hint');
        this.render();
        this._emitState();
        return this.hintMove;
      } finally {
        if (token === this._matchToken) {
          this.isHintThinking = false;
          this._emitState();
        }
      }
    }

    /**
     * Resigns the current match cleanly and saves official PGN.
     */
    /**
     * Quietly aborts the active match (used when leaving to Home without resigning).
     */
    abortMatch() {
      this._matchToken++;
      if (this.engine) this.engine.cancelSearch();
      this.isBotThinking = false;
      this.isHintThinking = false;
      this.hintMove = null;
      this.selectedSq = null;
      this.legalTargets = [];
    }

    resign() {
      if (this.gameEnded) return false;
      this._matchToken++;
      if (this.engine) this.engine.cancelSearch();
      this.isBotThinking = false;
      this.isHintThinking = false;
      this.hintMove = null;
      this.selectedSq = null;
      this.legalTargets = [];

      const winner = this.playerColor === 'w' ? 'black' : 'white';
      this._finalizeGame(winner, 'Resignation');
      return true;
    }

    /**
     * Builds an official PGN string compatible with CBMR Game Review & all PGN readers.
     */
    exportPgn() {
      const now = new Date();
      const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
      const botLabel = this.matchConfig ? `${this.matchConfig.botName} (${this.matchConfig.botRating})` : 'Bot';
      const whiteName = this.playerColor === 'w' ? 'You' : botLabel;
      const blackName = this.playerColor === 'b' ? 'You' : botLabel;

      let resultTag = '*';
      if (this.gameResult) {
        if (this.gameResult.winner === 'white') resultTag = '1-0';
        else if (this.gameResult.winner === 'black') resultTag = '0-1';
        else resultTag = '1/2-1/2';
      }

      const headers = [
        `[Event "Train and Grow Match"]`,
        `[Site "Train and Grow Web App"]`,
        `[Date "${dateStr}"]`,
        `[Round "-"]`,
        `[White "${whiteName}"]`,
        `[Black "${blackName}"]`,
        `[Result "${resultTag}"]`
      ];
      if (this.gameResult && this.gameResult.reason) {
        headers.push(`[Termination "${this.gameResult.reason}"]`);
      }

      const moveTokens = [];
      for (let i = 0; i < this.moveLog.length; i++) {
        if (i % 2 === 0) {
          moveTokens.push(`${Math.floor(i / 2) + 1}.`);
        }
        moveTokens.push(this.moveLog[i].san);
      }
      if (resultTag !== '*') {
        moveTokens.push(resultTag);
      }

      return headers.join('\n') + '\n\n' + moveTokens.join(' ');
    }

    /**
     * Computes captured pieces & material advantage for the currently displayed FEN.
     */
    getMaterialSummary(fenStr) {
      const startCounts = {
        w: { q: 1, r: 2, b: 2, n: 2, p: 8 },
        b: { q: 1, r: 2, b: 2, n: 2, p: 8 }
      };
      const current = {
        w: { q: 0, r: 0, b: 0, n: 0, p: 0 },
        b: { q: 0, r: 0, b: 0, n: 0, p: 0 }
      };

      const boardPart = (fenStr || this.fenSnapshots[this.viewPly]).split(' ')[0];
      let whiteScore = 0;
      let blackScore = 0;

      for (let i = 0; i < boardPart.length; i++) {
        const ch = boardPart[i];
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
          const color = ch === ch.toUpperCase() ? 'w' : 'b';
          const type = ch.toLowerCase();
          if (type !== 'k') {
            current[color][type]++;
            if (color === 'w') whiteScore += PIECE_VALUES[type];
            else blackScore += PIECE_VALUES[type];
          }
        }
      }

      const capturedByWhite = [];
      const capturedByBlack = [];
      for (const t of ['q', 'r', 'b', 'n', 'p']) {
        const missingBlack = Math.max(0, startCounts.b[t] - current.b[t]);
        for (let k = 0; k < missingBlack; k++) capturedByWhite.push(PIECE_GLYPHS.b[t]);
        const missingWhite = Math.max(0, startCounts.w[t] - current.w[t]);
        for (let k = 0; k < missingWhite; k++) capturedByBlack.push(PIECE_GLYPHS.w[t]);
      }

      return {
        capturedByWhite: capturedByWhite.join(''),
        capturedByBlack: capturedByBlack.join(''),
        whiteAdvantage: Math.max(0, whiteScore - blackScore),
        blackAdvantage: Math.max(0, blackScore - whiteScore)
      };
    }

    /**
     * Attempts a human player move from -> to (handles promotion picker automatically).
     */
    async tryPlayerMove(from, to, viaDrag = false) {
      if (this.gameEnded || this.isBotThinking) return false;
      if (!this.isViewingLive()) {
        this.jumpToLive();
        this.onToast('Returned to live board');
        return false;
      }
      if (this.chess.turn() !== this.playerColor) return false;

      const matching = this.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
      if (matching.length === 0) {
        if (this.sound && from !== to) this.sound.play('illegal');
        return false;
      }

      let promotion;
      const token = this._matchToken;
      const isPromo = matching.some((m) => m.flags && m.flags.includes('p'));
      if (isPromo) {
        if (typeof this.onPromotionNeeded === 'function') {
          promotion = await this.onPromotionNeeded(this.playerColor);
          if (!promotion || token !== this._matchToken || this.gameEnded) return false;
        } else {
          promotion = 'q';
        }
      }

      return this._commitMove({ from, to, promotion }, { source: 'player', phase: 'player', bookInfo: null, animate: !viaDrag });
    }

    _commitMove(moveObj, meta = {}) {
      const wasLive = this.isViewingLive();
      const mv = this.chess.move(moveObj);
      if (!mv) return false;

      this.moveLog.push({
        san: mv.san,
        from: mv.from,
        to: mv.to,
        color: mv.color,
        flags: mv.flags,
        captured: mv.captured || null,
        promotion: mv.promotion || null,
        source: meta.source || 'player',
        phase: meta.phase || '',
        bookInfo: meta.bookInfo || null
      });
      this.fenSnapshots.push(this.chess.fen());
      // Keep user's visual inspection cursor intact if they stepped back while bot was thinking
      if (wasLive || meta.source === 'player') {
        this.viewPly = this.moveLog.length;
      }
      this.selectedSq = null;
      this.legalTargets = [];
      this.hintMove = null;

      const shouldAnimate = meta.animate !== false && (wasLive || meta.source === 'player');
      this.render();
      if (shouldAnimate) {
        this._animateMoveGlide(mv);
        setTimeout(() => this._playMoveSound(mv), 115);
      } else {
        this._playMoveSound(mv);
      }
      this._emitState();

      if (this._checkGameOver()) {
        return true;
      }

      if (this.chess.turn() !== this.playerColor) {
        this._triggerBotTurn();
      }
      return true;
    }

    _playMoveSound(mv) {
      if (!this.sound) return;
      if (this.chess.in_check()) {
        this.sound.play('check');
      } else if (mv.promotion) {
        this.sound.play('promote');
      } else if (mv.flags && (mv.flags.includes('k') || mv.flags.includes('q'))) {
        this.sound.play('castle');
      } else if (mv.captured) {
        this.sound.play('capture');
      } else {
        this.sound.play('move');
      }
    }

    _checkGameOver() {
      if (!this.chess.game_over()) return false;

      if (this.chess.in_checkmate()) {
        const winner = this.chess.turn() === 'w' ? 'black' : 'white';
        this._finalizeGame(winner, 'Checkmate');
      } else if (this.chess.in_stalemate()) {
        this._finalizeGame('draw', 'Stalemate');
      } else if (this.chess.in_threefold_repetition()) {
        this._finalizeGame('draw', 'Threefold Repetition');
      } else if (this.chess.insufficient_material()) {
        this._finalizeGame('draw', 'Insufficient Material');
      } else {
        this._finalizeGame('draw', '50-Move Rule');
      }
      return true;
    }

    _finalizeGame(winner, reason) {
      this.gameEnded = true;
      const playerWon = (winner === 'white' && this.playerColor === 'w') ||
                        (winner === 'black' && this.playerColor === 'b');
      const outcome = winner === 'draw' ? 'draw' : (playerWon ? 'win' : 'loss');

      this.gameResult = {
        winner,
        outcome,
        reason,
        pgn: '',
        plies: this.moveLog.length
      };
      this.gameResult.pgn = this.exportPgn();

      if (this.sound) {
        if (outcome === 'win') this.sound.play('victory');
        else if (outcome === 'loss') this.sound.play('defeat');
        else this.sound.play('draw');
      }

      this.render();
      this._emitState();
      this.onGameOver(this.gameResult, this.matchConfig);
    }

    async _triggerBotTurn() {
      if (this.gameEnded || !this.engine) return;
      const token = this._matchToken;
      this.isBotThinking = true;
      this._emitState();

      try {
        // Brief natural human feel delay on instant book moves so pieces don't teleport
        const startTime = Date.now();
        let res;

        if (this.matchConfig.mode === 'magnus' && this.legendBrain) {
          res = await this.legendBrain.chooseMove(this.chess, this.engine, this.matchConfig.tierId || 'peak');
        } else {
          res = await this.engine.getDirectMove(this.chess.fen(), {
            skillLevel: this.matchConfig.stockfishLevel != null ? this.matchConfig.stockfishLevel : 10
          });
        }

        if (token !== this._matchToken || !res || res.cancelled || !res.uci) {
          return;
        }

        const elapsed = Date.now() - startTime;
        const isFirstMove = this.moveLog.length === 0;
        const minThinkMs = isFirstMove ? 750 : (1150 + Math.floor(Math.random() * 600));
        if (elapsed < minThinkMs) {
          await new Promise((r) => setTimeout(r, minThinkMs - elapsed));
        }
        if (token !== this._matchToken) return;

        this.isBotThinking = false;
        this._commitMove(
          {
            from: res.uci.slice(0, 2),
            to: res.uci.slice(2, 4),
            promotion: res.uci.length > 4 ? res.uci[4] : undefined
          },
          {
            source: res.source || 'stockfish',
            phase: res.phase || 'engine',
            bookInfo: res.bookInfo || null
          }
        );
      } catch (err) {
        console.error('[ChessBoardController] Bot move error:', err);
        if (token === this._matchToken) {
          this.isBotThinking = false;
          this._emitState();
          this.onToast('Engine hiccup, please try again');
        }
      }
    }

    // =========================================================================
    // Rendering & Pointer Interaction (Tap + Drag)
    // =========================================================================
    _clearGlides() {
      if (!this._activeGlides) return;
      for (const g of this._activeGlides) {
        if (g.timer) clearTimeout(g.timer);
        if (g.el && g.el.parentNode) g.el.parentNode.removeChild(g.el);
        if (g.targetWrap) g.targetWrap.style.opacity = '';
      }
      this._activeGlides = [];
    }

    _animatePieceSquare(fromSq, toSq, pieceKey, durationMs = 235) {
      if (!this.boardEl) return;
      const fromEl = this.boardEl.querySelector(`[data-sq="${fromSq}"]`);
      const toEl = this.boardEl.querySelector(`[data-sq="${toSq}"]`);
      if (!fromEl || !toEl) return;

      const boardRect = this.boardEl.getBoundingClientRect();
      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();
      if (!fromRect.width || !toRect.width) return;

      const targetWrap = toEl.querySelector('.piece-wrap');
      if (targetWrap) targetWrap.style.opacity = '0';

      const flyer = document.createElement('div');
      flyer.className = 'piece-glide';
      flyer.style.width = `${fromRect.width}px`;
      flyer.style.height = `${fromRect.height}px`;
      flyer.style.left = `${fromRect.left - boardRect.left}px`;
      flyer.style.top = `${fromRect.top - boardRect.top}px`;
      flyer.innerHTML = this.pieces[pieceKey] || '';
      this.boardEl.appendChild(flyer);

      flyer.getBoundingClientRect();
      const dx = toRect.left - fromRect.left;
      const dy = toRect.top - fromRect.top;
      flyer.style.transition = `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
      flyer.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;

      const record = { el: flyer, targetWrap, timer: null };
      const finish = () => {
        if (record.timer) {
          clearTimeout(record.timer);
          record.timer = null;
        }
        if (flyer.parentNode) flyer.parentNode.removeChild(flyer);
        if (targetWrap) targetWrap.style.opacity = '';
        this._activeGlides = this._activeGlides.filter((g) => g !== record);
      };
      flyer.addEventListener('transitionend', finish, { once: true });
      record.timer = setTimeout(finish, durationMs + 70);
      this._activeGlides.push(record);
    }

    _animateMoveGlide(mv) {
      if (!mv || !this.boardEl) return;
      this._clearGlides();
      const pieceType = (mv.promotion || mv.piece || 'p').toUpperCase();
      const pieceKey = mv.color + pieceType;
      this._animatePieceSquare(mv.from, mv.to, pieceKey, 235);

      if (mv.flags && (mv.flags.includes('k') || mv.flags.includes('q'))) {
        const rank = mv.color === 'w' ? '1' : '8';
        if (mv.flags.includes('k')) {
          this._animatePieceSquare('h' + rank, 'f' + rank, mv.color + 'R', 235);
        } else {
          this._animatePieceSquare('a' + rank, 'd' + rank, mv.color + 'R', 235);
        }
      }
    }

    _ensureBoardGrid() {
      if (!this.boardEl) return;
      if (!this._boardListenerBound) {
        this.boardEl.addEventListener('pointerdown', this._boundBoardPointerDown);
        this._boardListenerBound = true;
      }
      if (this._renderedOrientation === this.orientation && Object.keys(this._sqEls).length === 64) {
        return;
      }

      const ranksOrder = this.orientation === 'w' ? RANKS : [...RANKS].reverse();
      const filesOrder = this.orientation === 'w' ? FILES : [...FILES].reverse();

      this._clearGlides();
      this.boardEl.innerHTML = '';
      this._sqEls = Object.create(null);
      const frag = document.createDocumentFragment();

      for (let rIdx = 0; rIdx < 8; rIdx++) {
        for (let fIdx = 0; fIdx < 8; fIdx++) {
          const file = filesOrder[fIdx];
          const rank = ranksOrder[rIdx];
          const sqName = file + rank;
          const isLight = (FILES.indexOf(file) + RANKS.indexOf(rank)) % 2 === 0;

          const sqEl = document.createElement('div');
          sqEl.className = `sq ${isLight ? 'sq-light' : 'sq-dark'}`;
          sqEl.dataset.sq = sqName;
          sqEl.dataset.piece = '';

          if (fIdx === 0) {
            const rSpan = document.createElement('span');
            rSpan.className = 'coord-rank';
            rSpan.textContent = rank;
            sqEl.appendChild(rSpan);
          }
          if (rIdx === 7) {
            const fSpan = document.createElement('span');
            fSpan.className = 'coord-file';
            fSpan.textContent = file;
            sqEl.appendChild(fSpan);
          }

          this._sqEls[sqName] = sqEl;
          frag.appendChild(sqEl);
        }
      }

      this.boardEl.appendChild(frag);
      this._renderedOrientation = this.orientation;
    }

    _syncSelectionVisuals() {
      const isLive = this.isViewingLive();
      const targetSet = new Set(this.legalTargets.map((m) => m.to));

      for (const sqName in this._sqEls) {
        const sqEl = this._sqEls[sqName];
        sqEl.classList.toggle('selected', isLive && this.selectedSq === sqName);

        const existingInd = sqEl.querySelector('.legal-dot, .legal-capture');
        const shouldShow = isLive && targetSet.has(sqName);
        if (shouldShow) {
          const hasPiece = !!sqEl.dataset.piece;
          const desiredClass = hasPiece ? 'legal-capture' : 'legal-dot';
          if (!existingInd) {
            const ind = document.createElement('div');
            ind.className = desiredClass;
            sqEl.appendChild(ind);
          } else if (existingInd.className !== desiredClass) {
            existingInd.className = desiredClass;
          }
        } else if (existingInd) {
          existingInd.remove();
        }
      }
    }

    render() {
      if (!this.boardEl) return;
      this._ensureBoardGrid();
      this._clearGlides();

      const displayFen = this.fenSnapshots[this.viewPly] || this.chess.fen();
      const viewChess = new this.Chess(displayFen);
      const lastMove = this.viewPly > 0 ? this.moveLog[this.viewPly - 1] : null;
      const isLive = this.isViewingLive();

      // Find king in check on displayed board
      let checkSq = null;
      if (viewChess.in_check()) {
        const turnColor = viewChess.turn();
        const boardArr = viewChess.board();
        for (let r = 0; r < 8; r++) {
          for (let c = 0; c < 8; c++) {
            const p = boardArr[r][c];
            if (p && p.type === 'k' && p.color === turnColor) {
              checkSq = FILES[c] + RANKS[r];
            }
          }
        }
      }

      const targetSet = new Set(this.legalTargets.map((m) => m.to));

      for (const sqName in this._sqEls) {
        const sqEl = this._sqEls[sqName];
        sqEl.classList.toggle('last-move', !!(lastMove && (lastMove.from === sqName || lastMove.to === sqName)));
        sqEl.classList.toggle('selected', isLive && this.selectedSq === sqName);
        sqEl.classList.toggle('hint-from', !!(isLive && this.hintMove && this.hintMove.from === sqName));
        sqEl.classList.toggle('hint-to', !!(isLive && this.hintMove && this.hintMove.to === sqName));
        sqEl.classList.toggle('in-check', checkSq === sqName);

        const piece = viewChess.get(sqName);
        const pieceKey = piece ? (piece.color + piece.type.toUpperCase()) : '';

        // Update piece SVG in-place ONLY when changed (preserves DOM stability!)
        let wrap = sqEl.querySelector('.piece-wrap');
        if (pieceKey) {
          if (sqEl.dataset.piece !== pieceKey || !wrap) {
            if (!wrap) {
              wrap = document.createElement('div');
              wrap.className = 'piece-wrap';
              sqEl.appendChild(wrap);
            }
            wrap.innerHTML = this.pieces[pieceKey] || '';
            sqEl.dataset.piece = pieceKey;
          }
          wrap.style.opacity = '';
        } else {
          if (wrap) wrap.remove();
          sqEl.dataset.piece = '';
        }

        // Update legal move dot / capture ring in-place
        const existingInd = sqEl.querySelector('.legal-dot, .legal-capture');
        const shouldShow = isLive && targetSet.has(sqName);
        if (shouldShow) {
          const desiredClass = pieceKey ? 'legal-capture' : 'legal-dot';
          if (!existingInd) {
            const ind = document.createElement('div');
            ind.className = desiredClass;
            sqEl.appendChild(ind);
          } else if (existingInd.className !== desiredClass) {
            existingInd.className = desiredClass;
          }
        } else if (existingInd) {
          existingInd.remove();
        }
      }

      this._renderHintArrow();
    }

    _sqToCenter(sq) {
      const fIdx = FILES.indexOf(sq[0]);
      const rIdx = RANKS.indexOf(sq[1]);
      const col = this.orientation === 'w' ? fIdx : 7 - fIdx;
      const row = this.orientation === 'w' ? rIdx : 7 - rIdx;
      return { x: col * 100 + 50, y: row * 100 + 50 };
    }

    _renderHintArrow() {
      if (!this.arrowsSvgEl) return;
      this.arrowsSvgEl.innerHTML = '';
      if (!this.isViewingLive() || !this.hintMove) return;

      const a = this._sqToCenter(this.hintMove.from);
      const b = this._sqToCenter(this.hintMove.to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const isKnight = (Math.abs(dx) === 100 && Math.abs(dy) === 200) ||
                       (Math.abs(dx) === 200 && Math.abs(dy) === 100);

      const defs = `<defs><marker id="tgHintHead" markerWidth="4.2" markerHeight="4.2" refX="2.6" refY="2.1" orient="auto"><polygon points="0 0, 4.2 2.1, 0 4.2" fill="#4cc2ff"/></marker></defs>`;

      if (isKnight) {
        const elbowX = Math.abs(dx) > Math.abs(dy) ? b.x : a.x;
        const elbowY = Math.abs(dx) > Math.abs(dy) ? a.y : b.y;
        const shorten = 22;
        const endX = b.x - Math.sign(b.x - elbowX) * shorten;
        const endY = b.y - Math.sign(b.y - elbowY) * shorten;
        this.arrowsSvgEl.innerHTML = `${defs}<path d="M ${a.x} ${a.y} L ${elbowX} ${elbowY} L ${endX} ${endY}" fill="none" stroke="#4cc2ff" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" marker-end="url(#tgHintHead)"/>`;
      } else {
        const len = Math.hypot(dx, dy) || 1;
        const shorten = 26;
        const x2 = b.x - (dx / len) * shorten;
        const y2 = b.y - (dy / len) * shorten;
        this.arrowsSvgEl.innerHTML = `${defs}<line x1="${a.x}" y1="${a.y}" x2="${x2}" y2="${y2}" stroke="#4cc2ff" stroke-width="18" stroke-linecap="round" opacity="0.88" marker-end="url(#tgHintHead)"/>`;
      }
    }

    _onBoardPointerDown(e) {
      if (e.button !== undefined && e.button !== 0) return;
      if (this.sound) this.sound.unlock();

      const sqName = this._squareFromPoint(e.clientX, e.clientY);
      if (!sqName) return;

      if (this.gameEnded || this.isBotThinking) return;

      if (!this.isViewingLive()) {
        this.jumpToLive();
        this.onToast('Returned to live board');
        return;
      }

      if (this.chess.turn() !== this.playerColor) return;

      // Case 1: Tapping a legal target square while a piece is already selected
      if (this.selectedSq && this.legalTargets.some((m) => m.to === sqName)) {
        e.preventDefault();
        this.tryPlayerMove(this.selectedSq, sqName, false);
        return;
      }

      const piece = this.chess.get(sqName);

      // Case 2: Tapping or starting hold-and-drag on player's own piece
      if (piece && piece.color === this.playerColor) {
        e.preventDefault();
        const wasSame = this.selectedSq === sqName;
        this.selectedSq = sqName;
        this.legalTargets = this.chess.moves({ square: sqName, verbose: true });
        // Update highlights in-place WITHOUT tearing down the DOM!
        this._syncSelectionVisuals();

        const sqEl = this._sqEls[sqName];
        const rect = sqEl ? sqEl.getBoundingClientRect() : { width: 52, height: 52 };
        this._dragState = {
          pointerId: e.pointerId,
          from: sqName,
          pieceKey: piece.color + piece.type.toUpperCase(),
          startX: e.clientX,
          startY: e.clientY,
          size: rect.width,
          isTouch: e.pointerType === 'touch',
          dragging: false,
          wasSame,
          hoverSq: null,
          ghostEl: null
        };

        try {
          if (this.boardEl && this.boardEl.setPointerCapture) {
            this.boardEl.setPointerCapture(e.pointerId);
          }
        } catch (_) {}

        window.addEventListener('pointermove', this._boundPointerMove, { passive: false });
        window.addEventListener('pointerup', this._boundPointerUp);
        window.addEventListener('pointercancel', this._boundPointerUp);
        return;
      }

      // Case 3: Tapping an empty/unrelated square clears selection
      if (this.selectedSq) {
        this.selectedSq = null;
        this.legalTargets = [];
        this._syncSelectionVisuals();
      }
    }

    _updateDragHover(sqName) {
      if (!this._dragState || this._dragState.hoverSq === sqName) return;
      if (this._dragState.hoverSq && this._sqEls[this._dragState.hoverSq]) {
        this._sqEls[this._dragState.hoverSq].classList.remove('sq-drag-hover');
      }
      this._dragState.hoverSq = sqName;
      if (sqName && this._sqEls[sqName]) {
        this._sqEls[sqName].classList.add('sq-drag-hover');
      }
    }

    _onPointerMove(e) {
      if (!this._dragState || e.pointerId !== this._dragState.pointerId) return;
      if (e.cancelable) e.preventDefault();
      const ds = this._dragState;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      const liftY = ds.isTouch ? -ds.size * 0.42 : 0;

      if (!ds.dragging && Math.hypot(dx, dy) > 4) {
        ds.dragging = true;
        const scale = ds.isTouch ? 1.38 : 1.15;
        const ghost = document.createElement('div');
        ghost.className = 'drag-ghost' + (ds.isTouch ? ' drag-ghost-touch' : '');
        ghost.style.width = `${ds.size * scale}px`;
        ghost.style.height = `${ds.size * scale}px`;
        ghost.innerHTML = (ds.isTouch ? '<div class="drag-halo"></div>' : '') + (this.pieces[ds.pieceKey] || '');
        document.body.appendChild(ghost);
        ds.ghostEl = ghost;

        const orig = this._sqEls[ds.from]?.querySelector('.piece-wrap');
        if (orig) orig.style.opacity = '0.22';
      }

      if (ds.ghostEl) {
        const targetX = e.clientX;
        const targetY = e.clientY + liftY;
        ds.ghostEl.style.left = `${targetX}px`;
        ds.ghostEl.style.top = `${targetY}px`;
        const hoverSq = this._squareFromPoint(targetX, targetY);
        this._updateDragHover(hoverSq);
      }
    }

    _onPointerUp(e) {
      if (!this._dragState) return;
      if (e.pointerId !== undefined && e.pointerId !== this._dragState.pointerId) return;

      window.removeEventListener('pointermove', this._boundPointerMove);
      window.removeEventListener('pointerup', this._boundPointerUp);
      window.removeEventListener('pointercancel', this._boundPointerUp);

      const ds = this._dragState;
      try {
        if (this.boardEl && this.boardEl.hasPointerCapture && this.boardEl.hasPointerCapture(ds.pointerId)) {
          this.boardEl.releasePointerCapture(ds.pointerId);
        }
      } catch (_) {}

      this._updateDragHover(null);
      this._dragState = null;

      if (ds.ghostEl && ds.ghostEl.parentNode) {
        ds.ghostEl.parentNode.removeChild(ds.ghostEl);
      }

      const orig = this._sqEls[ds.from]?.querySelector('.piece-wrap');
      if (orig) orig.style.opacity = '';

      if (ds.dragging) {
        const liftY = ds.isTouch ? -ds.size * 0.42 : 0;
        const dropSq = this._squareFromPoint(e.clientX, e.clientY + liftY);
        if (dropSq && dropSq !== ds.from) {
          Promise.resolve(this.tryPlayerMove(ds.from, dropSq, true)).then((ok) => {
            if (!ok) this._syncSelectionVisuals();
          });
        } else {
          this._syncSelectionVisuals();
        }
      } else if (ds.wasSame) {
        this.selectedSq = null;
        this.legalTargets = [];
        this._syncSelectionVisuals();
      }
    }

    _squareFromPoint(clientX, clientY) {
      if (!this.boardEl) return null;
      const rect = this.boardEl.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
        return null;
      }
      const col = Math.floor(((clientX - rect.left) / rect.width) * 8);
      const row = Math.floor(((clientY - rect.top) / rect.height) * 8);
      if (col < 0 || col > 7 || row < 0 || row > 7) return null;
      const file = this.orientation === 'w' ? FILES[col] : FILES[7 - col];
      const rank = this.orientation === 'w' ? RANKS[row] : RANKS[7 - row];
      return file + rank;
    }

    _emitState() {
      const displayFen = this.fenSnapshots[this.viewPly] || this.chess.fen();
      const latestBotMove = [...this.moveLog].reverse().find((m) => m.color !== this.playerColor) || null;
      this.onStateChange({
        matchConfig: this.matchConfig,
        playerColor: this.playerColor,
        orientation: this.orientation,
        turn: this.chess.turn(),
        moveLog: this.moveLog,
        viewPly: this.viewPly,
        totalPlies: this.moveLog.length,
        isViewingLive: this.isViewingLive(),
        isBotThinking: this.isBotThinking,
        isHintThinking: this.isHintThinking,
        gameEnded: this.gameEnded,
        gameResult: this.gameResult,
        latestBotMove,
        material: this.getMaterialSummary(displayFen)
      });
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ChessBoardController };
  } else {
    root.ChessBoardController = ChessBoardController;
  }
})(typeof window !== 'undefined' ? window : globalThis);
