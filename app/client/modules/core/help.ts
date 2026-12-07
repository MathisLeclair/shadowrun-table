// Per-tab help (#206): what each main and dock tab is for, shown by the « ? » button (Onboarding.tsx). Keys are
// English UI text marked with tk(), rendered with t(); `gm` / `player` replace `all` for that role.
// Docs: docs/modules/onboarding.md.
import { tk } from '../../lib/i18n.ts';

export interface TabHelp {
  all?: string;
  gm?: string;
  player?: string;
}

/** Help text by tab id (registry.ts mainTabs and dockTabs). */
export const TAB_HELP: Record<string, TabHelp> = {
  map: {
    gm: tk('The scene shown to the players. Switch maps, place NPCs from the bestiary drawer, move any token, draw and measure. Players see only the map you show, through their own tokens’ vision.'),
    player: tk('The scene the GM shows. Drag your token to move, click another token to target it, double-click a token for its sheet. Alt+click (long press on a phone) pings a spot for everyone; M opens the ruler.'),
  },
  sheet: {
    player: tk('Your runner. Click a skill or a weapon’s attack to open the roll dialog: wound penalties, modifiers and Edge are counted in, and the result goes to the log. Gear, contacts, condition monitors and notes are in the sheet’s own tabs.'),
  },
  turn: {
    player: tk('A fight on a phone, on one screen: condition monitors, Edge, initiative and the actions left this pass, ready weapons and your pinned rolls (one tap rolls).'),
  },
  characters: {
    gm: tk('Every runner of the table and the NPCs in play: open a sheet, create or import a character (Chummer), hand out end-of-session rewards. Players pick their runner when they join; Settings can assign one too.'),
  },
  bestiary: {
    gm: tk('NPC templates: grunts, named NPCs, spirits, drones. Edit them, generate enemies, and place them on the map from the map’s bestiary drawer.'),
  },
  maps: {
    gm: tk('The table’s maps: create and edit them (tiles, walls, doors, image backgrounds) or take ready-made ones from the server library, then show one to the players.'),
  },
  city: {
    all: tk('Seattle: the districts and the runners’ homes. Zoom into a district, open a home to see its plan, invite other runners over.'),
  },
  matrix: {
    gm: tk('The Matrix: personas, hosts, IC, agents and the devices linked to the map. Run hosts and IC here and follow every decker.'),
    player: tk('The Matrix side of your runner: persona, Matrix actions and the hosts and devices you can reach. Deckers and technomancers work from here.'),
  },
  magic: {
    gm: tk('Every Awakened character at a glance: tradition, drain, spells, spirits and foci.'),
    player: tk('Your magic: tradition and drain, spells, spirits, foci and adept powers.'),
  },
  chargen: {
    gm: tk('Character creation by priorities. Players’ finished drafts wait here for your approval; you can also generate enemies.'),
    player: tk('Build a runner with the priority system. When the draft is done, send it: the GM approves it and it becomes your character.'),
  },
  shop: {
    gm: tk('The catalogue and the players’ orders: approve or refuse them, set the shop’s rules (availability tests, contacts, fencing).'),
    player: tk('Buy gear from the catalogue. Your order goes to the GM; restricted items may need an availability test.'),
  },
  training: {
    gm: tk('Karma spending and downtime: players’ requests wait here for your approval.'),
    player: tk('Spend your karma: attributes, skills, spells, qualities. Each request goes to the GM for approval; training takes downtime.'),
  },
  notes: {
    all: tk('Notes: private ones, party notes everyone can edit, and notes shared with the GM.'),
  },
  books: {
    all: tk('The rulebooks on this server, with search. Book and page references across the table open here.'),
  },
  audio: {
    gm: tk('Ambience and music: pick tracks and scenes; the players hear them in their browser.'),
  },
  campaign: {
    gm: tk('The story: acts, quests, sessions, handouts, news and the connections board. What you share (handouts, news, the story so far) shows up in the players’ Files.'),
  },
  dossiers: {
    player: tk('What the GM gave the party: the team, handouts, in-world news, the story so far and the investigation board.'),
  },
  settings: {
    gm: tk('The table: name, language, GM password, players and their runners, house rules, table displays and backups.'),
  },
  // Dock (right panel on a computer, Dice / Initiative / More on a phone).
  log: {
    all: tk('Chat, whispers and every roll of the table. Type /r 12 to roll 12 dice, /w name message to whisper, /help for the rest; the dice roller rolls any pool.'),
  },
  combat: {
    gm: tk('The initiative order: start a combat, add the tokens, roll initiative and move through the passes.'),
    player: tk('The initiative order during a fight: when your turn comes, act, then end your turn.'),
  },
  sounds: {
    gm: tk('A soundboard for the session: channels, scenes and effect buttons.'),
  },
  assistant: {
    gm: tk('Ask Claude about the rules, the campaign or the game in play; changes it proposes come as cards you apply or not.'),
  },
};

/** The help of a tab for a role, or null. */
export function tabHelp(id: string, role: string): string | null {
  const h = TAB_HELP[id];
  if (!h) return null;
  return (role === 'gm' ? h.gm : h.player) ?? h.all ?? null;
}
