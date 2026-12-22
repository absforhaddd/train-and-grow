/**
 * Train and Grow - Local Match History & Game Review Handoff
 * Stores completed games safely in localStorage (zero backend, 100% private).
 */
(function (root) {
  'use strict';

  const HISTORY_KEY = 'tg_chess_history_v1';
  const REVIEW_HANDOFF_KEY = 'tg_pending_review_pgn';
  const MAX_SAVED_GAMES = 200;

  class MatchHistory {
    static _readRaw() {
      try {
        const raw = localStorage.getItem(HISTORY_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    static _writeRaw(items) {
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_SAVED_GAMES)));
        return true;
      } catch (_) {
        return false;
      }
    }

    static getAll() {
      return MatchHistory._readRaw();
    }

    static saveMatch(entry) {
      const items = MatchHistory._readRaw();
      const record = {
        id: `tg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        botId: entry.botId || 'unknown',
        botName: entry.botName || 'Bot',
        botRating: String(entry.botRating || ''),
        botMode: entry.botMode || 'stockfish',
        playerColor: entry.playerColor === 'b' ? 'b' : 'w',
        outcome: entry.outcome || 'draw', // 'win' | 'loss' | 'draw'
        reason: entry.reason || 'Completed',
        plies: Number(entry.plies) || 0,
        pgn: entry.pgn || ''
      };
      items.unshift(record);
      record._saved = MatchHistory._writeRaw(items);
      return record;
    }

    static deleteMatch(id) {
      const items = MatchHistory._readRaw().filter((g) => g.id !== id);
      return MatchHistory._writeRaw(items);
    }

    static clearAll() {
      return MatchHistory._writeRaw([]);
    }

    static getStats() {
      const items = MatchHistory._readRaw();
      let wins = 0;
      let draws = 0;
      let losses = 0;
      for (const g of items) {
        if (g.outcome === 'win') wins++;
        else if (g.outcome === 'loss') losses++;
        else draws++;
      }
      return { total: items.length, wins, draws, losses };
    }

    static formatDate(ts) {
      try {
        const d = new Date(ts);
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      } catch (_) {
        return '';
      }
    }

    static makeFilename(record) {
      const safeBot = String(record.botName || 'match').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const d = new Date(record.timestamp || Date.now());
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return `train-and-grow-${safeBot}-${stamp}.pgn`;
    }

    static downloadPgn(pgn, filename) {
      if (typeof document === 'undefined' || !pgn) return false;
      const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'train-and-grow-game.pgn';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    }

    static stageReviewPgn(pgn) {
      try {
        localStorage.setItem(REVIEW_HANDOFF_KEY, pgn || '');
        return true;
      } catch (_) {
        return false;
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MatchHistory, HISTORY_KEY, REVIEW_HANDOFF_KEY };
  } else {
    root.MatchHistory = MatchHistory;
    root.TG_HISTORY_KEY = HISTORY_KEY;
    root.TG_REVIEW_HANDOFF_KEY = REVIEW_HANDOFF_KEY;
  }
})(typeof window !== 'undefined' ? window : globalThis);
