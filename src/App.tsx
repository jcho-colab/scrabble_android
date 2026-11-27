import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Share } from '@capacitor/share';
import {
  ArrowLeftRight,
  ArrowRightCircle,
  BookMarked,
  BookOpen,
  Bot,
  Check,
  Copy,
  Flag,
  HelpCircle,
  History,
  Home,
  MessageCircle,
  Play,
  RotateCcw,
  Share2,
  Shuffle,
  SkipForward,
  Trash2,
  Users,
  Wifi,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { Board } from './components/Board';
import {
  ChatModal,
  DefinitionModal,
  HistoryModal,
  JokerModal,
  OfficialDictModal,
  RulesModal
} from './components/Modals';
import { ScoreBar } from './components/ScoreBar';
import { findBotMove } from './game/bot';
import { BOARD_SIZE, MIN_BAG_FOR_SWAP, RACK_SIZE } from './game/constants';
import { FrenchDictionary } from './game/dictionary';
import { findBestBoardMove, type BestBoardMove } from './game/solver';
import {
  applyPassMove,
  applyPlayMove,
  applySwapMove,
  createNewGame,
  endGameManually,
  evaluateMove,
  reorderRackTiles,
  shuffleArray
} from './game/engine';
import {
  createPartyId,
  getNextOngoingPartyId,
  getOngoingParties,
  isPartyMyTurn,
  loadParties,
  saveParties,
  type PartyRecord
} from './game/partyStore';
import type { GameState, PendingPlacement, Tile } from './game/types';
import {
  OnlineRoomClient,
  generateClientId,
  generateRoomCode,
  type ChatPacket,
  type GuestMessage,
  type HostMessage,
  type PlayerAction
} from './net/onlineClient';
import {
  notifyAppVisibility,
  requestTurnNotificationPermission,
  showWebTurnNotification,
  syncBackgroundWatchedRooms
} from './net/turnNotifier';

const STORAGE_NAME_KEY = 'scrabble_fr_player_name';
const STORAGE_CLIENT_ID_KEY = 'scrabble_fr_client_id';

function getOrCreateStableClientId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_CLIENT_ID_KEY);
    if (existing) return existing;
    const created = generateClientId('u');
    localStorage.setItem(STORAGE_CLIENT_ID_KEY, created);
    return created;
  } catch {
    return generateClientId('u');
  }
}

type ScreenView = 'lobby' | 'waiting_host' | 'waiting_guest' | 'game';

function findBoardCenterFocus(game: GameState): { row: number; col: number } {
  if (game.lastMoveCoords.length > 0) {
    return game.lastMoveCoords[0];
  }
  let best: { row: number; col: number } | null = null;
  let bestDist = Infinity;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (game.board[r][c] !== null) {
        const d = Math.abs(r - 7) + Math.abs(c - 7);
        if (d < bestDist) {
          bestDist = d;
          best = { row: r, col: c };
        }
      }
    }
  }
  return best ?? { row: 7, col: 7 };
}

