// Shared runners: one runner at several tables of this server, each with its own copy, synced on demand through a hub
// (server/lib/runner-hub.ts; the merge: shared/runner-merge.ts). docs/modules/shared-runners.md
// Saves go hub first, then the table at once: a crash in between leaves the two disagreeing, which compare() handles.
// State: `actor.runnerLink` (the hub version this copy last synced with), `state.sharedRequests`.
import { currentTable } from '../store.ts';
import { uid } from '../../shared/util.ts';
import { mergeRunner, portableSheet, raisedTwice, sameValue, type MergeResult, type MergeSide } from '../../shared/runner-merge.ts';
import { runnerSummary, runnerDiff } from '../../shared/runner-sync.ts';
import { normalizeActor } from '../../client/modules/sheet/sheet-data.ts';
import { syncSpiritControl } from '../../shared/magic.ts';
import { clampSticks } from '../../shared/credsticks.ts';
import { MAX_HISTORY } from '../lib/history.ts';
import { RUNNER_FILES_MAX, portableActor } from '../lib/runner-file.ts';
import { getMeta } from '../lib/tables.ts';
import {
  commit, copyOf, dropCopy, findCode, fromHub, hubEntry, isLiveTable, isRunnerId, newCode, notifyOthers, onHubChange, readUndo, readVersion, storeFiles, toHub, writeUndo, writeVersion,
  type HubCopy, type HubEntry, type TableFiles,
} from '../lib/runner-hub.ts';
import { actorFrom, addSpirits, clampCondition, getActor, renameTokens, requireOwn, settleLifestyles, statusOf, syncHealth } from './10-characters.ts';
import type { ActionContext, Actor, ActorId, GameView, ServerModule, SessionUser, SharedRunnerView, SharedSyncPreview, TableState } from '../../shared/types.ts';

/** Marker for the i18n checker: keys stored as data. */
const tk = (s: string): string => s;
/** Requests one player may have waiting. */
const MAX_REQUESTS = 5;

/** These actions write outside the table's state: refused while an action is only tried on a copy of it. */
function live(ctx: ActionContext): TableFiles & { saveNow(): void } {
  if (!isLiveTable(ctx)) return ctx.fail('This cannot be previewed');
  const t = currentTable()!;
  return { uploadDir: t.uploadDir, uploadUrl: t.uploadUrl, saveNow: () => void t.store.saveNow() };
}

const tableName = (id: string): string => getMeta(id)?.name || '';

/** The link of an actor, when the hub knows this copy. */
function linkOf(a: Actor, tableId: string): { runnerId: string; entry: HubEntry; copy: HubCopy } | null {
  if (!a.runnerLink || !a.runnerId) return null;
  const entry = hubEntry(a.runnerId);
  const copy = copyOf(entry, tableId, a.id);
  return entry && copy ? { runnerId: a.runnerId, entry, copy } : null;
}

/** The last sync of this copy can be undone: nothing synced since, and no other table took what it published. */
function canUndo(a: Actor, { entry, copy }: { entry: HubEntry; copy: HubCopy }): boolean {
  const u = copy.undo;
  if (!u || a.runnerLink?.version !== u.to || copy.version !== u.to) return false;
  return !u.pushed || (entry.version === u.to && !entry.copies.some((c) => c !== copy && c.version === u.to));
}

function ownActor(ctx: ActionContext, actorId: unknown): Actor {
  const a = getActor(ctx, actorId);
  requireOwn(ctx, a.id);
  return a;
}
function linkedActor(ctx: ActionContext, actorId: unknown) {
  const a = ownActor(ctx, actorId);
  const link = linkOf(a, ctx.tableId);
  if (!link) return ctx.fail('This runner is not linked to another table');
  return { a, ...link };
}

