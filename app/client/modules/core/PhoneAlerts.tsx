// Phone at the table (global component, core-owned): keeps the screen awake while the table is open (phones only;
// the player turns it off in « More »), and vibrates when one of your characters' turn comes up and when an attack
// waits for your defense / damage resistance. Docs: docs/modules/workspace.md (« Phone »).
import { useEffect, useRef, useState } from 'react';
import { useWakeLock, buzz } from '../../lib/wake-lock.ts';
import { ownsActorId, PENDING } from '../combat/attack-common.ts';
import { useNarrow } from './Workspace.tsx';
import type { GameProps } from '../../lib/net.ts';

// « Keep the screen on » preference, per browser (on by default).
const AWAKE_KEY = 'sr.phone.awake';
const awakeListeners = new Set<(on: boolean) => void>();
function readAwake(): boolean {
  try {
    return localStorage.getItem(AWAKE_KEY) !== '0';
  } catch {
    return true;
  }
}
export function setKeepAwake(on: boolean) {
  try {
    localStorage.setItem(AWAKE_KEY, on ? '1' : '0');
  } catch {}
  for (const l of awakeListeners) l(on);
}
export function useKeepAwake(): boolean {
  const [on, set] = useState(readAwake);
  useEffect(() => {
    awakeListeners.add(set);
    return () => {
      awakeListeners.delete(set);
    };
  }, []);
  return on;
}

export const BUZZ_TURN = [160, 80, 160];
export const BUZZ_DEFEND = [90, 50, 90, 50, 260];

export default function PhoneAlerts({ game }: GameProps) {
  const narrow = useNarrow();
  const awake = useKeepAwake();
  useWakeLock(narrow && awake);

  // Your turn: the current initiative entry becomes one of your characters.
  const combat = game.combat;
  const cur = combat?.active ? (combat.entries || []).find((e) => e.id === combat.currentId) || null : null;
  const myTurnKey = cur?.actorId && (game.me.characterIds || []).includes(cur.actorId) ? `${cur.id}:${combat?.round ?? ''}:${combat?.pass ?? ''}` : '';
  const lastTurn = useRef(myTurnKey);
  useEffect(() => {
    if (myTurnKey && myTurnKey !== lastTurn.current) buzz(BUZZ_TURN);
    lastTurn.current = myTurnKey;
  }, [myTurnKey]);

  // You must defend / resist: a new attack waiting for one of your characters.
  const player = game.me.role !== 'gm'; // ownsActorId is true for every actor for the GM
  const waiting = (player ? game.attacks?.list || [] : []).filter((a) => PENDING.has(a.status) && ownsActorId(game, a.targetId)).map((a) => a.id + ':' + a.status);
  const seen = useRef(new Set(waiting));
  useEffect(() => {
    if (waiting.some((k) => !seen.current.has(k))) buzz(BUZZ_DEFEND);
    seen.current = new Set(waiting);
  }, [waiting.join(',')]);
  return null;
}
