/**
 * Train and Grow — Main App Controller
 * Connects Minimal Home, Continue Match, Spring Modals, Zero-Scroll Play View,
 * Move-1 Auto-Save History, Authentic Wooden Sounds, Stockfish 19 & Magnus Book.
 */
(function () {
  'use strict';

  const SF_EST_ELO = [
    400, 550, 700, 850, 1000, 1150, 1300, 1450, 1600, 1750,
    1900, 2050, 2200, 2350, 2500, 2650, 2800, 2950, 3100, 3300, 3550
  ];

  const state = {
    botsConfig: { bots: [] },
    loadedBooks: new Map(), // botId -> LegendBrain
    engine: null,
    sound: new window.SoundEngine(),
    board: null,
    currentView: 'home',
    selectedSetupBot: null,
    selectedTierId: 'peak',
    selectedSfLevel: 10,
    selectedColorPref: 'w',
    lastFinishedPgn: '',
    promoResolver: null,
    isLaunchingMatch: false
  };

  const $ = (id) => document.getElementById(id);

  // ===========================================================================
  // Helpers
  // ===========================================================================
  let toastTimer = null;
  function showToast(msg, duration = 2200) {
    const container = $('toast-container');
    if (!container) return;
    container.innerHTML = `<div class="toast">${escapeHtml(msg)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      container.innerHTML = '';
    }, duration);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ===========================================================================
  // View Navigation (Smooth Spring Transitions + Smart Play Tab)
  // ===========================================================================
  function switchView(viewName) {
    // Pure view switcher ONLY — never triggers resumeSavedMatch() recursively!
    state.currentView = viewName;
    document.body.classList.toggle('in-play-view', viewName === 'play');

    ['home', 'play', 'history'].forEach((v) => {
      const el = $(`view-${v}`);
      if (!el) return;
      const isTarget = v === viewName;
      el.classList.toggle('hidden', !isTarget);
      if (isTarget) {
        el.classList.remove('view-enter');
        void el.offsetWidth;
        el.classList.add('view-enter');
      }
    });

    document.querySelectorAll('.nav-tab[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    if (viewName === 'home') {
      renderHomeStats();
      renderContinueBanner();
    } else if (viewName === 'history') {
      renderHistory();
    } else if (viewName === 'play' && state.board) {
      state.board.render();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ===========================================================================
  // Engine & Legend Book Lazy Loading
  // ===========================================================================
  async function ensureEngine() {
    if (!state.engine) {
      state.engine = new window.StockfishEngine({
        workerUrl: 'engine/stockfish-19-lite-single.js',
        hashMb: 16
      });
    }
    if (!state.engine.ready) {
      setStatusPill('Loading engine...', true, false);
      await state.engine.init();
    }
    return state.engine;
  }

  async function ensureLegendBrain(botCfg) {
    if (state.loadedBooks.has(botCfg.id)) {
      return state.loadedBooks.get(botCfg.id);
    }
    setStatusPill('Loading book...', true, false);
    const resp = await fetch(botCfg.bookUrl);
    if (!resp.ok) throw new Error(`Could not load book: ${botCfg.bookUrl}`);
    const bookData = await resp.json();
    const brain = new window.LegendBrain(botCfg, bookData, window.Chess);
    state.loadedBooks.set(botCfg.id, brain);
    return brain;
  }

  function ensureBoardInstance(engine, legendBrain) {
    if (!state.board) {
      state.board = new window.ChessBoardController({
        boardEl: $('chessboard-grid'),
        arrowsSvgEl: $('board-arrows-svg'),
        Chess: window.Chess,
        pieces: window.TG_PIECES,
        sound: state.sound,
        engine,
        legendBrain,
        onStateChange: handleBoardStateChange,
        onGameOver: handleGameOver,
        onPromotionNeeded: openPromotionModal,
        onToast: showToast
      });
    } else {
      state.board.engine = engine;
      state.board.legendBrain = legendBrain;
    }
    return state.board;
  }

  // ===========================================================================
  // Home Screen: Opponents, Stats & Continue Match Banner
  // ===========================================================================
  async function loadBotsRegistry() {
    try {
      const res = await fetch('bots/bots.json');
      if (!res.ok) throw new Error('Registry fetch failed');
      state.botsConfig = await res.json();
    } catch (err) {
      console.error('Failed to load bots.json:', err);
      state.botsConfig = { bots: [] };
    }
    renderBotRoster();
  }

  function renderBotRoster() {
    const grid = $('bot-grid');
    if (!grid) return;
    const bots = state.botsConfig.bots || [];
    grid.innerHTML = '';

    for (const bot of bots) {
      const isLegend = bot.type === 'legend';
      const conciseSub = isLegend
        ? 'FIDE Classical repertoire · 800 to 2882'
        : 'Adjustable engine · Levels 0 to 20';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bot-card ${isLegend ? 'bot-card-featured' : ''}`;
      btn.innerHTML = `
        <div class="bot-avatar">
          <img src="${escapeHtml(bot.avatar)}" alt="${escapeHtml(bot.name)}" loading="lazy" />
        </div>
        <div class="bot-card-body">
          <div class="bot-card-title">
            <span>${escapeHtml(bot.name)}</span>
            <span class="pill ${isLegend ? 'pill-gold' : 'pill-cyan'}">${escapeHtml(bot.title || 'AI')}</span>
          </div>
          <div class="bot-card-sub">${escapeHtml(conciseSub)}</div>
        </div>
        <svg class="bot-card-arrow" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
        </svg>
      `;
      btn.addEventListener('click', () => {
        state.sound.play('click');
        openBotSetupModal(bot);
      });
      grid.appendChild(btn);
    }
  }

  function renderHomeStats() {
    const s = window.MatchHistory.getStats();
    const totalEl = $('stat-total');
    const winsEl = $('stat-wins');
    const drawsEl = $('stat-draws');
    if (totalEl) totalEl.textContent = String(s.total);
    if (winsEl) winsEl.textContent = String(s.wins);
    if (drawsEl) drawsEl.textContent = String(s.draws);
  }

  function renderContinueBanner() {
    const card = $('continue-match-card');
    if (!card) return;
    const latest = window.MatchHistory.getLatestInProgress();
    if (!latest) {
      card.classList.add('hidden');
      return;
    }
    const colorText = latest.playerColor === 'w' ? 'White' : 'Black';
    const fullMoves = Math.max(1, Math.ceil((latest.moveCount || 1) / 2));
    $('continue-match-title').textContent = `vs ${latest.botName}${latest.botRating ? ` (${latest.botRating})` : ''}`;
    $('continue-match-meta').textContent = `${colorText} · ${fullMoves} ${fullMoves === 1 ? 'move' : 'moves'} · ${window.MatchHistory.formatDate(latest.updatedAt || latest.date)}`;
    card.classList.remove('hidden');
  }

  // ===========================================================================
  // Bot Setup Modals
  // ===========================================================================
  function openBotSetupModal(bot) {
    state.selectedSetupBot = bot;
    state.selectedColorPref = 'w';

    if (bot.type === 'legend') {
      state.selectedTierId = bot.defaultTier || (bot.tiers && bot.tiers[0] ? bot.tiers[0].id : 'peak');
      $('legend-modal-avatar').src = bot.avatar;
      $('legend-modal-title').textContent = bot.name;
      $('legend-modal-sub').textContent = 'Choose strength and side';
      renderLegendTiers(bot);
      syncColorButtons('legend-color-picker', state.selectedColorPref);
      openModal('modal-legend-setup');
    } else {
      state.selectedSfLevel = bot.defaultLevel != null ? bot.defaultLevel : 10;
      $('sf-modal-avatar').src = bot.avatar;
      $('sf-modal-title').textContent = bot.name;
      const slider = $('sf-level-slider');
      slider.min = String(bot.minLevel != null ? bot.minLevel : 0);
      slider.max = String(bot.maxLevel != null ? bot.maxLevel : 20);
      slider.value = String(state.selectedSfLevel);
      updateSfLevelLabel(state.selectedSfLevel);
      syncColorButtons('sf-color-picker', state.selectedColorPref);
      openModal('modal-sf-setup');
    }
  }

  function renderLegendTiers(bot) {
    const list = $('legend-tier-list');
    list.innerHTML = '';
    for (const tier of (bot.tiers || [])) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `tier-option ${tier.id === state.selectedTierId ? 'selected' : ''}`;
      item.innerHTML = `
        <div>
          <div class="tier-name">${escapeHtml(tier.label)}</div>
          <div class="tier-desc">${escapeHtml(tier.desc || '')}</div>
        </div>
        <div class="tier-elo">${escapeHtml(tier.elo)}</div>
      `;
      item.addEventListener('click', () => {
        state.sound.play('click');
        state.selectedTierId = tier.id;
        renderLegendTiers(bot);
      });
      list.appendChild(item);
    }
  }

  function updateSfLevelLabel(lvl) {
    const n = Math.max(0, Math.min(20, Number(lvl)));
    state.selectedSfLevel = n;
    $('sf-level-badge').textContent = `Level ${n} (~${SF_EST_ELO[n]})`;
  }

  function syncColorButtons(containerId, pref) {
    const box = $(containerId);
    if (!box) return;
    box.querySelectorAll('.color-btn').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.color === pref);
    });
  }

  function resolvePlayerColor(pref) {
    if (pref === 'random') return Math.random() < 0.5 ? 'w' : 'b';
    return pref === 'b' ? 'b' : 'w';
  }

  /**
   * Synchronously primes the Play screen header BEFORE switching views so
   * stale opponent names/avatars NEVER flash during engine loading.
   */
  function primePlayHeader({ botName, botRating, botAvatar, playerColor }) {
    $('opp-avatar').src = botAvatar || 'bots/avatars/magnus.svg';
    $('opp-name').textContent = botName || 'Opponent';
    $('opp-rating').textContent = botRating ? `(${botRating})` : '';
    $('opp-captured').innerHTML = '';
    $('player-captured').innerHTML = '';
    $('player-color-badge').textContent = playerColor === 'b' ? 'Black' : 'White';
    $('book-info-bar')?.classList.add('hidden');
    $('inspect-banner')?.classList.add('hidden');
    $('live-action-bar')?.classList.remove('hidden');
    $('post-game-action-bar')?.classList.add('hidden');
  }

  // ===========================================================================
  // Starting & Resuming Matches
  // ===========================================================================
  async function launchMatchFromSetup() {
    const bot = state.selectedSetupBot;
    if (!bot || state.isLaunchingMatch) return;
    state.isLaunchingMatch = true;

    closeAllModals();
    state.sound.unlock();

    const playerColor = resolvePlayerColor(state.selectedColorPref);
    const matchId = window.MatchHistory.generateId();
    const isLegend = bot.type === 'legend';

    // Build initial display metadata synchronously so there is ZERO stale flash
    let previewName = bot.name;
    let previewRating = '';
    if (isLegend) {
      const tierMeta = (bot.tiers || []).find((t) => t.id === state.selectedTierId) || (bot.tiers || [])[0];
      if (tierMeta) {
        previewName = tierMeta.id === 'peak' ? bot.name : tierMeta.label;
        previewRating = String(tierMeta.elo);
      }
    } else {
      previewName = `${bot.name} (Lvl ${state.selectedSfLevel})`;
      previewRating = `~${SF_EST_ELO[state.selectedSfLevel]}`;
    }

    primePlayHeader({
      botName: previewName,
      botRating: previewRating,
      botAvatar: bot.avatar,
      playerColor
    });
    switchView('play');

    try {
      const engine = await ensureEngine();
      let legendBrain = null;
      let matchCfg;

      if (isLegend) {
        legendBrain = await ensureLegendBrain(bot);
        const tier = legendBrain.getTier(state.selectedTierId);
        matchCfg = {
          matchId,
          mode: 'magnus',
          botId: bot.id,
          botName: tier.id === 'peak' ? bot.name : tier.label,
          botRating: String(tier.elo),
          botAvatar: bot.avatar,
          tierId: tier.id,
          playerColor
        };
      } else {
        const lvl = state.selectedSfLevel;
        matchCfg = {
          matchId,
          mode: 'stockfish',
          botId: bot.id,
          botName: `${bot.name} (Lvl ${lvl})`,
          botRating: `~${SF_EST_ELO[lvl]}`,
          botAvatar: bot.avatar,
          stockfishLevel: lvl,
          playerColor
        };
      }

      const board = ensureBoardInstance(engine, legendBrain);
      board.startMatch(matchCfg);
    } catch (err) {
      console.error('Could not start match:', err);
      showToast('Failed to load engine. Please retry.');
      switchView('home');
    } finally {
      state.isLaunchingMatch = false;
    }
  }

  async function resumeSavedMatch(record) {
    if (!record || state.isLaunchingMatch) return;
    if (!record.pgn || !record.pgn.trim() || (record.moveCount || 0) < 1) {
      showToast('No saved moves to resume');
      renderContinueBanner();
      return;
    }
    state.isLaunchingMatch = true;
    closeAllModals();
    state.sound.unlock();

    const bots = state.botsConfig.bots || [];
    const bot = bots.find((b) => b.id === record.botId) || bots[0];
    const isLegend = bot ? bot.type === 'legend' : record.botId === 'magnus-carlsen';
    const avatar = bot ? bot.avatar : (isLegend ? 'bots/avatars/magnus.svg' : 'bots/avatars/stockfish.svg');

    primePlayHeader({
      botName: record.botName,
      botRating: record.botRating,
      botAvatar: avatar,
      playerColor: record.playerColor || 'w'
    });
    switchView('play');

    try {
      const engine = await ensureEngine();
      let legendBrain = null;
      if (isLegend && bot) {
        legendBrain = await ensureLegendBrain(bot);
      }

      const matchCfg = {
        matchId: record.id,
        mode: isLegend ? 'magnus' : 'stockfish',
        botId: record.botId,
        botName: record.botName,
        botRating: record.botRating || '',
        botAvatar: avatar,
        tierId: record.tierId || 'peak',
        stockfishLevel: record.skillLevel != null ? record.skillLevel : 10,
        playerColor: record.playerColor || 'w'
      };

      const board = ensureBoardInstance(engine, legendBrain);
      board.resumeMatch(matchCfg, record.pgn);
      showToast('Match resumed');
    } catch (err) {
      console.error('Could not resume match:', err);
      showToast('Failed to resume match');
      switchView('home');
    } finally {
      state.isLaunchingMatch = false;
    }
  }

  // ===========================================================================
  // Live Play Screen State Sync + Move-1 Auto-Save
  // ===========================================================================
  function setStatusPill(text, isThinking, isBook) {
    const pill = $('bot-status-pill');
    if (!pill) return;
    pill.className = 'bot-status-pill';
    if (isThinking) pill.classList.add('thinking');
    if (isBook) pill.classList.add('book');
    pill.innerHTML = isThinking
      ? `<span class="thinking-dot"></span><span>${escapeHtml(text)}</span>`
      : `<span>${escapeHtml(text)}</span>`;
  }

  function handleBoardStateChange(st) {
    const cfg = st.matchConfig || {};
    $('opp-avatar').src = cfg.botAvatar || 'bots/avatars/magnus.svg';
    $('opp-name').textContent = cfg.botName || 'Bot';
    $('opp-rating').textContent = cfg.botRating ? `(${cfg.botRating})` : '';

    $('player-name').textContent = 'You';
    $('player-color-badge').textContent = st.playerColor === 'w' ? 'White' : 'Black';

    // Auto-save live match to History from Move 1 onward!
    if (!st.gameEnded && st.totalPlies >= 1 && state.board && cfg.matchId) {
      window.MatchHistory.upsertMatch({
        id: cfg.matchId,
        status: 'in_progress',
        botId: cfg.botId,
        botName: cfg.botName,
        botRating: cfg.botRating,
        tierId: cfg.tierId || null,
        skillLevel: cfg.stockfishLevel != null ? cfg.stockfishLevel : null,
        playerColor: st.playerColor,
        result: '*',
        outcome: 'in_progress',
        reason: 'In Progress',
        moveCount: st.totalPlies,
        pgn: state.board.exportPgn(),
        fen: state.board.chess.fen()
      });
    }

    // Captured pieces & Material Advantage
    const mat = st.material;
    const playerIsWhite = st.playerColor === 'w';
    const playerCap = playerIsWhite ? mat.capturedByWhite : mat.capturedByBlack;
    const playerAdv = playerIsWhite ? mat.whiteAdvantage : mat.blackAdvantage;
    const oppCap = playerIsWhite ? mat.capturedByBlack : mat.capturedByWhite;
    const oppAdv = playerIsWhite ? mat.blackAdvantage : mat.whiteAdvantage;

    $('player-captured').innerHTML = `${escapeHtml(playerCap)}${playerAdv > 0 ? `<span class="material-diff">+${playerAdv}</span>` : ''}`;
    $('opp-captured').innerHTML = `${escapeHtml(oppCap)}${oppAdv > 0 ? `<span class="material-diff">+${oppAdv}</span>` : ''}`;

    // Status pill
    if (st.gameEnded) {
      setStatusPill(st.gameResult ? st.gameResult.reason : 'Game Over', false, false);
    } else if (st.isHintThinking) {
      setStatusPill('Hint...', true, false);
    } else if (st.isBotThinking) {
      setStatusPill('Thinking...', true, false);
    } else if (st.latestBotMove && st.latestBotMove.source === 'book' && st.isViewingLive) {
      setStatusPill('Classical Book', false, true);
    } else if (st.latestBotMove && st.latestBotMove.phase === 'endgame') {
      setStatusPill('Endgame', false, false);
    } else if (st.turn === st.playerColor) {
      setStatusPill('Your turn', false, false);
    } else {
      setStatusPill('Waiting...', false, false);
    }

    // Compact Book Pill (inside Player Bar — never pushes board down!)
    const bookBar = $('book-info-bar');
    if (bookBar) {
      if (st.isViewingLive && st.latestBotMove && st.latestBotMove.source === 'book' && st.latestBotMove.bookInfo) {
        const bi = st.latestBotMove.bookInfo;
        bookBar.textContent = `Book: ${st.latestBotMove.san} (${bi.count})`;
        bookBar.classList.remove('hidden');
      } else {
        bookBar.classList.add('hidden');
      }
    }

    // Floating Visual-Only Past Move Pill (Inside board-stage — zero layout jump!)
    const inspectBanner = $('inspect-banner');
    if (inspectBanner) {
      if (!st.isViewingLive) {
        $('inspect-text').textContent = `Move ${Math.ceil(st.viewPly / 2)} (Preview)`;
        inspectBanner.classList.remove('hidden');
      } else {
        inspectBanner.classList.add('hidden');
      }
    }

    // Horizontal Move Strip & < > Arrows
    const btnBack = $('btn-step-back');
    const btnFwd = $('btn-step-fwd');
    if (btnBack) btnBack.disabled = st.viewPly <= 0;
    if (btnFwd) btnFwd.disabled = st.viewPly >= st.totalPlies;

    const strip = $('move-strip-scroll');
    if (strip) {
      strip.innerHTML = '';
      if (st.moveLog.length === 0) {
        strip.innerHTML = `<span class="move-num">Start position</span>`;
      } else {
        for (let i = 0; i < st.moveLog.length; i++) {
          if (i % 2 === 0) {
            const num = document.createElement('span');
            num.className = 'move-num';
            num.textContent = `${Math.floor(i / 2) + 1}.`;
            strip.appendChild(num);
          }
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = `move-chip ${st.viewPly === i + 1 ? 'active' : ''}`;
          chip.textContent = st.moveLog[i].san;
          chip.addEventListener('click', () => state.board.jumpToPly(i + 1));
          strip.appendChild(chip);
        }
        const activeChip = strip.querySelector('.move-chip.active');
        if (activeChip) {
          activeChip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
        }
      }
    }

    // Swap live action bar <-> post-game action bar cleanly
    $('live-action-bar')?.classList.toggle('hidden', !!st.gameEnded);
    $('post-game-action-bar')?.classList.toggle('hidden', !st.gameEnded);

    const minPlies = st.playerColor === 'b' ? 1 : 0;
    $('btn-undo').disabled = st.gameEnded || st.totalPlies <= minPlies;
    $('btn-hint').disabled = st.gameEnded || st.isBotThinking || st.isHintThinking || st.turn !== st.playerColor;
    $('btn-hint').classList.toggle('hint-active', !!state.board?.hintMove);
    $('btn-resign').disabled = st.gameEnded;
  }

  // ===========================================================================
  // Game Over & Final Match Upsert
  // ===========================================================================
  function handleGameOver(result, cfg) {
    state.lastFinishedPgn = result.pgn || '';
    const resTag = result.winner === 'white' ? '1-0' : (result.winner === 'black' ? '0-1' : '1/2-1/2');

    const savedRec = window.MatchHistory.upsertMatch({
      id: cfg.matchId || window.MatchHistory.generateId(),
      status: 'completed',
      botId: cfg.botId,
      botName: cfg.botName,
      botRating: cfg.botRating,
      tierId: cfg.tierId || null,
      skillLevel: cfg.stockfishLevel != null ? cfg.stockfishLevel : null,
      playerColor: cfg.playerColor,
      result: resTag,
      outcome: result.outcome,
      reason: result.reason,
      moveCount: result.plies,
      pgn: result.pgn,
      fen: state.board ? state.board.chess.fen() : ''
    });

    renderHomeStats();
    renderContinueBanner();

    const headlineEl = $('result-headline');
    if (result.outcome === 'win') {
      headlineEl.textContent = 'You Won!';
      headlineEl.style.color = '#a5df69';
    } else if (result.outcome === 'loss') {
      headlineEl.textContent = `${cfg.botName} Won`;
      headlineEl.style.color = '#f5f5f3';
    } else {
      headlineEl.textContent = 'Game Drawn';
      headlineEl.style.color = '#f5b83d';
    }
    $('result-reason').textContent = savedRec._saved ? `by ${result.reason} · Saved to History` : `by ${result.reason}`;
    openModal('modal-game-over');
  }

  // ===========================================================================
  // Promotion Modal
  // ===========================================================================
  function openPromotionModal(color) {
    return new Promise((resolve) => {
      state.promoResolver = resolve;
      const grid = $('promo-grid');
      grid.innerHTML = '';
      for (const p of ['q', 'r', 'b', 'n']) {
        const key = color + p.toUpperCase();
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'promo-btn';
        btn.innerHTML = window.TG_PIECES[key] || p;
        btn.addEventListener('click', () => {
          closeModal('modal-promotion');
          const r = state.promoResolver;
          state.promoResolver = null;
          if (r) r(p);
        });
        grid.appendChild(btn);
      }
      openModal('modal-promotion');
    });
  }

  // ===========================================================================
  // History Screen Rendering (Completed + In Progress with Continue Button)
  // ===========================================================================
  function renderHistory() {
    const list = $('history-list');
    const clearBtn = $('btn-clear-history');
    const items = window.MatchHistory.getAll();
    if (clearBtn) clearBtn.classList.toggle('hidden', items.length === 0);

    if (!list) return;
    if (items.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <div style="font-size:15.5px;font-weight:800;color:#fff;margin-bottom:4px;">No matches yet</div>
          <div style="font-size:13px;">Matches save automatically from Move 1 so you can always continue or review.</div>
        </div>
      `;
      return;
    }

    list.innerHTML = '';
    for (const g of items) {
      const isInProgress = g.status === 'in_progress';
      const pillClass = isInProgress
        ? 'pill-green'
        : (g.outcome === 'win' ? 'pill-green' : (g.outcome === 'loss' ? 'pill-danger' : 'pill-gold'));
      const pillLabel = isInProgress
        ? 'IN PROGRESS'
        : (g.outcome === 'win' ? 'WIN' : (g.outcome === 'loss' ? 'LOSS' : 'DRAW'));
      const colorText = g.playerColor === 'w' ? 'White' : 'Black';
      const plies = g.moveCount != null ? g.moveCount : (g.plies || 0);
      const movesCount = Math.max(1, Math.ceil(plies / 2));

      const card = document.createElement('div');
      card.className = `history-card ${isInProgress ? 'in-progress' : ''}`;
      card.innerHTML = `
        <div class="history-top">
          <div>
            <div style="font-size:15px;font-weight:800;">vs ${escapeHtml(g.botName)} <span style="color:var(--text-secondary);font-size:12.5px;">${g.botRating ? `(${escapeHtml(g.botRating)})` : ''}</span></div>
            <div class="history-meta">${escapeHtml(colorText)} · ${movesCount} ${movesCount === 1 ? 'move' : 'moves'} · ${escapeHtml(g.reason)} · ${escapeHtml(window.MatchHistory.formatDate(g.updatedAt || g.date || g.timestamp))}</div>
          </div>
          <span class="pill ${pillClass}">${pillLabel}</span>
        </div>
        <div class="history-actions">
          ${isInProgress ? `<button type="button" class="hist-btn hist-btn-primary" data-act="continue">Continue</button>` : ''}
          <button type="button" class="hist-btn ${isInProgress ? '' : 'hist-btn-primary'}" data-act="review">Review</button>
          <button type="button" class="hist-btn" data-act="copy">Copy PGN</button>
          <button type="button" class="hist-btn" data-act="download">.pgn</button>
          <button type="button" class="hist-btn hist-btn-danger" data-act="delete" aria-label="Delete match">Del</button>
        </div>
      `;

      const contBtn = card.querySelector('[data-act="continue"]');
      if (contBtn) {
        contBtn.addEventListener('click', () => resumeSavedMatch(g));
      }
      card.querySelector('[data-act="review"]').addEventListener('click', () => openInGameReview(g.pgn));
      card.querySelector('[data-act="copy"]').addEventListener('click', () => copyText(g.pgn, 'PGN copied!'));
      card.querySelector('[data-act="download"]').addEventListener('click', () => {
        window.MatchHistory.downloadPgn(g.pgn, window.MatchHistory.makeFilename(g));
        showToast('PGN downloaded');
      });
      card.querySelector('[data-act="delete"]').addEventListener('click', () => {
        window.MatchHistory.deleteMatch(g.id);
        renderHistory();
        renderHomeStats();
        renderContinueBanner();
        showToast('Match deleted');
      });
      list.appendChild(card);
    }
  }

  function openInGameReview(pgn) {
    if (pgn) {
      window.MatchHistory.stageReviewPgn(pgn);
    }
    window.location.href = 'review.html';
  }

  async function copyText(text, successMsg) {
    if (!text) return showToast('Nothing to copy yet');
    const ok = await window.MatchHistory.copyPgn(text);
    showToast(ok ? (successMsg || 'Copied!') : 'Could not copy');
  }

  // ===========================================================================
  // Spring Modal Helpers
  // ===========================================================================
  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.setAttribute('aria-hidden', 'false');
    el.classList.add('open');
  }

  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => {
      m.classList.remove('open');
      m.setAttribute('aria-hidden', 'true');
    });
    if (state.promoResolver) {
      const r = state.promoResolver;
      state.promoResolver = null;
      r(null);
    }
  }

  function updateSoundButtonIcon() {
    const muted = state.sound.isMuted();
    const label = $('opt-sound-label');
    if (label) label.textContent = muted ? 'Sound: Off (Tap to Unmute)' : 'Sound: On (Tap to Mute)';
    const topIcon = $('btn-sound-toggle');
    if (topIcon) {
      topIcon.title = muted ? 'Unmute sounds' : 'Mute sounds';
      topIcon.style.opacity = muted ? '0.48' : '1';
    }
  }

  // ===========================================================================
  // Event Wiring
  // ===========================================================================
  function wireEvents() {
    document.querySelectorAll('.nav-tab[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.nav;
        if (target === 'play') {
          if (state.board && state.board.matchConfig) {
            switchView('play');
          } else {
            const latest = window.MatchHistory.getLatestInProgress();
            if (latest) {
              resumeSavedMatch(latest);
            } else {
              const firstBot = (state.botsConfig.bots || [])[0];
              if (firstBot) openBotSetupModal(firstBot);
            }
          }
          return;
        }
        switchView(target);
      });
    });

    $('btn-home-history')?.addEventListener('click', () => {
      state.sound.play('click');
      switchView('history');
    });

    $('btn-continue-match')?.addEventListener('click', () => {
      const latest = window.MatchHistory.getLatestInProgress();
      if (latest) resumeSavedMatch(latest);
    });

    document.querySelectorAll('[data-open-review]').forEach((el) => {
      el.addEventListener('click', () => {
        window.location.href = 'review.html';
      });
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.closeModal;
        closeModal(id);
        if (id === 'modal-promotion' && state.promoResolver) {
          const r = state.promoResolver;
          state.promoResolver = null;
          r(null);
        }
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd && bd.id !== 'modal-promotion') {
          closeModal(bd.id);
        }
      });
    });

    ['legend-color-picker', 'sf-color-picker'].forEach((id) => {
      const box = $(id);
      if (!box) return;
      box.querySelectorAll('.color-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.sound.play('click');
          state.selectedColorPref = btn.dataset.color;
          syncColorButtons(id, state.selectedColorPref);
        });
      });
    });

    $('sf-level-slider')?.addEventListener('input', (e) => updateSfLevelLabel(e.target.value));
    $('btn-start-legend')?.addEventListener('click', launchMatchFromSetup);
    $('btn-start-sf')?.addEventListener('click', launchMatchFromSetup);

    $('btn-step-back')?.addEventListener('click', () => state.board?.stepBackward());
    $('btn-step-fwd')?.addEventListener('click', () => state.board?.stepForward());
    $('btn-return-live')?.addEventListener('click', () => state.board?.jumpToLive());

    $('btn-options')?.addEventListener('click', () => {
      updateSoundButtonIcon();
      openModal('modal-options');
    });
    $('btn-resign')?.addEventListener('click', () => {
      if (state.board && !state.board.gameEnded) openModal('modal-resign-confirm');
    });
    $('btn-confirm-resign')?.addEventListener('click', () => {
      closeModal('modal-resign-confirm');
      state.board?.resign();
    });
    $('btn-hint')?.addEventListener('click', () => state.board?.requestHint());
    $('btn-undo')?.addEventListener('click', () => state.board?.undoLastTurn());

    // Post-game inline bar buttons
    const triggerRematch = () => {
      closeModal('modal-game-over');
      if (state.board && state.board.matchConfig) {
        const nextCfg = Object.assign({}, state.board.matchConfig);
        nextCfg.matchId = window.MatchHistory.generateId();
        nextCfg.playerColor = nextCfg.playerColor === 'w' ? 'b' : 'w';
        primePlayHeader(nextCfg);
        state.board.startMatch(nextCfg);
      }
    };
    const triggerReview = () => {
      if (state.board && state.board.moveLog.length === 0) {
        showToast('Play at least 1 move to review');
        return;
      }
      openInGameReview(state.lastFinishedPgn || (state.board ? state.board.exportPgn() : ''));
    };

    $('btn-bar-review')?.addEventListener('click', triggerReview);
    $('btn-bar-rematch')?.addEventListener('click', triggerRematch);
    $('btn-bar-newbot')?.addEventListener('click', () => switchView('home'));

    // Options Modal Controls
    $('opt-flip-board')?.addEventListener('click', () => {
      state.board?.flipBoard();
      closeModal('modal-options');
    });
    $('opt-sound-toggle')?.addEventListener('click', () => {
      state.sound.toggleMute();
      updateSoundButtonIcon();
      showToast(state.sound.isMuted() ? 'Sounds muted' : 'Sounds on');
    });
    $('opt-copy-pgn')?.addEventListener('click', () => {
      if (state.board) copyText(state.board.exportPgn(), 'Live PGN copied!');
      closeModal('modal-options');
    });
    $('opt-new-match')?.addEventListener('click', () => {
      closeModal('modal-options');
      if (state.engine) state.engine.cancelSearch();
      if (state.board && state.board.moveLog.length > 0 && !state.board.gameEnded) {
        showToast('Match saved — continue anytime');
      }
      switchView('home');
    });

    $('btn-sound-toggle')?.addEventListener('click', () => {
      state.sound.toggleMute();
      updateSoundButtonIcon();
      showToast(state.sound.isMuted() ? 'Sounds muted' : 'Sounds on');
    });
    $('btn-play-back')?.addEventListener('click', () => switchView('home'));

    $('btn-result-review')?.addEventListener('click', triggerReview);
    $('btn-result-rematch')?.addEventListener('click', triggerRematch);
    $('btn-result-newbot')?.addEventListener('click', () => {
      closeModal('modal-game-over');
      switchView('home');
    });
    $('btn-result-copy-pgn')?.addEventListener('click', () => {
      copyText(state.lastFinishedPgn, 'PGN copied!');
    });

    $('btn-clear-history')?.addEventListener('click', () => {
      if (window.confirm('Delete all saved matches from this device?')) {
        window.MatchHistory.clearAll();
        renderHistory();
        renderHomeStats();
        renderContinueBanner();
        showToast('History cleared');
      }
    });

    $('btn-hero-play')?.addEventListener('click', () => {
      state.sound.play('click');
      const magnus = (state.botsConfig.bots || []).find((b) => b.id === 'magnus-carlsen') || (state.botsConfig.bots || [])[0];
      if (magnus) openBotSetupModal(magnus);
    });

    window.addEventListener('keydown', (e) => {
      if (state.currentView !== 'play' || !state.board) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (e.key === 'ArrowLeft') state.board.stepBackward();
      else if (e.key === 'ArrowRight') state.board.stepForward();
      else if (e.key === 'f' || e.key === 'F') state.board.flipBoard();
      else if (e.key === 'h' || e.key === 'H') state.board.requestHint();
      else if (e.key === 'u' || e.key === 'U') state.board.undoLastTurn();
    });
  }

  // ===========================================================================
  // Boot Sequence & Smart Splash Dismiss (Skips on back-nav from Review!)
  // ===========================================================================
  async function boot() {
    wireEvents();
    updateSoundButtonIcon();
    renderHomeStats();
    renderContinueBanner();
    await loadBotsRegistry();

    const splash = $('splash-screen');
    const skipSplash =
      sessionStorage.getItem('tg_splash_seen') === '1' ||
      window.location.search.includes('from=review');

    if (splash) {
      if (skipSplash) {
        splash.classList.add('hidden');
      } else {
        sessionStorage.setItem('tg_splash_seen', '1');
        setTimeout(() => {
          splash.classList.add('fade-out');
          setTimeout(() => splash.classList.add('hidden'), 460);
        }, 850);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
