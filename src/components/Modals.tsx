import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ALPHABET } from '../game/constants';
import { FrenchDictionary, normalizeFrenchInput } from '../game/dictionary';
import type { ChatMessage, GameState } from '../game/types';
import { fetchFrenchWordDefinition, type WordDefinition } from '../net/definitionClient';

export const JokerModal: React.FC<{
  onPick: (letter: string) => void;
  onCancel: () => void;
}> = ({ onPick, onCancel }) => (
  <div className="modal-backdrop" onClick={onCancel}>
    <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
      <h3 style={{ margin: 0, fontSize: 17 }}>Choisir la lettre du Joker (0 pt)</h3>
      <div className="alpha-grid">
        {ALPHABET.map((ch) => (
          <button key={ch} type="button" className="alpha-btn" onClick={() => onPick(ch)}>
            {ch}
          </button>
        ))}
      </div>
      <button type="button" className="btn-full btn-secondary" onClick={onCancel}>
        Annuler
      </button>
    </div>
  </div>
);

export const DefinitionModal: React.FC<{
  word: string;
  onClose: () => void;
}> = ({ word, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<WordDefinition | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchFrenchWordDefinition(word)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Impossible de charger la définition (vérifiez votre connexion internet).');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [word]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, color: '#fde68a' }}>
            Définition : {data?.resolvedTitle ? data.resolvedTitle.toUpperCase() : word}
          </h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            Fermer
          </button>
        </div>

        {loading && <p style={{ color: '#a7c4b8', fontSize: 13 }}>Recherche sur Wiktionnaire…</p>}
        {error && <p style={{ color: '#fca5a5', fontSize: 13 }}>{error}</p>}

        {!loading && !error && data && data.entries.length === 0 && (
          <p style={{ color: '#cbd5e1', fontSize: 13 }}>
            Aucune définition directe trouvée pour <strong>{word}</strong> (il peut s’agir d’une forme conjuguée ou d’un pluriel).
          </p>
        )}

        {!loading && !error && data && data.entries.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {data.entries.map((entry, i) => (
              <div
                key={`${entry.partOfSpeech}-${i}`}
                style={{
                  background: 'rgba(0,0,0,0.25)',
                  borderRadius: 10,
                  padding: '8px 10px'
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, color: '#6ee7b7', marginBottom: 4 }}>
                  {entry.partOfSpeech}
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.45, color: '#f1f5f9' }}>
                  {entry.definitions.map((def, idx) => (
                    <li key={idx}>{def}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}

        {data?.wiktionaryUrl && (
          <a
            href={data.wiktionaryUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-full btn-secondary"
            style={{ textDecoration: 'none', fontSize: 13 }}
          >
            Voir la fiche complète sur Wiktionnaire
          </a>
        )}
      </div>
    </div>
  );
};

export const HistoryModal: React.FC<{
  game: GameState;
  onLookupWord: (word: string) => void;
  onClose: () => void;
}> = ({ game, onLookupWord, onClose }) => (
  <div className="modal-backdrop" onClick={onClose}>
    <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Historique & Sac ({game.bag.length} tuiles)</h3>
        <button type="button" className="icon-btn" onClick={onClose}>
          Fermer
        </button>
      </div>
      {game.history.length === 0 ? (
        <p style={{ color: '#a7c4b8', fontSize: 13 }}>Aucun coup joué pour le moment.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {game.history.map((m) => (
            <div
              key={m.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                background: 'rgba(0,0,0,0.25)',
                padding: '8px 10px',
                borderRadius: 8,
                fontSize: 13
              }}
            >
              <div>
                <strong>#{m.turn} {m.playerName}</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 3 }}>
                  {m.type === 'play' ? (
                    (m.words ?? []).map((w, idx) => (
                      <button
                        key={`${w}-${idx}`}
                        type="button"
                        className="def-word-pill"
                        onClick={() => onLookupWord(w)}
                      >
                        {w}
                      </button>
                    ))
                  ) : (
                    <span style={{ fontSize: 12, color: '#a7c4b8' }}>
                      {m.type === 'swap' ? 'Échange de lettres' : 'Tour passé'}
                    </span>
                  )}
                </div>
              </div>
              <strong style={{ color: '#fde68a' }}>+{m.score}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  </div>
);

export const RulesModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="modal-backdrop" onClick={onClose}>
    <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>Règles du Scrabble Français</h3>
        <button type="button" className="icon-btn" onClick={onClose}>
          Fermer
        </button>
      </div>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.5, color: '#d1fae5' }}>
        <li><strong>102 tuiles</strong> officielles françaises (dont 2 Jokers à 0 pt).</li>
        <li>Le 1er mot (2+ lettres) doit couvrir l’étoile centrale (MD).</li>
        <li>Chaque mot suivant doit se rattacher à une lettre déjà posée et être validé par le dictionnaire français.</li>
        <li><strong>Scrabble (+50 pts)</strong> : posez vos 7 lettres en un seul coup.</li>
        <li><strong>Échanger</strong> : possible tant qu’il reste au moins 7 tuiles dans le sac.</li>
        <li><strong>Jauge de potentiel</strong> : compare votre coup actuel (bonus du plateau inclus) au meilleur score légal possible sur le plateau avec votre chevalet.</li>
      </ul>
    </div>
  </div>
);

export const ChatModal: React.FC<{
  roomCode: string;
  opponentName: string;
  myClientId: string;
  messages: ChatMessage[];
  onSend: (text: string) => void;
  onClose: () => void;
}> = ({ roomCode, opponentName, myClientId, messages, onSend, onClose }) => {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    onSend(clean);
    setDraft('');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel chat-modal-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Chat • {opponentName}</h3>
            <span style={{ fontSize: 11, color: '#a7c4b8' }}>Salon {roomCode}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            Fermer
          </button>
        </div>

        <div ref={listRef} className="chat-messages-list">
          {messages.length === 0 ? (
            <p style={{ color: '#a7c4b8', fontSize: 13, textAlign: 'center', margin: '18px 0' }}>
              Aucun message pour le moment. Dites bonjour à {opponentName} !
            </p>
          ) : (
            messages.map((m) => {
              const isMine = m.senderId === myClientId;
              const timeStr = new Date(m.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit'
              });
              return (
                <div key={m.id} className={`chat-bubble-wrap ${isMine ? 'mine' : 'theirs'}`}>
                  <div className={`chat-bubble ${isMine ? 'mine' : 'theirs'}`}>
                    {!isMine && <div className="chat-sender">{m.senderName}</div>}
                    <div>{m.text}</div>
                    <div className="chat-time">{timeStr}</div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <form onSubmit={handleSubmit} className="row-gap">
          <input
            className="text-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Votre message…"
            maxLength={280}
          />
          <button
            type="submit"
            className="btn-emerald"
            style={{ padding: '0 16px', borderRadius: 10, fontWeight: 800 }}
            disabled={!draft.trim()}
          >
            Envoyer
          </button>
        </form>
      </div>
    </div>
  );
};

export const OfficialDictModal: React.FC<{
  dict: FrenchDictionary;
  onLookupDefinition: (word: string) => void;
  onClose: () => void;
}> = ({ dict, onLookupDefinition, onClose }) => {
  const [query, setQuery] = useState('');
  const [lenFilter, setLenFilter] = useState<number | 'all'>('all');
  const [limit, setLimit] = useState(120);

  const normalizedQuery = normalizeFrenchInput(query).replace(/[^A-Z]/g, '');

  const filteredWords = useMemo(() => {
    const arr = dict.wordArray;
    const matches: string[] = [];
    for (let i = 0; i < arr.length; i++) {
      const w = arr[i];
      if (lenFilter !== 'all') {
        if (lenFilter === 7) {
          if (w.length < 7) continue;
        } else if (w.length !== lenFilter) {
          continue;
        }
      }
      if (normalizedQuery && !w.startsWith(normalizedQuery) && !w.includes(normalizedQuery)) {
        continue;
      }
      matches.push(w);
    }
    if (normalizedQuery) {
      matches.sort((a, b) => {
        const aStarts = a.startsWith(normalizedQuery) ? 0 : 1;
        const bStarts = b.startsWith(normalizedQuery) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.length - b.length || a.localeCompare(b);
      });
    }
    return matches;
  }, [dict, normalizedQuery, lenFilter]);

  const exactMatch = normalizedQuery.length >= 2 ? dict.has(normalizedQuery) : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, color: '#fde68a' }}>
              Dictionnaire Français Scrabble
            </h3>
            <span style={{ fontSize: 11, color: '#a7c4b8' }}>
              {dict.size.toLocaleString('fr-FR')} mots acceptés en mémoire (hors ligne)
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            Fermer
          </button>
        </div>

        <input
          className="text-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(120);
          }}
          placeholder="Rechercher un mot (ex: WAGON, AA, KAYAK)…"
        />

        {exactMatch !== null && (
          <div className={`toast-banner ${exactMatch ? 'info' : ''}`} style={{ padding: '5px 8px' }}>
            {exactMatch
              ? `✓ ${normalizedQuery} est accepté au Scrabble français !`
              : `✗ ${normalizedQuery} n'est pas dans la liste des mots acceptés.`}
          </div>
        )}

        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {(['all', 2, 3, 4, 5, 6, 7] as const).map((len) => (
            <button
              key={String(len)}
              type="button"
              className="icon-btn"
              style={{
                background: lenFilter === len ? '#10b981' : 'rgba(255,255,255,0.1)',
                color: lenFilter === len ? '#042f2e' : '#fff',
                fontSize: 11,
                padding: '4px 8px'
              }}
              onClick={() => {
                setLenFilter(len);
                setLimit(120);
              }}
            >
              {len === 'all' ? 'Tous' : len === 7 ? '7+ lettres' : `${len}L`}
            </button>
          ))}
        </div>

        <div className="dict-word-grid">
          {filteredWords.slice(0, limit).map((w) => (
            <button
              key={w}
              type="button"
              className="dict-list-word"
              onClick={() => onLookupDefinition(w)}
              title="Voir la définition"
            >
              {w}
            </button>
          ))}
        </div>

        {filteredWords.length === 0 && (
          <p style={{ color: '#a7c4b8', fontSize: 13, textAlign: 'center', margin: 0 }}>
            Aucun mot trouvé.
          </p>
        )}

        {filteredWords.length > limit && (
          <button
            type="button"
            className="btn-full btn-secondary"
            onClick={() => setLimit((l) => l + 150)}
          >
            Afficher plus ({filteredWords.length - limit} restants)
          </button>
        )}
      </div>
    </div>
  );
};