export default function App() {
  const [dict, setDict] = useState<FrenchDictionary | null>(null);
  const [dictError, setDictError] = useState<string | null>(null);

  const [playerName, setPlayerName] = useState<string>(
    () => localStorage.getItem(STORAGE_NAME_KEY) || 'Joueur'
  );
  const [joinCode, setJoinCode] = useState('');
  const [screen, setScreen] = useState<ScreenView>('lobby');

  const [parties, setParties] = useState<PartyRecord[]>(() => loadParties());
  const partiesRef = useRef<PartyRecord[]>(parties);
  partiesRef.current = parties;

  const [activePartyId, setActivePartyId] = useState<string | null>(null);
  const activePartyIdRef = useRef<string | null>(activePartyId);
  activePartyIdRef.current = activePartyId;

  const [waitingRoomCode, setWaitingRoomCode] = useState<string>('');
  const [netStatus, setNetStatus] = useState<string>('');
  const [awaitingAckPartyIds, setAwaitingAckPartyIds] = useState<Set<string>>(new Set());

  const [rackOrder, setRackOrder] = useState<Tile[]>([]);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPlacement[]>([]);
  const [jokerTarget, setJokerTarget] = useState<{ row: number; col: number; tile: Tile } | null>(null);

  const [swapMode, setSwapMode] = useState(false);
  const [swapIds, setSwapIds] = useState<Set<string>>(new Set());
  const [confirmPass, setConfirmPass] = useState(false);
  const [confirmEndPartyId, setConfirmEndPartyId] = useState<string | null>(null);

  // null = automatic zoom during placement; boolean = manual override for current turn
  const [manualZoom, setManualZoom] = useState<boolean | null>(null);
  const [bestBoardMove, setBestBoardMove] = useState<BestBoardMove | null>(null);
  const [calculatingBest, setCalculatingBest] = useState<boolean>(false);
  const bestMoveCacheRef = useRef<Map<string, BestBoardMove | null>>(new Map());

  // Pointer drag-and-drop state
  const [dragState, setDragState] = useState<{
    tile: Tile;
    assignedLetter?: string;
    source: 'rack' | { row: number; col: number };
    clientX: number;
    clientY: number;
  } | null>(null);
  const [hoverCell, setHoverCell] = useState<{ row: number; col: number } | null>(null);
  const [hoverRackSlot, setHoverRackSlot] = useState<number | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const [toast, setToast] = useState<{ text: string; kind: 'error' | 'info' } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const showChatRef = useRef(false);
  showChatRef.current = showChat;
  const [showOfficialDict, setShowOfficialDict] = useState(false);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [flashMoveCoords, setFlashMoveCoords] = useState<Array<{ row: number; col: number }>>([]);
  const lastFlashedKeyRef = useRef<string>('');
  const [localPrivacyGate, setLocalPrivacyGate] = useState(false);

  // Active MQTT room clients keyed by roomCode so multiple online/AI parties stay alive simultaneously
  const roomClientsRef = useRef<Map<string, OnlineRoomClient>>(new Map());
  const clientIdRef = useRef<string>(getOrCreateStableClientId());
  const dictRef = useRef<FrenchDictionary | null>(null);
  dictRef.current = dict;
  const playerNameRef = useRef<string>(playerName);
  playerNameRef.current = playerName;

  const showToast = useCallback((text: string, kind: 'error' | 'info' = 'error') => {
    setToast({ text, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  // Load French dictionary once at startup
  useEffect(() => {
    let cancelled = false;
    fetch('/dict-fr.txt')
      .then((res) => {
        if (!res.ok) throw new Error('Impossible de charger le dictionnaire français.');
        return res.text();
      })
      .then((txt) => {
        if (!cancelled) setDict(FrenchDictionary.fromText(txt));
      })
      .catch((err) => {
        if (!cancelled) setDictError(err instanceof Error ? err.message : 'Erreur dictionnaire');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_NAME_KEY, playerName);
  }, [playerName]);

  useEffect(() => {
    saveParties(parties);
    const watched = parties
      .filter((p) => p.game.mode === 'online' && p.game.status === 'playing' && p.roomCode && p.onlineRole)
      .map((p) => ({
        roomCode: p.roomCode!,
        role: p.onlineRole!,
        myPlayerIndex: p.myPlayerIndex,
        myClientId: clientIdRef.current,
        opponentName: p.game.players[p.myPlayerIndex === 0 ? 1 : 0]?.name || 'Votre ami',
        lastTurnNumber: p.game.turnNumber
      }));
    void syncBackgroundWatchedRooms(watched);
  }, [parties]);

  useEffect(() => {
    const onVisChange = () => {
      void notifyAppVisibility(!document.hidden);
    };
    void notifyAppVisibility(!document.hidden);
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  const activeParty = useMemo(
    () => parties.find((p) => p.id === activePartyId) ?? null,
    [parties, activePartyId]
  );

  const game = activeParty?.game ?? null;
  const ongoingParties = useMemo(() => getOngoingParties(parties), [parties]);
  const finishedParties = useMemo(
    () => parties.filter((p) => p.game.status === 'finished'),
    [parties]
  );

  const otherOngoingReady = useMemo(
    () =>
      ongoingParties.some(
        (p) => p.id !== activePartyId && isPartyMyTurn(p)
      ),
    [ongoingParties, activePartyId]
  );

  const resetTurnUI = useCallback(() => {
    setPending([]);
    setSelectedTileId(null);
    setJokerTarget(null);
    setSwapMode(false);
    setSwapIds(new Set());
    setConfirmPass(false);
    setManualZoom(null);
  }, []);

  const updatePartyGame = useCallback((partyId: string, nextGame: GameState) => {
    setParties((prev) =>
      prev.map((p) =>
        p.id === partyId ? { ...p, game: nextGame, updatedAt: Date.now() } : p
      )
    );
  }, []);

  // --- Online Room Connection Management ---
  const handleHostIncomingForRoom = useCallback(
    (code: string, msg: GuestMessage) => {
      const existingParty = partiesRef.current.find(
        (p) => p.game.mode === 'online' && p.roomCode === code && p.onlineRole === 'host'
      );
      const client = roomClientsRef.current.get(code);
      const d = dictRef.current;

      if (msg.type === 'join') {
        if (!existingParty) {
          const newGame = createNewGame({
            mode: 'online',
            playerNames: [playerNameRef.current.trim() || 'Hôte', msg.guestName || 'Ami'],
            roomCode: code
          });
          const newParty: PartyRecord = {
            id: createPartyId(),
            myPlayerIndex: 0,
            onlineRole: 'host',
            roomCode: code,
            game: newGame,
            updatedAt: Date.now()
          };
          setParties((prev) => [newParty, ...prev]);
          setActivePartyId(newParty.id);
          setScreen('game');
          resetTurnUI();
          client?.publishHost({
            type: 'state',
            state: newGame,
            timestamp: Date.now()
          });
          showToast(`${msg.guestName || 'Votre ami'} a rejoint la partie !`, 'info');
        } else {
          client?.publishHost({
            type: 'state',
            state: existingParty.game,
            timestamp: Date.now()
          });
        }
        return;
      }

      if (msg.type === 'sync_request' && existingParty) {
        client?.publishHost({
          type: 'state',
          state: existingParty.game,
          timestamp: Date.now()
        });
        return;
      }

      if (msg.type === 'action' && existingParty && d) {
        const current = existingParty.game;

        if (msg.action.kind === 'end') {
          const ended = endGameManually(current, msg.action.byName);
          updatePartyGame(existingParty.id, ended);
          client?.publishHost({
            type: 'state',
            state: ended,
            ackActionId: msg.actionId,
            timestamp: Date.now()
          });
          showToast(`${msg.action.byName} a terminé la partie (${code}).`, 'info');
          return;
        }

        if (current.currentPlayerIndex !== 1 || msg.turnNumber !== current.turnNumber) {
          client?.publishHost(
            {
              type: 'action_error',
              actionId: msg.actionId,
              message: 'Action expirée ou hors tour.',
              timestamp: Date.now()
            },
            false
          );
          return;
        }

        let nextState: GameState | null = null;
        let errorMsg = '';

        if (msg.action.kind === 'play') {
          const res = applyPlayMove(current, msg.action.placements, d);
          if (res.ok) nextState = res.state;
          else errorMsg = res.error;
        } else if (msg.action.kind === 'swap') {
          const res = applySwapMove(current, msg.action.tileIds);
          if (res.ok) nextState = res.state;
          else errorMsg = res.error;
        } else if (msg.action.kind === 'pass') {
          const res = applyPassMove(current);
          if (res.ok) nextState = res.state;
          else errorMsg = res.error;
        }

        if (nextState) {
          updatePartyGame(existingParty.id, nextState);
          client?.clearGuestPending();
          client?.publishHost({
            type: 'state',
            state: nextState,
            ackActionId: msg.actionId,
            timestamp: Date.now()
          });
          if (nextState.currentPlayerIndex === 0) {
            showWebTurnNotification(
              'Scrabble FR — À vous !',
              `${nextState.players[1].name} a joué dans le salon ${code}.`
            );
            if (existingParty.id !== activePartyIdRef.current) {
              showToast(`À vous de jouer contre ${nextState.players[1].name} (${code}) !`, 'info');
            }
          }
        } else {
          client?.clearGuestPending();
          client?.publishHost(
            {
              type: 'action_error',
              actionId: msg.actionId,
              message: errorMsg || 'Coup refusé.',
              timestamp: Date.now()
            },
            false
          );
        }
      }
    },
    [resetTurnUI, showToast, updatePartyGame]
  );

  const handleGuestIncomingForRoom = useCallback(
    (code: string, msg: HostMessage) => {
      const existingParty = partiesRef.current.find(
        (p) => p.game.mode === 'online' && p.roomCode === code && p.onlineRole === 'guest'
      );

      if (msg.type === 'waiting') {
        if (!existingParty) {
          setNetStatus(`Salon de ${msg.hostName} trouvé — synchronisation...`);
        }
        return;
      }

      if (msg.type === 'state') {
        if (!existingParty) {
          const newParty: PartyRecord = {
            id: createPartyId(),
            myPlayerIndex: 1,
            onlineRole: 'guest',
            roomCode: code,
            game: msg.state,
            updatedAt: Date.now()
          };
          setParties((prev) => [newParty, ...prev]);
          setActivePartyId(newParty.id);
          setScreen('game');
          resetTurnUI();
          return;
        }

        const prevGame = existingParty.game;
        updatePartyGame(existingParty.id, msg.state);
        setAwaitingAckPartyIds((prev) => {
          const next = new Set(prev);
          next.delete(existingParty.id);
          return next;
        });

        if (existingParty.id === activePartyIdRef.current) {
          if (prevGame.turnNumber !== msg.state.turnNumber || prevGame.version !== msg.state.version) {
            resetTurnUI();
          }
        }
        if (
          msg.state.status === 'playing' &&
          msg.state.currentPlayerIndex === 1 &&
          prevGame.currentPlayerIndex !== 1
        ) {
          showWebTurnNotification(
            'Scrabble FR — À vous !',
            `${msg.state.players[0].name} a joué dans le salon ${code}.`
          );
          if (existingParty.id !== activePartyIdRef.current) {
            showToast(`À vous de jouer contre ${msg.state.players[0].name} (${code}) !`, 'info');
          }
        }
        return;
      }

      if (msg.type === 'action_error' && existingParty) {
        setAwaitingAckPartyIds((prev) => {
          const next = new Set(prev);
          next.delete(existingParty.id);
          return next;
        });
        if (existingParty.id === activePartyIdRef.current) {
          showToast(msg.message, 'error');
        }
      }
    },
    [resetTurnUI, showToast, updatePartyGame]
  );

  const handleChatIncomingForRoom = useCallback(
    (code: string, msg: ChatPacket) => {
      if (msg.senderId === clientIdRef.current) return;
      const targetParty = partiesRef.current.find(
        (p) => p.game.mode === 'online' && p.roomCode === code
      );
      if (!targetParty) return;

      const isCurrentlyViewingChat =
        showChatRef.current && activePartyIdRef.current === targetParty.id;

      setParties((prev) =>
        prev.map((p) => {
          if (p.id !== targetParty.id) return p;
          const existing = p.chatMessages ?? [];
          if (existing.some((m) => m.id === msg.id)) return p;
          return {
            ...p,
            chatMessages: [
              ...existing,
              {
                id: msg.id,
                senderId: msg.senderId,
                senderName: msg.senderName,
                text: msg.text,
                timestamp: msg.timestamp
              }
            ],
            hasUnreadChat: isCurrentlyViewingChat ? false : true,
            updatedAt: Date.now()
          };
        })
      );

      if (!isCurrentlyViewingChat) {
        showToast(`💬 ${msg.senderName} : ${msg.text}`, 'info');
        showWebTurnNotification(`Message de ${msg.senderName}`, msg.text);
      }
    },
    [showToast]
  );

  const hostRoomHandlerRef = useRef(handleHostIncomingForRoom);
  hostRoomHandlerRef.current = handleHostIncomingForRoom;
  const guestRoomHandlerRef = useRef(handleGuestIncomingForRoom);
  guestRoomHandlerRef.current = handleGuestIncomingForRoom;
  const chatRoomHandlerRef = useRef(handleChatIncomingForRoom);
  chatRoomHandlerRef.current = handleChatIncomingForRoom;

  const ensureRoomClient = useCallback(
    (code: string, role: 'host' | 'guest', isWaitingLobby = false): OnlineRoomClient => {
      const existing = roomClientsRef.current.get(code);
      if (existing) return existing;

      const client = new OnlineRoomClient({
        onStatusChange: (status, detail) => {
          if (status === 'connected') {
            if (isWaitingLobby && role === 'host') {
              setNetStatus('En attente de votre ami...');
              client.publishHost({
                type: 'waiting',
                hostName: playerNameRef.current.trim() || 'Hôte',
                hostId: clientIdRef.current,
                timestamp: Date.now()
              });
            } else if (role === 'guest') {
              const hasParty = partiesRef.current.some(
                (p) => p.game.mode === 'online' && p.roomCode === code && p.onlineRole === 'guest'
              );
              if (hasParty) {
                client.publishGuest({
                  type: 'sync_request',
                  guestId: clientIdRef.current,
                  timestamp: Date.now()
                });
              } else if (isWaitingLobby) {
                setNetStatus(`Connecté ! Envoi de votre arrivée au salon ${code}...`);
                client.publishGuest({
                  type: 'join',
                  guestId: clientIdRef.current,
                  guestName: playerNameRef.current.trim() || 'Ami',
                  timestamp: Date.now()
                });
              }
            }
          } else if (isWaitingLobby && detail) {
            setNetStatus(detail);
          }
        },
        onGuestMessage: role === 'host' ? (m) => hostRoomHandlerRef.current(code, m) : undefined,
        onHostMessage: role === 'guest' ? (m) => guestRoomHandlerRef.current(code, m) : undefined,
        onChatMessage: (m) => chatRoomHandlerRef.current(code, m)
      });

      roomClientsRef.current.set(code, client);
      client.connect(code, role);
      return client;
    },
    []
  );

  // Keep all ongoing online parties connected in the background so simultaneous play works smoothly
  useEffect(() => {
    const activeCodes = new Set<string>();
    for (const p of parties) {
      if (p.game.mode === 'online' && p.game.status === 'playing' && p.roomCode && p.onlineRole) {
        activeCodes.add(p.roomCode);
        ensureRoomClient(p.roomCode, p.onlineRole, false);
      }
    }
    if (screen === 'waiting_host' || screen === 'waiting_guest') {
      if (waitingRoomCode) activeCodes.add(waitingRoomCode);
    }
    for (const [code, client] of roomClientsRef.current.entries()) {
      if (!activeCodes.has(code)) {
        client.disconnect();
        roomClientsRef.current.delete(code);
      }
    }
  }, [parties, screen, waitingRoomCode, ensureRoomClient]);

  // Disconnect all sockets on unmount
  useEffect(() => {
    return () => {
      for (const client of roomClientsRef.current.values()) {
        client.disconnect();
      }
      roomClientsRef.current.clear();
    };
  }, []);

  // Bot turn execution (runs for the active bot party, or even in background if bot's turn)
  useEffect(() => {
    if (!dict) return;
    const botWaiting = parties.filter(
      (p) => p.game.mode === 'bot' && p.game.status === 'playing' && p.game.currentPlayerIndex === 1
    );
    if (botWaiting.length === 0) return;

    const timer = setTimeout(() => {
      for (const party of botWaiting) {
        const g = party.game;
        const botRack = g.players[1].rack;
        const move = findBotMove(g.board, botRack, dict);
        if (move && move.length > 0) {
          const res = applyPlayMove(g, move, dict);
          if (res.ok) {
            updatePartyGame(party.id, res.state);
            if (party.id === activePartyIdRef.current) {
              const words = res.evalResult.words.map((w) => w.word).join(', ');
              showToast(`Robot a joué ${words} (+${res.evalResult.totalScore} pts)`, 'info');
            }
            continue;
          }
        }
        if (g.bag.length >= MIN_BAG_FOR_SWAP && botRack.length > 0) {
          const toSwap = botRack.slice(0, Math.min(3, botRack.length)).map((t) => t.id);
          const swapRes = applySwapMove(g, toSwap);
          if (swapRes.ok) {
            updatePartyGame(party.id, swapRes.state);
            if (party.id === activePartyIdRef.current) {
              showToast('Robot a échangé des lettres.', 'info');
            }
            continue;
          }
        }
        const passRes = applyPassMove(g);
        if (passRes.ok) {
          updatePartyGame(party.id, passRes.state);
          if (party.id === activePartyIdRef.current) {
            showToast('Robot a passé son tour.', 'info');
          }
        }
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [parties, dict, showToast, updatePartyGame]);

  const activePlayerIndex = useMemo(() => {
    if (!activeParty || !game) return 0;
    if (game.mode === 'local') return game.currentPlayerIndex;
    return activeParty.myPlayerIndex;
  }, [activeParty, game]);

  const activePlayer = game ? game.players[activePlayerIndex] : null;

  // Keep local rack display synced with game state changes
  useEffect(() => {
    if (!activePlayer) {
      setRackOrder([]);
      return;
    }
    setRackOrder((prev) => {
      const serverIds = new Set(activePlayer.rack.map((t) => t.id));
      const kept = prev.filter((t) => serverIds.has(t.id));
      const keptIds = new Set(kept.map((t) => t.id));
      const added = activePlayer.rack.filter((t) => !keptIds.has(t.id));
      return [...kept, ...added];
    });
  }, [activePlayer]);

  const isAwaitingAck = activeParty ? awaitingAckPartyIds.has(activeParty.id) : false;

  const isMyTurn = useMemo(() => {
    if (!activeParty || !game || game.status !== 'playing') return false;
    if (game.mode === 'local') return true;
    return game.currentPlayerIndex === activeParty.myPlayerIndex && !isAwaitingAck;
  }, [activeParty, game, isAwaitingAck]);

  const visibleRack = useMemo(() => {
    const pendingIds = new Set(pending.map((p) => p.tile.id));
    return rackOrder.filter((t) => !pendingIds.has(t.id));
  }, [rackOrder, pending]);

  // Compute max possible board score (including bonuses) asynchronously once per turn
  useEffect(() => {
    if (!dict || !activeParty || !game || !activePlayer || !isMyTurn) {
      setBestBoardMove(null);
      setCalculatingBest(false);
      return;
    }

    const cacheKey = `${activeParty.id}:${game.version}:${activePlayer.id}`;
    if (bestMoveCacheRef.current.has(cacheKey)) {
      setBestBoardMove(bestMoveCacheRef.current.get(cacheKey) ?? null);
      setCalculatingBest(false);
      return;
    }

    setCalculatingBest(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      const result = findBestBoardMove(game.board, activePlayer.rack, dict);
      if (cancelled) return;
      bestMoveCacheRef.current.set(cacheKey, result);
      setBestBoardMove(result);
      setCalculatingBest(false);
    }, 20);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [dict, activeParty, game, activePlayer, isMyTurn]);

  const liveEvaluation = useMemo(() => {
    if (!game || !dict || pending.length === 0) return null;
    return evaluateMove(game.board, pending, dict);
  }, [game, dict, pending]);

  // Highlight newly submitted move for 2 seconds
  useEffect(() => {
    if (!activeParty || !game || game.lastMoveCoords.length === 0) {
      setFlashMoveCoords([]);
      return;
    }
    const key = `${activeParty.id}:${game.turnNumber}:${game.lastMoveCoords.map((c) => `${c.row},${c.col}`).join('|')}`;
    if (lastFlashedKeyRef.current === key) return;
    lastFlashedKeyRef.current = key;

    setFlashMoveCoords(game.lastMoveCoords);
    const timer = setTimeout(() => {
      setFlashMoveCoords([]);
    }, 2000);
    return () => clearTimeout(timer);
  }, [activeParty?.id, game?.turnNumber, game?.lastMoveCoords]);

  // Zoom in ONLY once the first letter is placed on the board (unless toggled manually)
  const isZoomed = useMemo(() => {
    if (manualZoom !== null) return manualZoom;
    return pending.length > 0;
  }, [manualZoom, pending.length]);

  const focusCoord = useMemo(() => {
    if (!game) return null;
    if (dragState) return null;
    if (pending.length > 0) {
      const last = pending[pending.length - 1];
      return { row: last.row, col: last.col };
    }
    if (manualZoom === true) {
      return findBoardCenterFocus(game);
    }
    return null;
  }, [game, pending, manualZoom, dragState]);

  // --- Navigation & Party Creation ---
  const openParty = (partyId: string) => {
    setActivePartyId(partyId);
    resetTurnUI();
    setLocalPrivacyGate(false);
    setScreen('game');
  };

  const jumpToNextOngoingParty = () => {
    const nextId = getNextOngoingPartyId(parties, activePartyId);
    if (!nextId) {
      showToast('Aucune autre partie en cours.', 'info');
      return;
    }
    openParty(nextId);
  };

  const startOnlineHost = () => {
    void requestTurnNotificationPermission();
    const code = generateRoomCode();
    setWaitingRoomCode(code);
    setScreen('waiting_host');
    setNetStatus('Création du salon en ligne...');
    ensureRoomClient(code, 'host', true);
  };

  const startOnlineGuest = () => {
    void requestTurnNotificationPermission();
    const code = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) {
      showToast('Entrez un code de salon valide (ex: K7M4XP).');
      return;
    }
    // Check if already in this party
    const existing = parties.find((p) => p.game.mode === 'online' && p.roomCode === code);
    if (existing) {
      openParty(existing.id);
      return;
    }
    setWaitingRoomCode(code);
    setScreen('waiting_guest');
    setNetStatus(`Connexion au salon ${code}...`);
    ensureRoomClient(code, 'guest', true);
  };

  const startBotGame = () => {
    const newGame = createNewGame({
      mode: 'bot',
      playerNames: [playerName.trim() || 'Vous', 'Robot Lexique'],
      botSecondPlayer: true
    });
    const newParty: PartyRecord = {
      id: createPartyId(),
      myPlayerIndex: 0,
      onlineRole: null,
      game: newGame,
      updatedAt: Date.now()
    };
    setParties((prev) => [newParty, ...prev]);
    openParty(newParty.id);
  };

  const startLocalGame = () => {
    const newGame = createNewGame({
      mode: 'local',
      playerNames: [playerName.trim() || 'Joueur 1', 'Joueur 2']
    });
    const newParty: PartyRecord = {
      id: createPartyId(),
      myPlayerIndex: 0,
      onlineRole: null,
      game: newGame,
      updatedAt: Date.now()
    };
    setParties((prev) => [newParty, ...prev]);
    openParty(newParty.id);
  };

  const cancelWaitingLobby = () => {
    if (waitingRoomCode) {
      const client = roomClientsRef.current.get(waitingRoomCode);
      client?.disconnect();
      roomClientsRef.current.delete(waitingRoomCode);
      setWaitingRoomCode('');
    }
    setScreen('lobby');
  };

  const leaveToLobby = () => {
    resetTurnUI();
    setConfirmEndPartyId(null);
    setScreen('lobby');
  };

  const handleEndParty = (partyId: string) => {
    const target = parties.find((p) => p.id === partyId);
    if (!target || target.game.status === 'finished') {
      setConfirmEndPartyId(null);
      return;
    }

    const myName =
      target.game.players[target.myPlayerIndex]?.name || playerName.trim() || 'Un joueur';

    if (target.game.mode === 'online' && target.onlineRole === 'guest' && target.roomCode) {
      const client = roomClientsRef.current.get(target.roomCode);
      client?.publishGuest({
        type: 'action',
        guestId: clientIdRef.current,
        actionId: generateClientId('end'),
        turnNumber: target.game.turnNumber,
        action: { kind: 'end', byName: myName },
        timestamp: Date.now()
      });
    }

    const ended = endGameManually(target.game, myName);
    updatePartyGame(partyId, ended);

    if (target.game.mode === 'online' && target.onlineRole === 'host' && target.roomCode) {
      const client = roomClientsRef.current.get(target.roomCode);
      client?.publishHost({
        type: 'state',
        state: ended,
        timestamp: Date.now()
      });
    }

    if (partyId === activePartyId) {
      resetTurnUI();
    }
    setConfirmEndPartyId(null);
    showToast('Partie terminée.', 'info');
  };

  const handleDeleteParty = (partyId: string) => {
    setParties((prev) => prev.filter((p) => p.id !== partyId));
    if (activePartyId === partyId) {
      setActivePartyId(null);
      setScreen('lobby');
    }
  };

  const shareInvite = async (codeToShare: string) => {
    const text = `Rejoins ma partie de Scrabble Français !\nCode du salon : ${codeToShare}\nOuvre l'application Scrabble FR et entre ce code dans "Rejoindre".`;
    try {
      await Share.share({
        title: 'Invitation Scrabble FR',
        text,
        dialogTitle: 'Inviter un ami à jouer'
      });
    } catch {
      try {
        await navigator.clipboard.writeText(codeToShare);
        showToast(`Code ${codeToShare} copié !`, 'info');
      } catch {
        showToast(`Partagez ce code : ${codeToShare}`, 'info');
      }
    }
  };

  const copyCode = async (codeToCopy: string) => {
    try {
      await navigator.clipboard.writeText(codeToCopy);
      showToast(`Code ${codeToCopy} copié !`, 'info');
    } catch {
      showToast(`Code : ${codeToCopy}`, 'info');
    }
  };

  const openChatModal = () => {
    if (!activeParty) return;
    setShowChat(true);
    if (activeParty.hasUnreadChat) {
      setParties((prev) =>
        prev.map((p) => (p.id === activeParty.id ? { ...p, hasUnreadChat: false } : p))
      );
    }
  };

  const sendChatMessage = (text: string) => {
    if (!activeParty || !activeParty.roomCode || !activePlayer) return;
    const msg: ChatPacket = {
      type: 'chat',
      id: generateClientId('msg'),
      senderId: clientIdRef.current,
      senderName: activePlayer.name || playerName.trim() || 'Moi',
      text,
      timestamp: Date.now()
    };
    setParties((prev) =>
      prev.map((p) =>
        p.id === activeParty.id
          ? {
              ...p,
              chatMessages: [
                ...(p.chatMessages ?? []),
                {
                  id: msg.id,
                  senderId: msg.senderId,
                  senderName: msg.senderName,
                  text: msg.text,
                  timestamp: msg.timestamp
                }
              ],
              updatedAt: Date.now()
            }
          : p
      )
    );
    const client = roomClientsRef.current.get(activeParty.roomCode);
    client?.publishChat(msg);
  };

  // --- Gameplay Actions ---
  const commitAction = (action: PlayerAction) => {
    if (!activeParty || !game || !dict) return;

    if (game.mode === 'online' && activeParty.onlineRole === 'guest' && activeParty.roomCode) {
      const client = roomClientsRef.current.get(activeParty.roomCode);
      setAwaitingAckPartyIds((prev) => new Set(prev).add(activeParty.id));
      client?.publishGuest({
        type: 'action',
        guestId: clientIdRef.current,
        actionId: generateClientId('act'),
        turnNumber: game.turnNumber,
        action,
        timestamp: Date.now()
      });
      return;
    }

    let nextState: GameState | null = null;
    if (action.kind === 'play') {
      const res = applyPlayMove(game, action.placements, dict);
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      nextState = res.state;
      showToast(`+${res.evalResult.totalScore} points !`, 'info');
    } else if (action.kind === 'swap') {
      const res = applySwapMove(game, action.tileIds);
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      nextState = res.state;
      showToast('Lettres échangées.', 'info');
    } else if (action.kind === 'pass') {
      const res = applyPassMove(game);
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      nextState = res.state;
      showToast('Tour passé.', 'info');
    }

    if (!nextState) return;
    updatePartyGame(activeParty.id, nextState);
    resetTurnUI();

    if (game.mode === 'local' && nextState.status === 'playing') {
      setLocalPrivacyGate(true);
    }

    if (game.mode === 'online' && activeParty.onlineRole === 'host' && activeParty.roomCode) {
      const client = roomClientsRef.current.get(activeParty.roomCode);
      client?.publishHost({
        type: 'state',
        state: nextState,
        timestamp: Date.now()
      });
    }
  };

  const handleRackTileTap = (tile: Tile) => {
    if (Date.now() < suppressClickUntilRef.current) return;
    if (!isMyTurn) return;
    if (swapMode) {
      setSwapIds((prev) => {
        const next = new Set(prev);
        if (next.has(tile.id)) next.delete(tile.id);
        else next.add(tile.id);
        return next;
      });
      return;
    }
    setSelectedTileId((prev) => (prev === tile.id ? null : tile.id));
  };

  const handleCellTap = (row: number, col: number) => {
    if (Date.now() < suppressClickUntilRef.current) return;
    if (!game || !isMyTurn || swapMode) return;

    const existingPendingIdx = pending.findIndex((p) => p.row === row && p.col === col);
    if (existingPendingIdx !== -1) {
      const removed = pending[existingPendingIdx];
      setPending((prev) => prev.filter((_, idx) => idx !== existingPendingIdx));
      setSelectedTileId(removed.tile.id);
      return;
    }

    if (game.board[row][col] !== null) return;
    if (!selectedTileId) return;

    const tile = visibleRack.find((t) => t.id === selectedTileId);
    if (!tile) return;

    if (tile.letter === '?') {
      setJokerTarget({ row, col, tile });
      return;
    }

    setPending((prev) => [...prev, { row, col, tile }]);
    setSelectedTileId(null);
    setConfirmPass(false);
  };

  // --- Pointer Drag & Drop ---
  const findDropTargetAtPoint = useCallback((clientX: number, clientY: number) => {
    // Check rack box vertical band first using slot horizontal centers so rack reordering is rock-solid
    const rackBoxEl = document.querySelector('.rack-box');
    if (rackBoxEl) {
      const rackRect = rackBoxEl.getBoundingClientRect();
      if (clientY >= rackRect.top - 24 && clientY <= rackRect.bottom + 32) {
        const slotEls = Array.from(rackBoxEl.querySelectorAll<HTMLElement>('[data-rack-slot]'));
        let bestIdx = -1;
        let bestDist = Infinity;
        for (const el of slotEls) {
          const idx = Number(el.dataset.rackSlot);
          if (Number.isNaN(idx)) continue;
          const r = el.getBoundingClientRect();
          const cx = (r.left + r.right) / 2;
          const d = Math.abs(clientX - cx);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
          }
        }
        if (bestIdx !== -1) {
          return { kind: 'rack-slot' as const, slotIndex: bestIdx };
        }
        return { kind: 'rack' as const };
      }
    }

    // Match visual ghost offset (slightly above finger so thumb never obscures the target square)
    const targetY = clientY - 34;
    const els = document.elementsFromPoint(clientX, targetY);
    for (const el of els) {
      const cellAttr = (el as HTMLElement).dataset?.boardCell;
      if (cellAttr) {
        const [rStr, cStr] = cellAttr.split(',');
        const row = Number(rStr);
        const col = Number(cStr);
        if (!Number.isNaN(row) && !Number.isNaN(col)) {
          return { kind: 'cell' as const, row, col };
        }
      }
    }
    return null;
  }, []);

  const visibleRackRef = useRef<Tile[]>(visibleRack);
  visibleRackRef.current = visibleRack;

  const startTileDrag = useCallback(
    (
      e: React.PointerEvent,
      tile: Tile,
      source: 'rack' | { row: number; col: number },
      assignedLetter?: string
    ) => {
      if (swapMode) return;
      if (source !== 'rack' && !isMyTurn) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const startX = e.clientX;
      const startY = e.clientY;
      let draggingStarted = false;

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!draggingStarted && Math.hypot(dx, dy) >= 8) {
          draggingStarted = true;
          setDragState({
            tile,
            assignedLetter,
            source,
            clientX: ev.clientX,
            clientY: ev.clientY
          });
        }
        if (draggingStarted) {
          setDragState((prev) =>
            prev ? { ...prev, clientX: ev.clientX, clientY: ev.clientY } : null
          );
          const target = findDropTargetAtPoint(ev.clientX, ev.clientY);
          if (target?.kind === 'cell' && isMyTurn) {
            setHoverCell({ row: target.row, col: target.col });
            setHoverRackSlot(null);
          } else if (target?.kind === 'rack-slot') {
            setHoverRackSlot(target.slotIndex);
            setHoverCell(null);
          } else {
            setHoverCell(null);
            setHoverRackSlot(null);
          }
        }
      };

      const onUp = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);

        if (!draggingStarted) return;

        suppressClickUntilRef.current = Date.now() + 250;
        const target = findDropTargetAtPoint(ev.clientX, ev.clientY);
        setDragState(null);
        setHoverCell(null);
        setHoverRackSlot(null);

        const currentGame = partiesRef.current.find((p) => p.id === activePartyIdRef.current)?.game;
        if (!currentGame) return;

        if (target?.kind === 'rack-slot') {
          if (source !== 'rack') {
            setPending((prev) =>
              prev.filter((p) => !(p.row === source.row && p.col === source.col))
            );
          }
          const targetVisibleTile = visibleRackRef.current[target.slotIndex] ?? null;
          setRackOrder((prev) =>
            reorderRackTiles(prev, tile.id, targetVisibleTile ? targetVisibleTile.id : null)
          );
          setSelectedTileId(null);
          return;
        }

        if (target?.kind === 'cell' && isMyTurn) {
          const { row, col } = target;
          if (currentGame.board[row][col] !== null) return;

          setPending((prev) => {
            const occupiedByOther = prev.some(
              (p) =>
                p.row === row &&
                p.col === col &&
                !(source !== 'rack' && source.row === p.row && source.col === p.col)
            );
            if (occupiedByOther) return prev;

            const filtered =
              source === 'rack'
                ? prev
                : prev.filter((p) => !(p.row === source.row && p.col === source.col));

            if (tile.letter === '?' && !assignedLetter) {
              setJokerTarget({ row, col, tile });
              return filtered;
            }
            return [...filtered, { row, col, tile, assignedLetter }];
          });
          setSelectedTileId(null);
          setConfirmPass(false);
        } else if (source !== 'rack') {
          setPending((prev) =>
            prev.filter((p) => !(p.row === source.row && p.col === source.col))
          );
          setSelectedTileId(null);
        }
      };

      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isMyTurn, swapMode, findDropTargetAtPoint]
  );

  const handlePickJokerLetter = (letter: string) => {
    if (!jokerTarget) return;
    setPending((prev) => [
      ...prev,
      { row: jokerTarget.row, col: jokerTarget.col, tile: jokerTarget.tile, assignedLetter: letter }
    ]);
    setJokerTarget(null);
    setSelectedTileId(null);
  };

  const handleShuffleRack = () => {
    setRackOrder((prev) => shuffleArray(prev));
  };

  const handleRecallAll = () => {
    setPending([]);
    setSelectedTileId(null);
    setManualZoom(null);
  };

  const handleToggleSwap = () => {
    if (!game || !isMyTurn) return;
    if (game.bag.length < MIN_BAG_FOR_SWAP) {
      showToast(`Échange impossible : il reste moins de ${MIN_BAG_FOR_SWAP} lettres dans le sac.`);
      return;
    }
    if (!swapMode) {
      setPending([]);
      setSelectedTileId(null);
      setManualZoom(null);
      setSwapIds(new Set());
      setSwapMode(true);
    } else {
      setSwapMode(false);
      setSwapIds(new Set());
    }
  };

  const handleRematch = () => {
    if (!activeParty || !game) return;
    if (game.mode === 'online') {
      if (activeParty.onlineRole !== 'host' || !activeParty.roomCode) {
        showToast("Seul l'hôte peut relancer une nouvelle partie dans ce salon.", 'info');
        return;
      }
      const next = createNewGame({
        mode: 'online',
        playerNames: game.players.map((p) => p.name),
        roomCode: activeParty.roomCode
      });
      updatePartyGame(activeParty.id, next);
      resetTurnUI();
      const client = roomClientsRef.current.get(activeParty.roomCode);
      client?.publishHost({
        type: 'state',
        state: next,
        timestamp: Date.now()
      });
    } else if (game.mode === 'bot') {
      startBotGame();
    } else {
      startLocalGame();
    }
  };

  // --- Loading Screen ---
  if (!dict) {
    return (
      <div className="app-shell" style={{ justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
        <div className="menu-card" style={{ width: '100%' }}>
          <h2 style={{ justifyContent: 'center', color: '#fde68a' }}>SCRABBLE FR</h2>
          {dictError ? (
            <p style={{ color: '#fca5a5' }}>{dictError}</p>
          ) : (
            <p style={{ color: '#a7c4b8' }}>Chargement du dictionnaire français (311 000+ mots)…</p>
          )}
        </div>
      </div>
    );
  }

  // --- Lobby Screen ---
  if (screen === 'lobby') {
    return (
      <div className="app-shell">
        <div className="lobby-wrap">
          <div className="hero-card">
            <h1>SCRABBLE FR</h1>
            <p>Dictionnaire français officiel • Parties simultanées • En ligne</p>
          </div>

          {toast && <div className={`toast-banner ${toast.kind === 'info' ? 'info' : ''}`}>{toast.text}</div>}

          {/* Ongoing Parties List */}
          {ongoingParties.length > 0 && (
            <div className="menu-card">
              <h2>
                <Play size={17} color="#10b981" /> Parties en cours ({ongoingParties.length})
              </h2>
              {ongoingParties.map((party) => {
                const g = party.game;
                const myTurn = isPartyMyTurn(party);
                const opp = g.players[party.myPlayerIndex === 0 ? 1 : 0];
                const modeLabel =
                  g.mode === 'online'
                    ? `En ligne • ${party.roomCode}`
                    : g.mode === 'bot'
                      ? 'Contre IA'
                      : 'Local 2J';

                return (
                  <div key={party.id} className={`party-card ${myTurn ? 'my-turn' : ''}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: 14 }}>
                          {g.players[0].name} ({g.players[0].score}) vs {g.players[1].name} ({g.players[1].score})
                        </div>
                        <div style={{ fontSize: 11, color: '#a7c4b8' }}>
                          {modeLabel} • Tour {g.turnNumber}
                        </div>
                      </div>
                      <span className={`party-badge ${myTurn ? 'turn' : 'wait'}`}>
                        {myTurn ? 'À vous' : `Tour ${opp?.name ?? ''}`}
                      </span>
                    </div>

                    <div className="row-gap">
                      <button
                        type="button"
                        className="btn-full btn-emerald"
                        style={{ padding: '8px 10px', fontSize: 13 }}
                        onClick={() => openParty(party.id)}
                      >
                        <Play size={14} /> Reprendre
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '8px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        onClick={() => setConfirmEndPartyId(party.id)}
                      >
                        <Flag size={14} /> Terminer
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="menu-card">
            <label style={{ fontSize: 13, fontWeight: 700, color: '#a7c4b8' }}>Votre pseudo</label>
            <input
              className="text-input"
              maxLength={16}
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="Ex: Jean"
            />
          </div>

          <div className="menu-card">
            <h2>
              <Wifi size={18} color="#10b981" /> Nouvelle partie avec un ami en ligne
            </h2>
            <p style={{ margin: 0, fontSize: 12, color: '#a7c4b8' }}>
              Créez un salon et partagez le code à 6 caractères à votre ami (même sans compte).
            </p>
            <button type="button" className="btn-full btn-emerald" onClick={startOnlineHost}>
              <Share2 size={17} /> Créer un salon & inviter un ami
            </button>

            <div className="row-gap" style={{ marginTop: 4 }}>
              <input
                className="text-input"
                maxLength={8}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Code (ex: K7M4XP)"
                style={{ textTransform: 'uppercase', letterSpacing: 2, fontWeight: 700 }}
              />
              <button
                type="button"
                className="btn-gold"
                style={{ padding: '0 18px', borderRadius: 10, fontWeight: 800 }}
                onClick={startOnlineGuest}
              >
                Rejoindre
              </button>
            </div>
          </div>

          <div className="menu-card">
            <h2>
              <Bot size={18} color="#f59e0b" /> Nouvelle partie hors ligne
            </h2>
            <div className="row-gap">
              <button type="button" className="btn-full btn-secondary" onClick={startBotGame}>
                <Bot size={16} /> Contre l’IA
              </button>
              <button type="button" className="btn-full btn-secondary" onClick={startLocalGame}>
                <Users size={16} /> 2 Joueurs ici
              </button>
            </div>
          </div>

          {/* Finished Parties List */}
          {finishedParties.length > 0 && (
            <div className="menu-card">
              <h2>Parties terminées ({finishedParties.length})</h2>
              {finishedParties.map((party) => {
                const g = party.game;
                const winner = g.winnerId ? g.players.find((p) => p.id === g.winnerId)?.name : null;
                return (
                  <div key={party.id} className="party-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {g.players[0].name} {g.players[0].score} – {g.players[1].score} {g.players[1].name}
                        </div>
                        <div style={{ fontSize: 11, color: '#a7c4b8' }}>
                          {winner ? `Vainqueur : ${winner}` : 'Match nul'}
                        </div>
                      </div>
                      <div className="row-gap">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => openParty(party.id)}
                        >
                          Voir
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => handleDeleteParty(party.id)}
                          aria-label="Supprimer la partie"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <button type="button" className="btn-full btn-secondary" onClick={() => setShowRules(true)}>
            <HelpCircle size={16} /> Règles & barre de potentiel
          </button>
        </div>

        {confirmEndPartyId && (
          <div className="modal-backdrop" onClick={() => setConfirmEndPartyId(null)}>
            <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
              <h3 style={{ margin: 0 }}>Terminer cette partie ?</h3>
              <p style={{ margin: 0, fontSize: 13, color: '#a7c4b8' }}>
                La partie sera clôturée avec les scores actuels.
              </p>
              <div className="row-gap">
                <button
                  type="button"
                  className="btn-full btn-gold"
                  onClick={() => handleEndParty(confirmEndPartyId)}
                >
                  Terminer la partie
                </button>
                <button
                  type="button"
                  className="btn-full btn-secondary"
                  onClick={() => setConfirmEndPartyId(null)}
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        )}

        {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      </div>
    );
  }

  // --- Waiting Host / Guest Screens ---
  if (screen === 'waiting_host' || screen === 'waiting_guest') {
    return (
      <div className="app-shell" style={{ justifyContent: 'center' }}>
        <div className="menu-card" style={{ gap: 14 }}>
          <h2 style={{ justifyContent: 'center', fontSize: 19 }}>
            {screen === 'waiting_host' ? 'Salon d’invitation prêt' : `Salon ${waitingRoomCode}`}
          </h2>
          <div className="room-code-display">{waitingRoomCode}</div>
          <p style={{ margin: 0, textAlign: 'center', fontSize: 13, color: '#a7c4b8' }}>{netStatus}</p>

          {screen === 'waiting_host' && (
            <div className="row-gap">
              <button type="button" className="btn-full btn-emerald" onClick={() => shareInvite(waitingRoomCode)}>
                <Share2 size={17} /> Envoyer l’invitation
              </button>
              <button type="button" className="btn-full btn-secondary" onClick={() => copyCode(waitingRoomCode)}>
                <Copy size={17} /> Copier
              </button>
            </div>
          )}

          {screen === 'waiting_guest' && (
            <button
              type="button"
              className="btn-full btn-gold"
              onClick={() => {
                const client = roomClientsRef.current.get(waitingRoomCode);
                client?.publishGuest({
                  type: 'join',
                  guestId: clientIdRef.current,
                  guestName: playerName.trim() || 'Ami',
                  timestamp: Date.now()
                });
              }}
            >
              Renvoyer ma demande
            </button>
          )}

          <button type="button" className="btn-full btn-secondary" onClick={cancelWaitingLobby}>
            Annuler et revenir au menu
          </button>
        </div>
      </div>
    );
  }

  // --- Main Game Screen ---
  if (!activeParty || !game || !activePlayer) return null;

  const p0 = game.players[0];
  const p1 = game.players[1];

  return (
    <div className="app-shell">
      {/* Top Header */}
      <div className="top-bar">
        <div className="brand-pill">
          <button type="button" className="icon-btn" onClick={leaveToLobby} aria-label="Accueil">
            <Home size={15} />
          </button>
          <span>{game.mode === 'online' ? activeParty.roomCode : 'SCRABBLE'}</span>
        </div>

        <div className="top-actions">
          {ongoingParties.length >= 2 && (
            <button
              type="button"
              className="icon-btn next-party-btn"
              onClick={jumpToNextOngoingParty}
              title="Passer à la partie suivante en cours"
            >
              <ArrowRightCircle size={14} />
              <span>Suiv. ({ongoingParties.length})</span>
              {otherOngoingReady && <span className="next-party-dot" />}
            </button>
          )}

          {game.mode === 'online' && activeParty.roomCode && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => shareInvite(activeParty.roomCode!)}
              title="Inviter"
            >
              <Share2 size={14} />
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => setManualZoom(!isZoomed)}
            title="Zoom plateau"
          >
            {isZoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
          </button>

          <button type="button" className="icon-btn" onClick={() => setShowHistory(true)} title="Historique">
            <History size={14} />
          </button>

          {game.status === 'playing' && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setConfirmEndPartyId(activeParty.id)}
              title="Terminer la partie"
            >
              <Flag size={14} color="#fca5a5" />
            </button>
          )}

          <button type="button" className="icon-btn" onClick={() => setShowRules(true)} title="Règles">
            <HelpCircle size={14} />
          </button>
        </div>
      </div>

      {/* Players & Bag */}
      <div className="players-strip">
        <div className={`player-card ${game.currentPlayerIndex === 0 && game.status === 'playing' ? 'active' : ''}`}>
          <div style={{ minWidth: 0 }}>
            <div className="player-name">{p0.name}</div>
            <div className="player-sub">{game.mode === 'online' && activeParty.myPlayerIndex === 0 ? 'Vous' : 'J1'}</div>
          </div>
          <div className="player-score">{p0.score}</div>
        </div>

        <div className="bag-pill">
          <span>SAC</span>
          <strong>{game.bag.length}</strong>
        </div>

        <div className={`player-card ${game.currentPlayerIndex === 1 && game.status === 'playing' ? 'active' : ''}`}>
          <div style={{ minWidth: 0 }}>
            <div className="player-name">{p1.name}</div>
            <div className="player-sub">
              {game.mode === 'online' && activeParty.myPlayerIndex === 1 ? 'Vous' : p1.isBot ? 'IA' : 'J2'}
            </div>
          </div>
          <div className="player-score">{p1.score}</div>
        </div>
      </div>

      {toast && <div className={`toast-banner ${toast.kind === 'info' ? 'info' : ''}`}>{toast.text}</div>}

      {/* Last Move Definition Bar + Official Dictionary Icon */}
      <div className="last-move-row">
        <div className="last-move-bar">
          {game.history[0]?.type === 'play' && (game.history[0].words?.length ?? 0) > 0 ? (
            <>
              <span style={{ color: '#a7c4b8', fontSize: 11, whiteSpace: 'nowrap' }}>
                <strong>{game.history[0].playerName}</strong> (+{game.history[0].score}) :
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {game.history[0].words!.map((w, idx) => (
                  <button
                    key={`${w}-${idx}`}
                    type="button"
                    className="def-word-pill"
                    onClick={() => setLookupWord(w)}
                  >
                    <BookOpen size={11} />
                    {w}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <span style={{ color: '#a7c4b8', fontSize: 11 }}>
              Aucun mot joué pour l’instant
            </span>
          )}
        </div>

        <button
          type="button"
          className="dict-mini-btn"
          onClick={() => setShowOfficialDict(true)}
          title="Dictionnaire officiel français"
        >
          <BookMarked size={15} />
          <span>Dico</span>
        </button>
      </div>

      {/* Game Over Banner */}
      {game.status === 'finished' && (
        <div className="menu-card" style={{ border: '1px solid #f59e0b', gap: 8 }}>
          <strong style={{ color: '#fde68a', fontSize: 15 }}>
            Partie terminée —{' '}
            {game.winnerId
              ? `Victoire de ${game.players.find((p) => p.id === game.winnerId)?.name} !`
              : 'Match nul !'}
          </strong>
          {game.endReason && <span style={{ fontSize: 12, color: '#a7c4b8' }}>{game.endReason}</span>}
          <div className="row-gap">
            <button type="button" className="btn-full btn-emerald" onClick={handleRematch}>
              Rejouer
            </button>
            <button type="button" className="btn-full btn-secondary" onClick={leaveToLobby}>
              Accueil
            </button>
          </div>
        </div>
      )}

      {/* 15x15 Board with smooth auto-zoom & drag-drop */}
      <Board
        board={game.board}
        pending={pending}
        flashMoveCoords={flashMoveCoords}
        zoomed={isZoomed}
        focusCoord={focusCoord}
        hasSelectedRackTile={Boolean(selectedTileId && isMyTurn && !swapMode)}
        hoverCell={hoverCell}
        draggingFrom={dragState && dragState.source !== 'rack' ? dragState.source : null}
        onCellTap={handleCellTap}
        onPendingPointerDown={(e, tile, r, c, assigned) =>
          startTileDrag(e, tile, { row: r, col: c }, assigned)
        }
      />

      {/* Visual Score Progress Bar + Online Chat Icon */}
      <div className="score-bar-row">
        <ScoreBar
          bestMove={bestBoardMove}
          calculating={calculatingBest}
          evaluation={liveEvaluation}
          hasPending={pending.length > 0}
          isMyTurn={isMyTurn}
        />

        {game.mode === 'online' && (
          <button
            type="button"
            className="side-action-btn"
            onClick={openChatModal}
            aria-label="Ouvrir le chat"
            title="Chat avec votre ami"
          >
            <MessageCircle size={18} color="#fde68a" />
            <span>Chat</span>
            {activeParty.hasUnreadChat && <span className="unread-dot" />}
          </button>
        )}
      </div>

      {/* Swap helper bar */}
      {swapMode && (
        <div className="toast-banner info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Touchez les lettres à échanger ({swapIds.size})</span>
          <div className="row-gap">
            <button
              type="button"
              className="icon-btn"
              style={{ background: '#10b981', color: '#042f2e' }}
              disabled={swapIds.size === 0}
              onClick={() => commitAction({ kind: 'swap', tileIds: Array.from(swapIds) })}
            >
              Échanger ({swapIds.size})
            </button>
            <button type="button" className="icon-btn" onClick={handleToggleSwap}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* Pass confirmation bar */}
      {confirmPass && (
        <div className="toast-banner info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Passer votre tour sans jouer ?</span>
          <div className="row-gap">
            <button
              type="button"
              className="icon-btn"
              style={{ background: '#f59e0b', color: '#451a03' }}
              onClick={() => commitAction({ kind: 'pass' })}
            >
              Confirmer
            </button>
            <button type="button" className="icon-btn" onClick={() => setConfirmPass(false)}>
              Non
            </button>
          </div>
        </div>
      )}

      {/* Player Rack */}
      <div className="rack-box" data-rack-drop="true">
        {Array.from({ length: RACK_SIZE }).map((_, slotIdx) => {
          const tile = visibleRack[slotIdx];
          const isBeingDraggedFromRack =
            dragState?.source === 'rack' && dragState.tile.id === tile?.id;
          const isRackHover = hoverRackSlot === slotIdx;
          if (!tile) {
            return (
              <div
                key={`empty-${slotIdx}`}
                data-rack-slot={slotIdx}
                className={`rack-slot ${isRackHover ? 'rack-hover' : ''}`}
              />
            );
          }
          const isSelected = selectedTileId === tile.id;
          const isSwapSelected = swapIds.has(tile.id);
          const isJoker = tile.letter === '?';

          return (
            <div
              key={tile.id}
              data-rack-slot={slotIdx}
              className={`rack-slot ${isRackHover ? 'rack-hover' : ''}`}
            >
              <button
                type="button"
                className={`rack-tile-btn ${isSelected ? 'selected' : ''} ${isSwapSelected ? 'swap-selected' : ''} ${isBeingDraggedFromRack ? 'dragging-origin' : ''}`}
                onPointerDown={(e) => startTileDrag(e, tile, 'rack')}
                onClick={() => handleRackTileTap(tile)}
                aria-label={`Tuile ${isJoker ? 'Joker' : tile.letter}`}
              >
                <div className={`tile ${isJoker ? 'joker-tile' : ''}`}>
                  <span className="tile-letter">{isJoker ? '★' : tile.letter}</span>
                  <span className="tile-pts">{tile.points}</span>
                </div>
              </button>
            </div>
          );
        })}
      </div>

      {/* Action Buttons */}
      <div className="controls-grid">
        <button
          type="button"
          className="ctrl-btn"
          onClick={handleRecallAll}
          disabled={!isMyTurn || pending.length === 0}
        >
          <RotateCcw size={16} />
          Rappeler
        </button>

        <button type="button" className="ctrl-btn" onClick={handleShuffleRack} disabled={visibleRack.length < 2}>
          <Shuffle size={16} />
          Mélanger
        </button>

        <button
          type="button"
          className={`ctrl-btn ${swapMode ? 'warn' : ''}`}
          onClick={handleToggleSwap}
          disabled={!isMyTurn || game.bag.length < MIN_BAG_FOR_SWAP}
        >
          <ArrowLeftRight size={16} />
          Échanger
        </button>

        <button
          type="button"
          className="ctrl-btn"
          onClick={() => setConfirmPass((v) => !v)}
          disabled={!isMyTurn}
        >
          <SkipForward size={16} />
          Passer
        </button>

        <button
          type="button"
          className={`ctrl-btn primary ${liveEvaluation?.valid ? 'ready' : ''}`}
          onClick={() => commitAction({ kind: 'play', placements: pending })}
          disabled={!isMyTurn || pending.length === 0 || isAwaitingAck}
        >
          <Check size={16} />
          {liveEvaluation?.valid ? `Valider +${liveEvaluation.totalScore}` : 'Valider'}
        </button>
      </div>

      {/* Confirm End Party Modal */}
      {confirmEndPartyId && (
        <div className="modal-backdrop" onClick={() => setConfirmEndPartyId(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>Terminer cette partie ?</h3>
            <p style={{ margin: 0, fontSize: 13, color: '#a7c4b8' }}>
              La partie sera clôturée définitivement avec les scores actuels ({p0.name} {p0.score} – {p1.score} {p1.name}).
            </p>
            <div className="row-gap">
              <button
                type="button"
                className="btn-full btn-gold"
                onClick={() => handleEndParty(confirmEndPartyId)}
              >
                Oui, terminer
              </button>
              <button
                type="button"
                className="btn-full btn-secondary"
                onClick={() => setConfirmEndPartyId(null)}
              >
                Continuer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Local Pass-and-Play Privacy Curtain */}
      {localPrivacyGate && (
        <div className="modal-backdrop">
          <div className="modal-panel" style={{ textAlign: 'center' }}>
            <h3 style={{ margin: 0 }}>Passez le téléphone à {activePlayer.name}</h3>
            <p style={{ margin: 0, fontSize: 13, color: '#a7c4b8' }}>
              Touchez le bouton ci-dessous uniquement lorsque {activePlayer.name} a l’écran en main.
            </p>
            <button type="button" className="btn-full btn-emerald" onClick={() => setLocalPrivacyGate(false)}>
              Afficher le chevalet de {activePlayer.name}
            </button>
          </div>
        </div>
      )}

      {jokerTarget && (
        <JokerModal onPick={handlePickJokerLetter} onCancel={() => setJokerTarget(null)} />
      )}
      {showHistory && (
        <HistoryModal
          game={game}
          onLookupWord={(w) => setLookupWord(w)}
          onClose={() => setShowHistory(false)}
        />
      )}
      {showChat && game.mode === 'online' && activeParty.roomCode && (
        <ChatModal
          roomCode={activeParty.roomCode}
          opponentName={
            game.players[activeParty.myPlayerIndex === 0 ? 1 : 0]?.name || 'Votre ami'
          }
          myClientId={clientIdRef.current}
          messages={activeParty.chatMessages ?? []}
          onSend={sendChatMessage}
          onClose={() => setShowChat(false)}
        />
      )}
      {showOfficialDict && dict && (
        <OfficialDictModal
          dict={dict}
          onLookupDefinition={(w) => setLookupWord(w)}
          onClose={() => setShowOfficialDict(false)}
        />
      )}
      {lookupWord && (
        <DefinitionModal word={lookupWord} onClose={() => setLookupWord(null)} />
      )}
      {showRules && <RulesModal onClose={() => setShowRules(false)} />}

      {/* Floating Ghost Tile while dragging */}
      {dragState && (
        <div
          className="drag-ghost"
          style={{ left: dragState.clientX, top: dragState.clientY }}
        >
          <div className={`tile pending ${dragState.tile.letter === '?' ? 'joker-tile' : ''}`}>
            <span className="tile-letter">
              {dragState.tile.letter === '?'
                ? dragState.assignedLetter ?? '★'
                : dragState.tile.letter}
            </span>
            <span className="tile-pts">{dragState.tile.points}</span>
          </div>
        </div>
      )}
    </div>
  );
}
