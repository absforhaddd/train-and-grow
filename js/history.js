/**
 * Train and Grow — Local Match History & Auto-Save Manager (localStorage)
 * Saves matches from Move 1 (in_progress) so users can always continue an
 * unfinished game from Home or History, and updates the same record on finish.
 */

const MatchHistory = (() => {
  const HISTORY_KEY = 'tg_match_history_v1';
  const REVIEW_PGN_KEY = 'tg_pending_review_pgn';
  const MAX_MATCHES = 100;

  function _readAll() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function _writeAll(list) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX_MATCHES)));
      return true;
    } catch (_) {
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 25)));
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  function generateId() {
    return 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  }

  function getAll() {
    return _readAll();
  }

  function getById(id) {
    return _readAll().find((m) => m.id === id) || null;
  }

  function getLatestInProgress() {
    return _readAll().find((m) => m.status === 'in_progress' && (m.moveCount || 0) > 0) || null;
  }

  /**
   * Upsert a match by ID (used both for live Move-1+ auto-saves and final completion).
   */
  function upsertMatch(matchObj) {
    const list = _readAll();
    const id = matchObj.id || generateId();
    const existingIdx = list.findIndex((m) => m.id === id);
    const existing = existingIdx >= 0 ? list[existingIdx] : null;

    const entry = {
      id,
      date: existing?.date || matchObj.date || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: matchObj.status || 'completed', // 'in_progress' | 'completed'
      botId: matchObj.botId || existing?.botId || 'unknown',
      botName: matchObj.botName || existing?.botName || 'Bot',
      botSubtitle: matchObj.botSubtitle ?? existing?.botSubtitle ?? '',
      botRating: matchObj.botRating ?? existing?.botRating ?? null,
      tierId: matchObj.tierId ?? existing?.tierId ?? null,
      skillLevel: matchObj.skillLevel ?? existing?.skillLevel ?? null,
      playerColor: matchObj.playerColor || existing?.playerColor || 'w',
      result: matchObj.result || '*',
      outcome: matchObj.outcome || (matchObj.status === 'in_progress' ? 'in_progress' : 'draw'),
      reason: matchObj.reason || (matchObj.status === 'in_progress' ? 'In Progress' : 'Finished'),
      moveCount: matchObj.moveCount ?? existing?.moveCount ?? 0,
      pgn: matchObj.pgn || '',
      fen: matchObj.fen || '',
    };

    if (existingIdx >= 0) {
      list.splice(existingIdx, 1);
    }
    list.unshift(entry);
    const saved = _writeAll(list);
    return { ...entry, _saved: saved };
  }

  // Backward-compatible alias
  function saveMatch(matchObj) {
    return upsertMatch({ ...matchObj, status: matchObj.status || 'completed' });
  }

  function deleteMatch(id) {
    const list = _readAll().filter((m) => m.id !== id);
    _writeAll(list);
    return list;
  }

  function clearAll() {
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch (_) {}
  }

  function getStats() {
    const list = _readAll();
    const completed = list.filter((m) => m.status !== 'in_progress');
    let wins = 0;
    let losses = 0;
    let draws = 0;
    for (const m of completed) {
      if (m.outcome === 'win') wins++;
      else if (m.outcome === 'loss') losses++;
      else draws++;
    }
  
  function formatDate(isoOrTs) {
    return formatRelativeTime(isoOrTs);
  }

  function makeFilename(g) {
    const opp = (g && g.botName ? g.botName : 'match').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const d = formatPgnDate(g && (g.date || g.updatedAt)).replace(/\./g, '-');
    return `train-and-grow-vs-${opp}-${d}`;
  }

  function stageReviewPgn(pgn) {
    try {
      localStorage.setItem(REVIEW_PGN_KEY, pgn || '');
    } catch (_) {}
  }

  return {
    formatDate,
    makeFilename,
    stageReviewPgn,
      total: completed.length,
      inProgress: list.filter((m) => m.status === 'in_progress' && (m.moveCount || 0) > 0).length,
      wins,
      losses,
      draws,
    };
  }

  function formatPgnDate(isoString) {
    const d = isoString ? new Date(isoString) : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }

  function formatShortDate(isoString) {
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  function formatRelativeTime(isoString) {
    try {
      const diffMs = Date.now() - new Date(isoString).getTime();
      const mins = Math.floor(diffMs / 60000);
      if (mins < 1) return 'Just now';
      if (mins < 60) return `${mins}m ago`;
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) return `${hrs}h ago`;
      return formatShortDate(isoString);
    } catch (_) {
      return '';
    }
  }

  function buildOfficialPgn({ chess, botName, botRating, playerColor, result, reason, dateIso }) {
    const whiteName = playerColor === 'w' ? 'You' : (botRating ? `${botName} (${botRating})` : botName);
    const blackName = playerColor === 'b' ? 'You' : (botRating ? `${botName} (${botRating})` : botName);
    const pgnDate = formatPgnDate(dateIso);
    const resStr = result || '*';

    const headers = [
      `[Event "Train and Grow Match"]`,
      `[Site "Train and Grow Web App"]`,
      `[Date "${pgnDate}"]`,
      `[Round "-"]`,
      `[White "${whiteName}"]`,
      `[Black "${blackName}"]`,
      `[Result "${resStr}"]`,
      `[Termination "${reason || 'In Progress'}"]`,
    ];

    const history = chess ? chess.history() : [];
    const tokens = [];
    for (let i = 0; i < history.length; i++) {
      if (i % 2 === 0) tokens.push(`${Math.floor(i / 2) + 1}.`);
      tokens.push(history[i]);
    }
    tokens.push(resStr);

    return `${headers.join('\n')}\n\n${tokens.join(' ')}`;
  }

  function downloadPgn(pgn, filename) {
    const safeName = (filename || 'train-and-grow-game')
      .replace(/[^a-z0-9-_]+/gi, '-')
      .toLowerCase();
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.pgn`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyPgn(pgn) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(pgn);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = pgn;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function openInReview(pgn) {
    if (!pgn || !pgn.trim()) return false;
    try {
      localStorage.setItem(REVIEW_PGN_KEY, pgn);
    } catch (_) {}
    window.location.href = 'review.html?autoload=1';
    return true;
  }


  function formatDate(isoOrTs) {
    return formatRelativeTime(isoOrTs);
  }

  function makeFilename(g) {
    const opp = (g && g.botName ? g.botName : 'match').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const d = formatPgnDate(g && (g.date || g.updatedAt)).replace(/\./g, '-');
    return `train-and-grow-vs-${opp}-${d}`;
  }

  function stageReviewPgn(pgn) {
    try {
      localStorage.setItem(REVIEW_PGN_KEY, pgn || '');
    } catch (_) {}
  }

  return {
    formatDate,
    makeFilename,
    stageReviewPgn,
    HISTORY_KEY,
    REVIEW_PGN_KEY,
    generateId,
    getAll,
    getById,
    getLatestInProgress,
    upsertMatch,
    saveMatch,
    deleteMatch,
    clearAll,
    getStats,
    formatShortDate,
    formatRelativeTime,
    buildOfficialPgn,
    downloadPgn,
    copyPgn,
    openInReview,
  };
})();

if (typeof window !== 'undefined') window.MatchHistory = MatchHistory;
