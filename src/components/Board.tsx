import React, { useEffect, useRef } from 'react';
import { BONUS_BOARD, BOARD_SIZE } from '../game/constants';
import type { BoardTile, BonusType, PendingPlacement, Tile } from '../game/types';

interface BoardProps {
  board: (BoardTile | null)[][];
  pending: PendingPlacement[];
  flashMoveCoords: Array<{ row: number; col: number }>;
  zoomed: boolean;
  focusCoord?: { row: number; col: number } | null;
  hasSelectedRackTile: boolean;
  hoverCell?: { row: number; col: number } | null;
  draggingFrom?: { row: number; col: number } | null;
  onCellTap: (row: number, col: number) => void;
  onPendingPointerDown?: (
    e: React.PointerEvent,
    tile: Tile,
    row: number,
    col: number,
    assignedLetter?: string
  ) => void;
}

function bonusLabel(bonus: BonusType): string {
  switch (bonus) {
    case 'TW':
      return 'MT';
    case 'DW':
      return 'MD';
    case 'TL':
      return 'LT';
    case 'DL':
      return 'LD';
    case 'STAR':
      return '★';
    default:
      return '';
  }
}

export const Board: React.FC<BoardProps> = ({
  board,
  pending,
  flashMoveCoords,
  zoomed,
  focusCoord,
  hasSelectedRackTile,
  hoverCell,
  draggingFrom,
  onCellTap,
  onPendingPointerDown
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    const grid = gridRef.current;
    if (!viewport || !grid) return;

    if (!zoomed) {
      viewport.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
      return;
    }

    if (!focusCoord) return;

    const raf = requestAnimationFrame(() => {
      const cellEl = grid.querySelector<HTMLElement>(
        `[data-board-cell="${focusCoord.row},${focusCoord.col}"]`
      );
      let targetLeft: number;
      let targetTop: number;
      if (cellEl) {
        targetLeft = cellEl.offsetLeft + cellEl.offsetWidth / 2 - viewport.clientWidth / 2;
        targetTop = cellEl.offsetTop + cellEl.offsetHeight / 2 - viewport.clientHeight / 2;
      } else {
        targetLeft = ((focusCoord.col + 0.5) / BOARD_SIZE) * grid.scrollWidth - viewport.clientWidth / 2;
        targetTop = ((focusCoord.row + 0.5) / BOARD_SIZE) * grid.scrollHeight - viewport.clientHeight / 2;
      }
      const maxLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      const maxTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      viewport.scrollTo({
        left: Math.min(maxLeft, Math.max(0, targetLeft)),
        top: Math.min(maxTop, Math.max(0, targetTop)),
        behavior: 'smooth'
      });
    });

    return () => cancelAnimationFrame(raf);
  }, [zoomed, focusCoord?.row, focusCoord?.col]);

  const pendingMap = new Map<string, PendingPlacement>();
  for (const p of pending) {
    pendingMap.set(`${p.row},${p.col}`, p);
  }
  const flashSet = new Set(flashMoveCoords.map((c) => `${c.row},${c.col}`));

  return (
    <div ref={viewportRef} className="board-viewport">
      <div ref={gridRef} className={`board-grid ${zoomed ? 'zoomed' : ''}`}>
        {Array.from({ length: BOARD_SIZE }).map((_, r) =>
          Array.from({ length: BOARD_SIZE }).map((__, c) => {
            const key = `${r},${c}`;
            const fixedTile = board[r][c];
            const pendingTile = pendingMap.get(key);
            const bonus = BONUS_BOARD[r][c];
            const isFlashing = flashSet.has(key);
            const isHover = hoverCell?.row === r && hoverCell?.col === c && !fixedTile;
            const isBeingDragged = draggingFrom?.row === r && draggingFrom?.col === c;

            const cellClasses = [
              'board-cell',
              bonus ? `bonus-${bonus}` : '',
              !fixedTile && !pendingTile && hasSelectedRackTile ? 'targetable' : '',
              isFlashing ? 'flash-move' : '',
              isHover ? 'drop-hover' : ''
            ]
              .filter(Boolean)
              .join(' ');

            if (fixedTile) {
              const isJoker = fixedTile.letter === '?';
              const shown = isJoker ? fixedTile.assignedLetter ?? '?' : fixedTile.letter;
              return (
                <button
                  key={key}
                  type="button"
                  data-board-cell={`${r},${c}`}
                  className={cellClasses}
                  onClick={() => onCellTap(r, c)}
                  aria-label={`Case ${r + 1},${c + 1} lettre ${shown}`}
                >
                  <div className={`tile ${isJoker ? 'joker-tile' : ''}`}>
                    <span className="tile-letter">{shown}</span>
                    <span className="tile-pts">{fixedTile.points}</span>
                  </div>
                </button>
              );
            }

            if (pendingTile && !isBeingDragged) {
              const isJoker = pendingTile.tile.letter === '?';
              const shown = isJoker ? pendingTile.assignedLetter ?? '?' : pendingTile.tile.letter;
              return (
                <button
                  key={key}
                  type="button"
                  data-board-cell={`${r},${c}`}
                  className={`${cellClasses} pending-cell`}
                  onPointerDown={(e) =>
                    onPendingPointerDown?.(e, pendingTile.tile, r, c, pendingTile.assignedLetter)
                  }
                  onClick={() => onCellTap(r, c)}
                  aria-label={`Tuile posée ${shown}, toucher pour reprendre ou glisser`}
                >
                  <div className={`tile pending ${isJoker ? 'joker-tile' : ''}`}>
                    <span className="tile-letter">{shown}</span>
                    <span className="tile-pts">{pendingTile.tile.points}</span>
                  </div>
                </button>
              );
            }

            return (
              <button
                key={key}
                type="button"
                data-board-cell={`${r},${c}`}
                className={cellClasses}
                onClick={() => onCellTap(r, c)}
                aria-label={`Case vide ${r + 1},${c + 1}`}
              >
                {bonusLabel(bonus)}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
