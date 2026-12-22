/**
 * Train and Grow - Stockfish 19 Lite Single-Threaded WASM Engine Wrapper
 * Serializes UCI commands safely, guards against timeouts, and works in
 * both Browser Web Workers and Node.js (via injectable transport for testing).
 */
(function (root) {
  'use strict';

  class StockfishEngine {
    constructor(options = {}) {
      this.workerUrl = options.workerUrl || 'engine/stockfish-19-lite-single.js';
      this.hashMb = options.hashMb || 16;
      this.createTransport = options.createTransport || null; // optional Node/test adapter
      this.worker = null;
      this.ready = false;
      this.engineName = 'Stockfish 19 Lite WASM';
      this._queue = Promise.resolve();
      this._lineListeners = new Set();
      this._activeSearch = null;
      this._searchGeneration = 0;
      this._lastSkill = null;
      this._lastMultiPv = null;
    }

    async init() {
      if (this.ready && this.worker) return this.engineName;

      if (this.createTransport) {
        this.worker = this.createTransport((line) => this._handleLine(line));
      } else {
        this.worker = new Worker(this.workerUrl);
        this.worker.onmessage = (ev) => {
          const text = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
          for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim();
            if (line) this._handleLine(line);
          }
        };
        this.worker.onerror = (err) => {
          console.error('[StockfishEngine] Worker error:', err);
        };
      }

      await this._sendAndWait('uci', (line) => {
        if (line.startsWith('id name ')) {
          this.engineName = line.slice(8).trim();
        }
        return line === 'uciok';
      }, 10000);

      this._post(`setoption name Hash value ${this.hashMb}`);
      await this._sendAndWait('isready', (l) => l === 'readyok', 10000);
      this.ready = true;
      return this.engineName;
    }

    _post(cmd) {
      if (!this.worker) throw new Error('Stockfish worker not initialized');
      this.worker.postMessage(cmd);
    }

    _handleLine(line) {
      for (const fn of Array.from(this._lineListeners)) {
        try {
          fn(line);
        } catch (e) {
          console.error('[StockfishEngine] Listener error:', e);
        }
      }
    }

    _sendAndWait(cmd, predicate, timeoutMs = 8000) {
      return new Promise((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          this._lineListeners.delete(onLine);
          reject(new Error(`UCI timeout waiting after "${cmd}"`));
        }, timeoutMs);

        const onLine = (line) => {
          if (done) return;
          if (predicate(line)) {
            done = true;
            clearTimeout(timer);
            this._lineListeners.delete(onLine);
            resolve(line);
          }
        };

        this._lineListeners.add(onLine);
        if (cmd) this._post(cmd);
      });
    }

    cancelSearch() {
      this._searchGeneration++;
      if (this._activeSearch) {
        this._activeSearch.cancelled = true;
        try {
          this._post('stop');
        } catch (_) {}
      }
    }

    _enqueue(taskFn) {
      const next = this._queue.then(taskFn, taskFn);
      this._queue = next.catch(() => {});
      return next;
    }

    static parseInfoLine(line) {
      if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
      const depthMatch = line.match(/\bdepth (\d+)/);
      const mpvMatch = line.match(/\bmultipv (\d+)/);
      const cpMatch = line.match(/\bscore cp (-?\d+)/);
      const mateMatch = line.match(/\bscore mate (-?\d+)/);
      const pvMatch = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);
      if (!pvMatch) return null;

      const pvMoves = pvMatch[1].trim().split(/\s+/);
      const uci = pvMoves[0];
      const depth = depthMatch ? parseInt(depthMatch[1], 10) : 0;
      const multipv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;

      let cp = 0;
      let mate = null;
      if (mateMatch) {
        mate = parseInt(mateMatch[1], 10);
        cp = mate > 0 ? 10000 - mate * 10 : -10000 - mate * 10;
      } else if (cpMatch) {
        cp = parseInt(cpMatch[1], 10);
      }

      return { uci, cp, mate, depth, multipv, pv: pvMoves };
    }

    async _runSearch(fen, { skillLevel = 20, multiPv = 1, movetimeMs = 450 } = {}) {
      const myGen = this._searchGeneration;
      if (!this.ready) await this.init();
      if (myGen !== this._searchGeneration) {
        return { cancelled: true, bestmove: null, candidates: [] };
      }

      return this._enqueue(async () => {
        if (myGen !== this._searchGeneration) {
          return { cancelled: true, bestmove: null, candidates: [] };
        }
        const clampedSkill = Math.max(0, Math.min(20, Math.round(skillLevel)));
        const clampedMpv = Math.max(1, Math.min(6, Math.round(multiPv)));
        const clampedTime = Math.max(80, Math.min(5000, Math.round(movetimeMs)));

        if (this._lastSkill !== clampedSkill) {
          this._post(`setoption name Skill Level value ${clampedSkill}`);
          this._lastSkill = clampedSkill;
        }
        if (this._lastMultiPv !== clampedMpv) {
          this._post(`setoption name MultiPV value ${clampedMpv}`);
          this._lastMultiPv = clampedMpv;
        }

        await this._sendAndWait('isready', (l) => l === 'readyok', 5000);
        if (myGen !== this._searchGeneration) {
          return { cancelled: true, bestmove: null, candidates: [] };
        }

        const searchToken = { cancelled: false };
        this._activeSearch = searchToken;

        const pvMap = new Map();
        let bestmoveUci = null;

        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(guardTimer);
            this._lineListeners.delete(onLine);
            if (this._activeSearch === searchToken) {
              this._activeSearch = null;
            }
            resolve();
          };

          const guardTimer = setTimeout(() => {
            try { this._post('stop'); } catch (_) {}
            setTimeout(finish, 400);
          }, clampedTime + 3500);

          const onLine = (line) => {
            if (line.startsWith('info ')) {
              const parsed = StockfishEngine.parseInfoLine(line);
              if (parsed) {
                const prev = pvMap.get(parsed.multipv);
                if (!prev || parsed.depth >= prev.depth) {
                  pvMap.set(parsed.multipv, parsed);
                }
              }
            } else if (line.startsWith('bestmove ')) {
              const parts = line.split(/\s+/);
              if (parts[1] && parts[1] !== '(none)') {
                bestmoveUci = parts[1];
              }
              finish();
            }
          };

          this._lineListeners.add(onLine);
          this._post(`position fen ${fen}`);
          this._post(`go movetime ${clampedTime}`);
        });

        const candidates = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
        // Ensure bestmove is always present as fallback
        if (!bestmoveUci && candidates.length > 0) {
          bestmoveUci = candidates[0].uci;
        }
        if (bestmoveUci && candidates.length === 0) {
          candidates.push({ uci: bestmoveUci, cp: 0, mate: null, depth: 1, multipv: 1, pv: [bestmoveUci] });
        }

        return {
          cancelled: searchToken.cancelled,
          bestmove: bestmoveUci,
          candidates
        };
      });
    }

    /**
     * Direct Stockfish 19 bot move for Levels 0-20.
     */
    async getDirectMove(fen, { skillLevel = 10, movetimeMs = null } = {}) {
      const lvl = Math.max(0, Math.min(20, Math.round(skillLevel)));
      // Smooth movetime scaling from 120ms (Level 0) to 700ms (Level 20)
      const time = movetimeMs || Math.round(120 + (lvl / 20) * 580);
      const res = await this._runSearch(fen, {
        skillLevel: lvl,
        multiPv: 1,
        movetimeMs: time
      });
      const top = res.candidates[0] || { uci: res.bestmove, cp: 0, mate: null, depth: 0 };
      return {
        cancelled: res.cancelled,
        uci: res.bestmove || top.uci,
        cp: top.cp,
        mate: top.mate,
        depth: top.depth,
        source: 'stockfish'
      };
    }

    /**
     * MultiPV query for Magnus / Legend Style Scorer.
     */
    async getMultiPV(fen, { multiPv = 4, skillLevel = 20, movetimeMs = 550 } = {}) {
      return this._runSearch(fen, { multiPv, skillLevel, movetimeMs });
    }

    /**
     * Hint always uses full Stockfish 19 NNUE strength (Skill Level 20).
     */
    async getHint(fen, movetimeMs = 450) {
      const res = await this._runSearch(fen, {
        skillLevel: 20,
        multiPv: 1,
        movetimeMs
      });
      const top = res.candidates[0] || { uci: res.bestmove, cp: 0, mate: null, depth: 0 };
      return {
        cancelled: res.cancelled,
        uci: res.bestmove || top.uci,
        cp: top.cp,
        mate: top.mate,
        depth: top.depth
      };
    }

    destroy() {
      this.cancelSearch();
      if (this.worker) {
        try { this._post('quit'); } catch (_) {}
        try {
          if (typeof this.worker.terminate === 'function') this.worker.terminate();
        } catch (_) {}
        this.worker = null;
      }
      this.ready = false;
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { StockfishEngine };
  } else {
    root.StockfishEngine = StockfishEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
