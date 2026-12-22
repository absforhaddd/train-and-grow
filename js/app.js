/**
 * Train and Grow - Main App Controller (Phase 8)
 * Connects Home, Bot Setup Modals, Play Screen, Move Strip, Post-Game Modal,
 * Match History, Sound Engine, Stockfish 19 Worker, and Plug-and-Play Legend Books.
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
    selectedColorPref: 'w', // 'w' | 'b' | 'random'
    lastFinishedPgn: '',
    promoResolver: null
  };

  const $ = (id) => document.getElementById(id);

  // ===========================================================================
  // Toast Helper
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
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ===========================================================================
  // View Navigation
  // ===========================================================================
  function switchView(viewName) {
    state.currentView = viewName;
    ['home', 'play', 'history'].forEach((v) => {
      const el = $(`view-${v}`);
      if (el) el.classList.toggle('hidden', v !== viewName);
    });

    document.querySelectorAll('.nav-tab[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    if (viewName === 'home') {
      renderHomeStats();
    } else if (viewName === 'history') {
      renderHistory();
    } else if (viewName === 'play' && state.board) {
      state.board.render();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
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
      setStatusPill('Loading Stockfish 19...', true, false);
      await state.engine.init();
    }
    return state.engine;
  }

  async function ensureLegendBrain(botCfg) {
    if (state.loadedBooks.has(botCfg.id)) {
      return state.loadedBooks.get(botCfg.id);
    }
    setStatusPill('Loading opening book...', true, false);
    const resp = await fetch(botCfg.bookUrl);
    if (!resp.ok) throw new Error(`Could not load book: ${botCfg.bookUrl}`);
    const bookData = await resp.json();
    const brain = new window.LegendBrain(botCfg, bookData, window.Chess);
    state.loadedBooks.set(botCfg.id, brain);
    return brain;
  }

  // ===========================================================================
  // Home Screen & Bot Registry Rendering (Extensible /bots/bots.json)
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
            <span class="pill ${isLegend ? 'pill-gold' : 'pill-cyan'}">${escapeHtml(bot.title || 'BOT')}</span>
          </div>
          <div class="bot-card-sub">${escapeHtml(bot.subtitle || '')}</div>
          <span class="pill ${isLegend ? 'pill-green' : 'pill-muted'}">${escapeHtml(bot.badge || 'Play')}</span>
        </div>
        <svg class="bot-card-arrow" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/>
        </svg>
      `;
      btn.addEventListener('click', () => openBotSetupModal(bot));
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

  // ===========================================================================
  // Bot Setup Modals (Legend Tiers & Stockfish Levels 0-20)
  // ===========================================================================
  function openBotSetupModal(bot) {
    state.selectedSetupBot = bot;
    state.selectedColorPref = 'w';

    if (bot.type === 'legend') {
      state.selectedTierId = bot.defaultTier || (bot.tiers && bot.tiers[0] ? bot.tiers[0].id : 'peak');
      $('legend-modal-avatar').src = bot.avatar;
      $('legend-modal-title').textContent = bot.name;
      $('legend-modal-sub').textContent = bot.subtitle || 'Choose strength and color';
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

  // ===========================================================================
  // Starting a Match
  // ===========================================================================
  async function launchMatchFromSetup() {
    const bot = state.selectedSetupBot;
    if (!bot) return;

    closeAllModals();
    switchView('play');
    state.sound.unlock();

    const playerColor = resolvePlayerColor(state.selectedColorPref);
    let matchCfg;

    try {
      const engine = await ensureEngine();
      let legendBrain = null;

      if (bot.type === 'legend') {
        legendBrain = await ensureLegendBrain(bot);
        const tier = legendBrain.getTier(state.selectedTierId);
        matchCfg = {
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
          mode: 'stockfish',
          botId: bot.id,
          botName: `${bot.name} (Lvl ${lvl})`,
          botRating: `~${SF_EST_ELO[lvl]}`,
          botAvatar: bot.avatar,
          stockfishLevel: lvl,
          playerColor
        };
      }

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

      state.board.startMatch(matchCfg);
    } catch (err) {
      console.error('Could not start match:', err);
      showToast('Failed to load engine. Please retry.');
      switchView('home');
    }
  }

  // ===========================================================================
  // Live Play Screen State Sync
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
      setStatusPill('Finding Hint...', true, false);
    } else if (st.isBotThinking) {
      setStatusPill('Thinking...', true, false);
    } else if (st.latestBotMove && st.latestBotMove.source === 'book' && st.isViewingLive) {
      setStatusPill('Classical Book', false, true);
    } else if (st.latestBotMove && st.latestBotMove.phase === 'endgame') {
      setStatusPill('Endgame Grinder', false, false);
    } else if (st.turn === st.playerColor) {
      setStatusPill('Your turn', false, false);
    } else {
      setStatusPill('Waiting...', false, false);
    }

    // Magnus Classical Book citation banner
    const bookBar = $('book-info-bar');
    if (st.isViewingLive && st.latestBotMove && st.latestBotMove.source === 'book' && st.latestBotMove.bookInfo) {
      const bi = st.latestBotMove.bookInfo;
      const refText = bi.ref ? ` · ${bi.ref}` : '';
      bookBar.innerHTML = `<span><b>Book:</b> ${escapeHtml(st.latestBotMove.san)} (${bi.count} games, ${bi.scorePct}%${escapeHtml(refText)})</span>`;
      bookBar.classList.remove('hidden');
    } else {
      bookBar.classList.add('hidden');
    }

    // Visual-only past move inspection banner
    const inspectBanner = $('inspect-banner');
    if (!st.isViewingLive) {
      $('inspect-text').textContent = `Viewing Move ${Math.ceil(st.viewPly / 2)} (Visual Only)`;
      inspectBanner.classList.remove('hidden');
    } else {
      inspectBanner.classList.add('hidden');
    }

    // Horizontal Move Strip & < > Arrow Buttons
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

    // Action Bar Enable/Disable
    const minPlies = st.playerColor === 'b' ? 1 : 0;
    $('btn-undo').disabled = st.gameEnded || st.totalPlies <= minPlies;
    $('btn-hint').disabled = st.gameEnded || st.isBotThinking || st.isHintThinking || st.turn !== st.playerColor;
    $('btn-hint').classList.toggle('hint-active', !!state.board?.hintMove);
    $('btn-resign').disabled = st.gameEnded;
  }

  // ===========================================================================
  // Game Over & Automatic Match History Save
  // ===========================================================================
  function handleGameOver(result, cfg) {
    state.lastFinishedPgn = result.pgn || '';

    const savedRec = window.MatchHistory.saveMatch({
      botId: cfg.botId,
      botName: cfg.botName,
      botRating: cfg.botRating,
      botMode: cfg.mode,
      playerColor: cfg.playerColor,
      outcome: result.outcome,
      reason: result.reason,
      plies: result.plies,
      pgn: result.pgn
    });
    renderHomeStats();

    const headlineEl = $('result-headline');
    if (result.outcome === 'win') {
      headlineEl.textContent = 'You Won!';
      headlineEl.style.color = '#a5df69';
    } else if (result.outcome === 'loss') {
      headlineEl.textContent = `${cfg.botName} Won`;
      headlineEl.style.color = '#f4f4f2';
    } else {
      headlineEl.textContent = 'Game Drawn';
      headlineEl.style.color = '#f5b83d';
    }
    $('result-reason').textContent = savedRec._saved ? `by ${result.reason} · Saved to History` : `by ${result.reason}`;
    openModal('modal-game-over');
  }

  // ===========================================================================
  // Promotion Modal (Promise-based)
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
  // History Screen Rendering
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
          <div style="font-size:16px;font-weight:800;color:#fff;margin-bottom:4px;">No matches saved yet</div>
          <div style="font-size:13px;">Play a game against Magnus Carlsen or Stockfish 19 and your official PGN will appear here automatically.</div>
        </div>
      `;
      return;
    }

    list.innerHTML = '';
    for (const g of items) {
      const pillClass = g.outcome === 'win' ? 'pill-green' : (g.outcome === 'loss' ? 'pill-danger' : 'pill-gold');
      const pillLabel = g.outcome === 'win' ? 'WIN' : (g.outcome === 'loss' ? 'LOSS' : 'DRAW');
      const colorText = g.playerColor === 'w' ? 'White' : 'Black';

      const card = document.createElement('div');
      card.className = 'history-card';
      card.innerHTML = `
        <div class="history-top">
          <div>
            <div style="font-size:15px;font-weight:800;">vs ${escapeHtml(g.botName)} <span style="color:var(--text-secondary);font-size:12.5px;">(${escapeHtml(g.botRating)})</span></div>
            <div class="history-meta">${escapeHtml(colorText)} · ${Math.ceil(g.plies / 2)} moves · ${escapeHtml(g.reason)} · ${escapeHtml(window.MatchHistory.formatDate(g.timestamp))}</div>
          </div>
          <span class="pill ${pillClass}">${pillLabel}</span>
        </div>
        <div class="history-actions">
          <button type="button" class="hist-btn hist-btn-primary" data-act="review">Review</button>
          <button type="button" class="hist-btn" data-act="copy">Copy PGN</button>
          <button type="button" class="hist-btn" data-act="download">.pgn</button>
          <button type="button" class="hist-btn hist-btn-danger" data-act="delete" aria-label="Delete match">Del</button>
        </div>
      `;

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
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg || 'Copied!');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(successMsg || 'Copied!');
    }
  }

  // ===========================================================================
  // Modal Helpers
  // ===========================================================================
  function openModal(id) {
    const el = $(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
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
      topIcon.style.opacity = muted ? '0.5' : '1';
    }
  }

  // ===========================================================================
  // Event Wiring
  // ===========================================================================
  function wireEvents() {
    // Bottom / Sidebar Navigation
    document.querySelectorAll('.nav-tab[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.nav));
    });

    // Quick link to Review tab
    document.querySelectorAll('[data-open-review]').forEach((el) => {
      el.addEventListener('click', () => {
        window.location.href = 'review.html';
      });
    });

    // Modal close buttons & backdrop tap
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

    // Color pickers
    ['legend-color-picker', 'sf-color-picker'].forEach((id) => {
      const box = $(id);
      if (!box) return;
      box.querySelectorAll('.color-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.selectedColorPref = btn.dataset.color;
          syncColorButtons(id, state.selectedColorPref);
        });
      });
    });

    // Stockfish Level Slider
    $('sf-level-slider')?.addEventListener('input', (e) => updateSfLevelLabel(e.target.value));

    // Start Match Buttons
    $('btn-start-legend')?.addEventListener('click', launchMatchFromSetup);
    $('btn-start-sf')?.addEventListener('click', launchMatchFromSetup);

    // Move Navigation (< > + Return to Live)
    $('btn-step-back')?.addEventListener('click', () => state.board?.stepBackward());
    $('btn-step-fwd')?.addEventListener('click', () => state.board?.stepForward());
    $('btn-return-live')?.addEventListener('click', () => state.board?.jumpToLive());

    // 4-Button Action Bar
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
      if (state.board) state.board.abortMatch();
      switchView('home');
    });

    // Topbar Sound & Home Back
    $('btn-sound-toggle')?.addEventListener('click', () => {
      state.sound.toggleMute();
      updateSoundButtonIcon();
      showToast(state.sound.isMuted() ? 'Sounds muted' : 'Sounds on');
    });
    $('btn-play-back')?.addEventListener('click', () => switchView('home'));

    // Post-Game Modal Buttons
    $('btn-result-review')?.addEventListener('click', () => {
      if (state.board && state.board.moveLog.length === 0) {
        showToast('Play at least 1 move to review');
        return;
      }
      openInGameReview(state.lastFinishedPgn);
    });
    $('btn-result-rematch')?.addEventListener('click', () => {
      closeModal('modal-game-over');
      if (state.board && state.board.matchConfig) {
        const nextCfg = Object.assign({}, state.board.matchConfig);
        nextCfg.playerColor = nextCfg.playerColor === 'w' ? 'b' : 'w'; // friendly alternating colors
        state.board.startMatch(nextCfg);
      }
    });
    $('btn-result-newbot')?.addEventListener('click', () => {
      closeModal('modal-game-over');
      switchView('home');
    });
    $('btn-result-copy-pgn')?.addEventListener('click', () => {
      copyText(state.lastFinishedPgn, 'PGN copied!');
    });

    // History Clear All
    $('btn-clear-history')?.addEventListener('click', () => {
      if (window.confirm('Delete all saved matches from this device?')) {
        window.MatchHistory.clearAll();
        renderHistory();
        renderHomeStats();
        showToast('History cleared');
      }
    });

    // Quick Play Magnus CTA on Home Hero Banner
    $('btn-hero-play')?.addEventListener('click', () => {
      const magnus = (state.botsConfig.bots || []).find((b) => b.id === 'magnus-carlsen');
      if (magnus) openBotSetupModal(magnus);
    });

    // Desktop Keyboard Shortcuts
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
  // Boot Sequence & Splash Dismiss
  // ===========================================================================
  async function boot() {
    wireEvents();
    updateSoundButtonIcon();
    renderHomeStats();
    await loadBotsRegistry();

    // Smooth splash reveal (short enough to feel instant, long enough to enjoy the logo!)
    setTimeout(() => {
      const splash = $('splash-screen');
      if (splash) {
        splash.classList.add('fade-out');
        setTimeout(() => splash.classList.add('hidden'), 500);
      }
    }, 950);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
