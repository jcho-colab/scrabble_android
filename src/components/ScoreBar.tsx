import React from 'react';
import type { BestBoardMove } from '../game/solver';
import type { MoveEvaluation } from '../game/types';

interface ScoreBarProps {
  bestMove: BestBoardMove | null;
  calculating: boolean;
  evaluation: MoveEvaluation | null;
  hasPending: boolean;
  isMyTurn: boolean;
}

export const ScoreBar: React.FC<ScoreBarProps> = ({
  bestMove,
  calculating,
  evaluation,
  hasPending,
  isMyTurn
}) => {
  const maxScore = bestMove?.score ?? 0;
  const currentScore = hasPending && evaluation ? evaluation.totalScore : 0;
  const rawPct = maxScore > 0 ? Math.round((currentScore / maxScore) * 100) : 0;
  const clampedPct = Math.min(100, Math.max(0, rawPct));

  let barColor = 'linear-gradient(90deg, #64748b, #94a3b8)';
  if (hasPending && evaluation) {
    if (!evaluation.valid) {
      barColor = 'linear-gradient(90deg, #ef4444, #f87171)';
    } else if (clampedPct >= 90) {
      barColor = 'linear-gradient(90deg, #10b981, #facc15)';
    } else if (clampedPct >= 55) {
      barColor = 'linear-gradient(90deg, #f59e0b, #10b981)';
    } else {
      barColor = 'linear-gradient(90deg, #f97316, #fbbf24)';
    }
  }

  return (
    <div className="score-bar-card">
      <div className="score-bar-top">
        <div className="word-preview-chips">
          {!isMyTurn ? (
            <span style={{ color: '#a7c4b8', fontSize: 12 }}>Tour de l’adversaire…</span>
          ) : !hasPending ? (
            <span style={{ color: '#cbd5e1', fontSize: 12 }}>
              Glissez ou touchez une lettre pour jouer
            </span>
          ) : evaluation && evaluation.words.length > 0 ? (
            evaluation.words.map((w, idx) => {
              const bad = evaluation.invalidWords.includes(w.word);
              return (
                <span key={`${w.word}-${idx}`} className={`word-chip ${bad ? 'bad' : 'ok'}`}>
                  {w.word} ({w.score})
                </span>
              );
            })
          ) : (
            <span style={{ color: '#fca5a5', fontSize: 12 }}>
              {evaluation?.error ?? 'Placement incomplet'}
            </span>
          )}
        </div>

        {hasPending && evaluation && (
          <strong style={{ color: evaluation.valid ? '#6ee7b7' : '#fca5a5', fontSize: 13 }}>
            {evaluation.valid ? `+${evaluation.totalScore} pts` : 'Invalide'}
          </strong>
        )}
      </div>

      <div className="bar-track" aria-label="Jauge de score maximum possible avec bonus">
        <div
          className="bar-fill"
          style={{
            width: `${hasPending ? Math.max(6, clampedPct) : 0}%`,
            background: barColor
          }}
        />
      </div>

      <div className="bar-caption">
        <span>
          {calculating ? (
            'Calcul du meilleur score possible…'
          ) : maxScore > 0 ? (
            hasPending && evaluation ? (
              <>
                Coup (avec bonus) : <strong>{currentScore}</strong> / {maxScore} pts max
              </>
            ) : (
              <>
                Score max possible sur ce tour (avec bonus) : <strong>{maxScore} pts</strong>
              </>
            )
          ) : isMyTurn ? (
            'Aucun coup valide détecté avec ce chevalet'
          ) : (
            'En attente du coup adverse'
          )}
        </span>
        {!calculating && maxScore > 0 && hasPending && (
          <strong style={{ color: clampedPct >= 90 ? '#fde68a' : '#e2e8f0' }}>
            {rawPct >= 100 ? '100% 🔥' : `${clampedPct}%`}
          </strong>
        )}
      </div>
    </div>
  );
};