/** A merged sheet made this table's own again (images, rules, references). Nothing else is touched. */
function settle(a: Actor, primaryId: string | undefined): Actor {
  normalizeActor(a, uid);
  settleLifestyles(a, primaryId);
  clampSticks(a);
  if (a.bankPrimary && a.bankPrimary !== 'cash' && !(a.sins || []).some((s) => s.id === a.bankPrimary)) delete a.bankPrimary;
  if (a.matrix?.gearId && !(a.gear || []).some((g) => g.id === a.matrix!.gearId)) delete a.matrix.gearId;
  a.history = a.history.slice(-MAX_HISTORY);
  clampCondition(a);
  a.edge.current = Math.min(a.edge.current, Number(a.attributes.EDG) || 0);
  return a;
}
const primaryOf = (a: Actor): string | undefined => (a.lifestyles || []).find((l) => l.primary)?.id;

/** Put a changed sheet in place of the actor: tokens, health markers and tracker follow. */
function replaceActor(ctx: ActionContext, was: Actor, a: Actor): void {
  const status = statusOf(was);
  ctx.state.actors[a.id] = a;
  renameTokens(ctx.state, was, a);
  syncHealth(ctx.state, a, status);
}

/** This copy, the hub and their common version, all with hub image links; and their merge. */
function compare(ctx: ActionContext, a: Actor, runnerId: string, entry: HubEntry, copy: HubCopy, files: TableFiles, picks: Record<string, MergeSide>) {
  const hub = readVersion(runnerId, entry.version);
  if (!hub) return ctx.fail('The shared version of this runner cannot be read');
  const { data: local, urls } = toHub(a, files);
  // The sheet and the hub disagree on the last sync (table restored from a backup, crash between the two saves): its
  // gains may already be in the hub, so a base would count them twice or drop them. Every difference is settled by hand.
  const v = a.runnerLink!.version;
  const base = v === copy.version ? readVersion(runnerId, v) : null;
  const r: MergeResult = mergeRunner(base?.sheet || null, local, hub.sheet, picks);
  return { hub, local, urls, base: base?.sheet || null, r };
}

const cleanPicks = (v: unknown): Record<string, MergeSide> => {
  const out = Object.create(null) as Record<string, MergeSide>;
  if (v && typeof v === 'object') for (const [k, s] of Object.entries(v)) if (s === 'local' || s === 'incoming') out[k] = s;
  return out;
};
const newLines = (from: Actor, to: Actor): number => runnerDiff(runnerSummary(from), runnerSummary(to)).history;
const tooBig = (ctx: ActionContext, err: unknown): never => {
  if ((err as { code?: string }).code === 'TOO_BIG') ctx.fail('The runner’s images are too big to share ({n} MB at most)', { n: RUNNER_FILES_MAX / 1024 / 1024 });
  throw err;
};

/** Bound spirits as they travel with a runner brought to a table. */
const spiritsOf = (state: TableState, id: ActorId): Actor[] =>
  Object.values(state.actors).filter((s) => s?.spirit?.summonerId === id && s.spirit.bound).map((s) => portableActor(s, false));

/** Create the runner at this table, or link the one that came earlier as a runner file. Returns its id. */
function bring(ctx: ActionContext, runnerId: string, userId: string | null): ActorId {
  const files = live(ctx);
  const entry = hubEntry(runnerId);
  const hub = entry && readVersion(runnerId, entry.version);
  if (!entry || !hub) return ctx.fail('This runner is no longer shared');
  const owner = userId ? ctx.state.users[userId] : null;
  if (userId && !owner) return ctx.fail('Player not found');
  const here = Object.values(ctx.state.actors).find((x) => x?.runnerId === runnerId && !x.spirit);
  if (here && linkOf(here, ctx.tableId)) return ctx.fail('This runner is already linked at this table');
  let a: Actor;
  let version = entry.version;
  if (here) {
    // A player's code may not hand them somebody else's character.
    if (owner && !(owner.characterIds || []).includes(here.id)) return ctx.fail('This runner is already at this table, played by someone else');
    a = here;
    version = 0; // no common version: the first sync settles every difference
  } else {
    const { name, ...fields } = fromHub(runnerId, hub.sheet, files) as unknown as Record<string, unknown>;
    a = actorFrom(ctx, 'pc', name, fields);
    a.runnerId = runnerId;
    settle(a, primaryOf(a));
    a.edge.current = Number(a.attributes.EDG) || 0;
    ctx.state.actors[a.id] = a;
    addSpirits(ctx, a.id, fromHub(runnerId, hub.spirits || [], files) as unknown as Array<Record<string, unknown>>);
    if (owner) owner.characterIds = [...(owner.characterIds || []), a.id];
    syncSpiritControl(ctx.state);
    a.runnerSync = { at: ctx.now, from: tableName(hub.tableId), summary: runnerSummary(a) };
  }
  a.runnerLink = { version };
  const e = commit(runnerId, (x) => {
    x.copies = [...x.copies.filter((c) => c.tableId !== ctx.tableId), { tableId: ctx.tableId, actorId: a.id, version, at: ctx.now }];
  });
  files.saveNow();
  notifyOthers(e, ctx.tableId);
  return a.id;
}

