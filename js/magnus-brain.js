/**
 * Train and Grow - 3-Phase Legend Bot Brain (Magnus Carlsen + Future Legends)
 * Phase 1: Real FIDE Classical Opening Book (3-field FEN lookup, weighted variety)
 * Phase 2: Middlegame Style Scorer (Stockfish 19 MultiPV 4 + Magnus positional traits)
 * Phase 3: Endgame Grinder (true chess endgame detection + deeper precision + draw-avoidance)
 */
(function (root) {
  'use strict';

  const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'f4', 'c5', 'f5']);

  class LegendBrain {
    constructor(botConfig, bookData, ChessCtor) {
      this.botConfig = botConfig;
      this.book = (bookData && bookData.positions) ? bookData.positions : {};
      this.bookMeta = (bookData && bookData.meta) ? bookData.meta : {};
      this.Chess = ChessCtor || (typeof window !== 'undefined' ? window.Chess : null);
      this.style = Object.assign({
        avoidDrawBonusCp: 22,
        keepQueensBonusCp: 10,
        centerActivityBonusCp: 8,
        endgamePieceThreshold: 10,
        bookTemperature: 0.85
      }, botConfig && botConfig.style ? botConfig.style : {});
    }

    static fenKey3(fen) {
      return fen.split(' ').slice(0, 3).join(' ');
    }

    /**
     * Inspects piece counts from a FEN string for accurate chess phase detection.
     */
    static analyzeMaterial(fen) {
      const boardPart = fen.split(' ')[0];
      let totalPieces = 0;
      let nonPawnPieces = 0; // Q, R, B, N (excludes kings and pawns)
      let queens = 0;

      for (let i = 0; i < boardPart.length; i++) {
        const ch = boardPart[i];
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
          totalPieces++;
          const lower = ch.toLowerCase();
          if (lower === 'q') {
            queens++;
            nonPawnPieces++;
          } else if (lower === 'r' || lower === 'b' || lower === 'n') {
            nonPawnPieces++;
          }
        }
      }

      return { totalPieces, nonPawnPieces, queens };
    }

    static countPieces(fen) {
      return LegendBrain.analyzeMaterial(fen).totalPieces;
    }

    isEndgamePosition(fen) {
      const mat = LegendBrain.analyzeMaterial(fen);
      const pieceThreshold = this.style.endgamePieceThreshold || 10;
      // True chess endgame:
      // 1) Few pieces left overall (<= 10), OR
      // 2) <= 4 major/minor pieces total (e.g. Rook+Pawns even with 8-10 pawns), OR
      // 3) Queens are off the board and <= 6 minor/major pieces remain
      return (
        mat.totalPieces <= pieceThreshold ||
        mat.nonPawnPieces <= 4 ||
        (mat.queens === 0 && mat.nonPawnPieces <= 6)
      );
    }

    getTier(tierId) {
      const tiers = (this.botConfig && this.botConfig.tiers) || [];
      return tiers.find((t) => t.id === tierId) || tiers[0] || {
        id: 'peak',
        label: 'Peak Magnus',
        elo: 2882,
        skillLevel: 20,
        movetimeMs: 650,
        endgameMovetimeMs: 950,
        maxCpDrop: 25,
        bookDepthLimit: 32
      };
    }

    /**
     * Builds a map of 3-field FEN -> occurrence count from the current game history
     * so we can detect and avoid premature move repetitions ("water from a stone").
     */
    _buildPositionCounts(chessInstance) {
      const counts = new Map();
      if (!this.Chess || !chessInstance || typeof chessInstance.history !== 'function') {
        return counts;
      }
      try {
        const hist = chessInstance.history();
        const replay = new this.Chess();
        const startKey = LegendBrain.fenKey3(replay.fen());
        counts.set(startKey, 1);
        for (let i = 0; i < hist.length; i++) {
          if (!replay.move(hist[i])) break;
          const k = LegendBrain.fenKey3(replay.fen());
          counts.set(k, (counts.get(k) || 0) + 1);
        }
      } catch (_) {
        // Non-standard starting FEN: gracefully skip history replay
      }
      return counts;
    }

    /**
     * Phase 1: Opening Book Lookup (strictly validated against legal chess moves).
     */
    lookupBookMove(chessInstance, ply, tier, rng = Math.random) {
      if (ply > (tier.bookDepthLimit || 32)) return null;
      const fen = chessInstance.fen();
      const fk = LegendBrain.fenKey3(fen);
      const rawEntries = this.book[fk];
      if (!rawEntries || rawEntries.length === 0) return null;

      // Validate against actual legal moves in current position
      const legalMoves = chessInstance.moves({ verbose: true });
      const legalUciSet = new Set(legalMoves.map((m) => m.from + m.to + (m.promotion || '')));

      const validEntries = rawEntries.filter((e) => legalUciSet.has(e[0]));
      if (validEntries.length === 0) return null;

      // Weighted random pick favoring Magnus's most-played and highest-scoring lines
      const temp = Math.max(0.25, this.style.bookTemperature || 0.85);
      const weights = validEntries.map((e) => {
        const [, count, wins, draws, losses] = e;
        const quality = Math.max(0.2, wins * 1.45 + draws * 1.0 + losses * 0.35);
        return Math.pow(quality * Math.sqrt(count), 1 / temp);
      });

      const totalWeight = weights.reduce((a, b) => a + b, 0);
      let pick = rng() * totalWeight;
      let chosen = validEntries[0];
      for (let i = 0; i < validEntries.length; i++) {
        pick -= weights[i];
        if (pick <= 0) {
          chosen = validEntries[i];
          break;
        }
      }

      const [uci, count, wins, draws, losses, ref] = chosen;
      const winPct = count > 0 ? Math.round(((wins + draws * 0.5) / count) * 100) : 50;

      return {
        uci,
        source: 'book',
        phase: 'opening',
        bookInfo: {
          count,
          wins,
          draws,
          losses,
          ref: ref || '',
          scorePct: winPct
        }
      };
    }

    /**
     * Phase 2 & 3: Score Stockfish 19 MultiPV candidates using Magnus's style traits.
     */
    scoreCandidates(fen, candidates, tier, isEndgame, rng = Math.random, positionCounts = null) {
      if (!candidates || candidates.length === 0) return null;
      if (candidates.length === 1 || !this.Chess) {
        return candidates[0];
      }

      const topCp = candidates[0].cp;
      const maxDrop = tier.maxCpDrop != null ? tier.maxCpDrop : 25;

      // Keep only moves within the tier's blunder tolerance
      let pool = candidates.filter((c) => (topCp - c.cp) <= maxDrop);
      if (pool.length === 0) pool = [candidates[0]];

      const scored = pool.map((cand) => {
        let styleBonus = 0;
        const sim = new this.Chess(fen);
        const from = cand.uci.slice(0, 2);
        const to = cand.uci.slice(2, 4);
        const promo = cand.uci.length > 4 ? cand.uci[4] : undefined;
        const mv = sim.move({ from, to, promotion: promo });

        if (mv) {
          const nextKey = LegendBrain.fenKey3(sim.fen());
          const priorSeen = positionCounts ? (positionCounts.get(nextKey) || 0) : 0;

          // 1. Refuse premature draws / repetitions when equal or better ("water from a stone")
          const isImmediateDraw =
            (typeof sim.in_draw === 'function' && sim.in_draw()) ||
            (typeof sim.in_stalemate === 'function' && sim.in_stalemate()) ||
            priorSeen >= 2;
          const isSingleRepeat = priorSeen === 1;

          if (isImmediateDraw && topCp >= (isEndgame ? 0 : -20)) {
            styleBonus -= isEndgame ? this.style.avoidDrawBonusCp * 3.0 : this.style.avoidDrawBonusCp * 2.0;
          } else if (isSingleRepeat && topCp >= 0) {
            styleBonus -= Math.round(this.style.avoidDrawBonusCp * 0.75);
          }

          // 2. Checkmate immediately gets huge priority
          if (typeof sim.in_checkmate === 'function' && sim.in_checkmate()) {
            styleBonus += 5000;
          }

          // 3. Queen trade preference: keep queens when slightly better (+15..+180cp),
          //    simplify cleanly into winning endgames when clearly ahead (>= +220cp)
          if (mv.captured === 'q') {
            if (topCp >= 15 && topCp <= 180) {
              styleBonus -= this.style.keepQueensBonusCp;
            } else if (topCp >= 220) {
              styleBonus += this.style.keepQueensBonusCp;
            }
          }

          // 4. Piece activity, castling, and central control in middlegame
          if (!isEndgame) {
            if (mv.flags && (mv.flags.includes('k') || mv.flags.includes('q'))) {
              styleBonus += this.style.centerActivityBonusCp;
            }
            if (CENTER_SQUARES.has(to)) {
              styleBonus += this.style.centerActivityBonusCp;
            }
          } else {
            // 5. Endgame grinder: reward king activation and passed-pawn pushes
            if (mv.piece === 'k' && CENTER_SQUARES.has(to)) {
              styleBonus += 12;
            }
            if (mv.piece === 'p') {
              styleBonus += 6;
            }
          }
        }

        // Tiny tie-breaker jitter on Peak (0-4cp), slightly wider on Master (0-14cp)
        const jitterMax = tier.id === 'peak' ? 4 : (tier.id === 'master' ? 14 : 25);
        const jitter = rng() * jitterMax;

        return {
          cand,
          totalScore: cand.cp + styleBonus + jitter
        };
      });

      scored.sort((a, b) => b.totalScore - a.totalScore);
      return scored[0].cand;
    }

    /**
     * Full 3-Phase Move Decision:
     * 1. Check Magnus Classical Book (all tiers play Magnus's real openings up to their depth limit)
     * 2. Detect Middlegame vs Endgame accurately
     * 3. Peak/Master: Stockfish 19 MultiPV 4 + Magnus Style Scorer
     *    Club/Training: Stockfish 19 Skill-Level calibrated move so beginners/club players
     *                   get genuine human-sized chances after the Magnus opening!
     */
    async chooseMove(chessInstance, engine, tierId = 'peak', rng = Math.random) {
      const tier = this.getTier(tierId);
      const ply = chessInstance.history().length;

      // Phase 1: Opening Book
      const bookHit = this.lookupBookMove(chessInstance, ply, tier, rng);
      if (bookHit) {
        return {
          cancelled: false,
          uci: bookHit.uci,
          source: 'book',
          phase: 'opening',
          bookInfo: bookHit.bookInfo,
          tier
        };
      }

      // Phase 2 / 3: Middlegame Style vs Endgame Grinder
      const fen = chessInstance.fen();
      const isEndgame = this.isEndgamePosition(fen);
      const movetimeMs = isEndgame ? (tier.endgameMovetimeMs || 900) : (tier.movetimeMs || 600);

      // On Master (2000), Club (1400), and Training (800) tiers (Skill Level <= 12),
      // play Magnus's real Classical opening book, then use Stockfish's calibrated Skill Level
      // out of book so each tier matches its target Elo (verified in 100-game arena).
      if (tier.skillLevel <= 12) {
        const directRes = await engine.getDirectMove(fen, {
          skillLevel: tier.skillLevel,
          movetimeMs
        });
        if (directRes.cancelled) {
          return { cancelled: true, uci: null };
        }
        return {
          cancelled: false,
          uci: directRes.uci,
          cp: directRes.cp,
          mate: directRes.mate,
          depth: directRes.depth,
          source: isEndgame ? 'endgame-grinder' : 'magnus-style',
          phase: isEndgame ? 'endgame' : 'middlegame',
          bookInfo: null,
          tier
        };
      }

      // Peak Magnus (2882): Full MultiPV 4 + Magnus Style Scorer & Endgame Grinder
      const searchRes = await engine.getMultiPV(fen, {
        multiPv: 4,
        skillLevel: tier.skillLevel,
        movetimeMs
      });

      if (searchRes.cancelled) {
        return { cancelled: true, uci: null };
      }

      const positionCounts = this._buildPositionCounts(chessInstance);
      const picked = this.scoreCandidates(
        fen,
        searchRes.candidates,
        tier,
        isEndgame,
        rng,
        positionCounts
      ) || {
        uci: searchRes.bestmove,
        cp: 0,
        mate: null,
        depth: 0
      };

      return {
        cancelled: false,
        uci: picked.uci || searchRes.bestmove,
        cp: picked.cp,
        mate: picked.mate,
        depth: picked.depth,
        source: isEndgame ? 'endgame-grinder' : 'magnus-style',
        phase: isEndgame ? 'endgame' : 'middlegame',
        bookInfo: null,
        tier
      };
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { LegendBrain };
  } else {
    root.LegendBrain = LegendBrain;
  }
})(typeof window !== 'undefined' ? window : globalThis);