/** What a view shows of the linked runners among these actors. */
function linkedView(state: TableState, tableId: string, ids: Iterable<ActorId>): Record<ActorId, SharedRunnerView> {
  const out: Record<ActorId, SharedRunnerView> = {};
  for (const id of ids) {
    const a = state.actors[id];
    const link = a && linkOf(a, tableId);
    if (!link) continue;
    const tables = link.entry.copies.filter((c) => c.tableId !== tableId).map((c) => tableName(c.tableId)).filter(Boolean);
    out[id] = { version: a.runnerLink!.version, latest: link.entry.version, tables, canUndo: canUndo(a, link) };
  }
  return out;
}

const mod: ServerModule<unknown, unknown> = {
  name: 'shared-runners',

  actions: {
    // { actorId } → { code, until }: a 24 h code to bring the runner to another table. The first one creates the hub.
    'shared/share': {
      role: 'any',
      handler(ctx, { actorId }) {
        const files = live(ctx);
        const a = ownActor(ctx, actorId);
        if (a.type !== 'pc' || a.spirit) return ctx.fail('Only a player character can be shared');
        const link = linkOf(a, ctx.tableId);
        if (link) return newCode(link.runnerId, ctx.tableId, ctx.now);
        // The id came with a runner file whose runner is shared elsewhere: joining that hub takes a code from there.
        if (a.runnerId && hubEntry(a.runnerId)) return ctx.fail('This runner is already shared from another table: bring it here with a code from that table');
        if (!isRunnerId(a.runnerId)) a.runnerId = uid('rnr');
        const runnerId = a.runnerId!;
        const { data, urls } = toHub({ sheet: portableSheet(a), spirits: spiritsOf(ctx.state, a.id) }, files);
        try {
          storeFiles(runnerId, urls, files);
        } catch (err) {
          return tooBig(ctx, err);
        }
        const version = writeVersion(runnerId, { ...data, at: ctx.now, tableId: ctx.tableId, userName: ctx.user.name });
        a.runnerLink = { version };
        a.runnerSync = { at: ctx.now, from: 'export', summary: runnerSummary(a) };
        commit(runnerId, (e) => {
          e.name = a.name;
          e.version = version;
          e.copies = [{ tableId: ctx.tableId, actorId: a.id, version, at: ctx.now }];
        });
        files.saveNow();
        return newCode(runnerId, ctx.tableId, ctx.now);
      },
    },

    // { code, userId? } → GM: { actorId } at once; player: { requestId }, the GM approves. A code works once.
    'shared/bring': {
      role: 'any',
      handler(ctx, { code, userId }) {
        live(ctx);
        const found = findCode(code, ctx.now);
        if (!found) return ctx.fail('Unknown or expired code');
        const { runnerId, entry, fromTable } = found;
        const mine = copyOf(entry, ctx.tableId);
        if (mine && ctx.state.actors[mine.actorId]?.runnerLink) return ctx.fail('This runner is already linked at this table');
        const used = () => commit(runnerId, (e) => { delete e.code; });
        if (ctx.isGM) {
          const actorId = bring(ctx, runnerId, userId ? String(userId) : null);
          used();
          return { actorId };
        }
        const list = (ctx.state.sharedRequests ||= []);
        if (list.some((r) => r.runnerId === runnerId)) return ctx.fail('This runner is already waiting for the GM');
        if (list.filter((r) => r.userId === ctx.user.id).length >= MAX_REQUESTS) return ctx.fail('Too many runners waiting for the GM');
        const req = { id: ctx.uid('sreq'), runnerId, name: entry.name, from: tableName(fromTable), userId: ctx.user.id, userName: ctx.user.name, ts: ctx.now };
        list.push(req);
        used();
        ctx.log({ kind: 'system', author: ctx.user.name, i18n: { key: tk('{user} wants to bring {name} from {table}: awaiting the GM (Characters page)'), params: { user: ctx.user.name, name: req.name, table: req.from } }, gmOnly: true });
        return { requestId: req.id };
      },
    },

    // GM: { requestId, approve } → the runner's id, or null when denied.
    'shared/bringResolve': {
      role: 'gm',
      handler(ctx, { requestId, approve }) {
        const r = (ctx.state.sharedRequests || []).find((x) => x.id === requestId);
        if (!r) return ctx.fail('Request not found');
        const id = approve ? bring(ctx, r.runnerId, r.userId) : null;
        ctx.state.sharedRequests = ctx.state.sharedRequests!.filter((x) => x !== r);
        return id;
      },
    },

    // Player: { requestId } — withdraw their request.
    'shared/bringCancel': {
      role: 'any',
      handler(ctx, { requestId }) {
        const r = (ctx.state.sharedRequests || []).find((x) => x.id === requestId);
        if (!r || (r.userId !== ctx.user.id && !ctx.isGM)) return ctx.fail('Request not found');
        ctx.state.sharedRequests = ctx.state.sharedRequests!.filter((x) => x !== r);
        return true;
      },
    },

    // { actorId, picks? } → SharedSyncPreview. Changes nothing.
    'shared/preview': {
      role: 'any',
      transient: true,
      handler(ctx, { actorId, picks }): SharedSyncPreview {
        const files = live(ctx);
        const { a, runnerId, entry, copy } = linkedActor(ctx, actorId);
        const { hub, local, base, r } = compare(ctx, a, runnerId, entry, copy, files, cleanPicks(picks));
        return {
          version: entry.version,
          taken: r.taken,
          sent: base ? mergeRunner(base, hub.sheet, portableSheet(local)).taken : [],
          conflicts: r.conflicts,
          history: { taken: newLines(local, hub.sheet), sent: newLines(hub.sheet, local) },
          after: { karma: r.actor.karma, karmaTotal: r.actor.karmaTotal, nuyen: r.actor.nuyen },
          twice: base ? raisedTwice(base, local, hub.sheet) : [],
          noBase: !base,
        };
      },
    },

    // { actorId, version, picks } — version: the previewed one. Merges the hub into this copy, then publishes the result.
    'shared/sync': {
      role: 'any',
      handler(ctx, { actorId, version, picks }) {
        const files = live(ctx);
        const { a, runnerId, entry, copy } = linkedActor(ctx, actorId);
        if (Number(version) !== entry.version) return ctx.fail('Another table synced this runner meanwhile: check the changes again');
        const { hub, local, urls, r } = compare(ctx, a, runnerId, entry, copy, files, cleanPicks(picks));
        if (r.unresolved) return ctx.fail('Settle every conflict first ({n} left)', { n: r.unresolved });
        const from = a.runnerLink!.version;
        const next = settle(fromHub(runnerId, r.actor, files, urls), primaryOf(a));
        const shared = toHub(portableSheet(next), files);
        const pushed = !sameValue(shared.data, hub.sheet);
        let to = entry.version;
        try {
          if (pushed) storeFiles(runnerId, shared.urls, files);
          storeFiles(runnerId, urls, files); // the undo sheet shows them
        } catch (err) {
          return tooBig(ctx, err);
        }
        if (pushed) to = writeVersion(runnerId, { sheet: shared.data, spirits: hub.spirits, at: ctx.now, tableId: ctx.tableId, userName: ctx.user.name });
        writeUndo(runnerId, ctx.tableId, portableSheet(local));
        next.runnerLink = { version: to };
        next.runnerSync = { at: ctx.now, from: tableName(hub.tableId), summary: runnerSummary(next) };
        replaceActor(ctx, a, next);
        const d = runnerDiff(runnerSummary(a), runnerSummary(next));
        ctx.log({
          kind: 'system', author: ctx.user.name, gmOnly: true,
          i18n: { key: tk('{user} syncs {name} with its other tables: karma {karma}, nuyen {nuyen}, {added} item(s) gained, {removed} lost'), params: { user: ctx.user.name, name: next.name, karma: d.karma, nuyen: d.nuyen, added: d.added.length, removed: d.removed.length } },
        });
        const head = entry.version;
        const e = commit(runnerId, (x) => {
          x.name = next.name;
          x.version = to;
          Object.assign(copyOf(x, ctx.tableId)!, { version: to, at: ctx.now, undo: { from, to, head, pushed } });
        });
        files.saveNow();
        notifyOthers(e, ctx.tableId);
        return { version: to, pushed };
      },
    },

    // { actorId } — take back this table's last sync, here and in the hub. What happened here since stays.
    'shared/undo': {
      role: 'any',
      handler(ctx, { actorId }) {
        const files = live(ctx);
        const { a, runnerId, entry, copy } = linkedActor(ctx, actorId);
        const before = canUndo(a, { entry, copy }) ? readUndo(runnerId, ctx.tableId) : null;
        const synced = before && readVersion(runnerId, copy.undo!.to);
        if (!before || !synced) return ctx.fail('This sync can no longer be undone');
        const { from, head, pushed } = copy.undo!;
        const { data: local, urls } = toHub(a, files);
        // « incoming » = the sheet before the sync: reverts what the sync did. Changed again since: that stays.
        const r = mergeRunner(synced.sheet, local, before);
        const keep = <T extends { id?: string }>(now: T[] | undefined, after: T[] | undefined, was: T[] | undefined): T[] => {
          const brought = new Set((after || []).map((x) => x.id));
          for (const x of was || []) brought.delete(x.id);
          return (now || []).filter((x) => !x.id || !brought.has(x.id));
        };
        r.actor.history = keep(r.actor.history, synced.sheet.history, before.history);
        if (r.actor.runs) r.actor.runs = keep(r.actor.runs, synced.sheet.runs, before.runs);
        const next = settle(fromHub(runnerId, r.actor, files, urls), primaryOf(a));
        next.runnerLink = { version: from };
        next.runnerSync = { at: ctx.now, from: 'export', summary: runnerSummary(readVersion(runnerId, from)?.sheet || next) };
        replaceActor(ctx, a, next);
        ctx.log({ kind: 'system', author: ctx.user.name, gmOnly: true, i18n: { key: tk('{user} undoes the last sync of {name}'), params: { user: ctx.user.name, name: next.name } } });
        commit(runnerId, (x) => {
          if (pushed) x.version = head;
          const c = copyOf(x, ctx.tableId)!;
          c.version = from;
          delete c.undo;
        });
        files.saveNow();
        notifyOthers(entry, ctx.tableId);
        return { version: from };
      },
    },

    // { actorId } — back to a plain character. The other copies stay linked to each other.
    'shared/unlink': {
      role: 'any',
      handler(ctx, { actorId }) {
        const files = live(ctx);
        const a = ownActor(ctx, actorId);
        if (!a.runnerLink) return ctx.fail('This runner is not linked to another table');
        delete a.runnerLink;
        files.saveNow();
        if (a.runnerId) dropCopy(a.runnerId, ctx.tableId, a.id);
        return true;
      },
    },
  },

  gmFilter(view: GameView, _user: SessionUser, state: TableState) {
    view.sharedRunners = linkedView(state, view.config.table.id, Object.keys(state.actors));
  },

  filter(view: GameView, user: SessionUser, state: TableState) {
    view.sharedRequests = (view.sharedRequests || []).filter((r) => r.userId === user.id);
    view.sharedRunners = linkedView(state, view.config.table.id, user.characterIds || []);
  },

  routes(_app, helpers) {
    const { tableApi } = helpers;
    onHubChange((id) => tableApi.scheduleTableBroadcast(tableApi.tables.get(id)));
  },
};

export default mod;
