# Your quest packs

Every `*.quest.json` file in this folder shows up in **Campaign → Quest packs → Your packs**, ready to import into a
table. You don't need to restart anything: the list is read again each time the tab opens.

- Files can sit here or one subfolder down (`quests/sprawl-wilds/01-manhunt.quest.json`). Each subfolder is a group
  in the list.
- Anything whose name starts with `_` or `.` is ignored (`_sources/`, `_old.quest.json`…).
- Nothing in this folder goes to git, apart from this README and `.gitignore`.
- `SR_QUEST_DIR` sets another folder.

A pack comes from **Export** on a table, from a friend, or from the converter below. The format is in
[docs/modules/quest-packs.md](../../docs/modules/quest-packs.md).

> **Packs made from a book you own are for your table only.** They hold the book's text (scenes, read-aloud boxes,
> NPC stat blocks). Never share them, never commit them, never put them in `data/quests/`.

## Packs from the adventures in your rulebooks

`tools/adventure-packs.ts` turns the adventures in the rulebooks of your table's library into packs, here, on your
PC. Nothing goes to an AI or an API.

For each adventure you get:
- a quest with one phase per scene, or per section (Event 1, Behind the scenes — Boston Madhouse…);
- the « Tell it to them straight » boxes as hidden handouts;
- « Picking up the pieces » as the rewards; Legwork, Characters, Locations and Sequels in the GM notes;
- one bestiary template per SR5 stat block: attributes, initiative, monitor, skills, weapons (with their stats),
  armor, gear, cyberware, spells, powers and qualities, linked to the gear catalogue when the name matches. The whole
  block stays in the description.

Every text ends with its book and page (📖 SW p. 12).

Books with adventures in this layout:
- **Sprawl Wilds** (SW): 4 Shadowrun Missions adventures, one pack each. They stand alone (convention scenarios linked
  by their theme). « Arrival », the short intro for runners new to Seattle, opens each of them as an optional first
  phase.
- **Splintered State** (SPS): one adventure in 8 scenes.
- **Lockdown** (LCD): 4 adventures that follow each other, so **one campaign pack**: an act per adventure, and the
  book's whole Character Trove in the bestiary.

Others have only adventure hooks, not adventures. Maps are images in the PDFs, so the text gives none: add them with an
extras file (below).

### 1. Get the book text

The converter reads the text the server has already indexed for its rulebook search. Copy those files into
`quests/_sources/` (run in PowerShell, from `app/`):

```powershell
scp -i $HOME\.ssh\<your key> "ubuntu@<vps>:shadowrun/app/runtime/books/library.json" "ubuntu@<vps>:shadowrun/app/runtime/books/index/SW.json" "ubuntu@<vps>:shadowrun/app/runtime/books/index/SPS.json" "ubuntu@<vps>:shadowrun/app/runtime/books/index/LCD.json" quests\_sources\
```

For a local server, the same files are in `runtime/books/`. `library.json` gives the printed page numbers. Without it,
page references use PDF pages.

Without SSH, the table page can send the text itself. The GM must be logged in, and only the GM's own browser can do
it:
1. Run `node tools/adventure-packs.ts receive --origin http://<your table's host:port>`.
2. Run `node tools/adventure-packs.ts snippet SW SPS LCD`.
3. Paste the code it prints into the table page's console (F12).

### 2. Build the packs

```powershell
node tools/adventure-packs.ts build
```

- With no codes, it builds every book in `_sources`. `build SW` builds one book.
- `--from 150 --to 171` limits it to printed pages, which helps for an adventure inside a sourcebook.

Each book gets its own folder (`quests/sprawl-wilds/`), rewritten on each build. The report lists every adventure:
phases, read-aloud boxes and NPCs. Check the NPC names: a few blocks have no name in the text and show as `NPC 3`
(rename them in the bestiary after the import).

**Extras: maps and handout pictures.** `_sources/<CODE>.extras.json` adds what the text can't give to one pack, on
every build:

```json
{
  "pack": "splintered-state",
  "handouts": [{ "title": "Fort Lewis Zoo — map", "body": "📖 SPS p. 68", "image": "assets/sps-fort-lewis-zoo.png" }],
  "maps": [{ "name": "Brackhaven — 10th floor", "quest": "q1", "theme": "corp", "tiles": ["#####", "#..D#", "#####"], "doors": [] }]
}
```

- `pack`: the pack's file name without its number (leave it out for every pack of the book).
- `handouts`: hidden until you reveal them. `image` is a picture in `_sources` (e.g. a PDF page saved as PNG); it is
  embedded in the pack and copied to the table's uploads on import.
- `maps`: tile maps (the map editor's format: `tiles`, `doors`, `regions`, `lights`…), linked to quest `quest`.

### 3. Use them

- **Local server:** open Campaign → Quest packs; the packs are listed under « Your packs ».
- **VPS:** `.\deploy\deploy.ps1 -Action quests` copies this folder there. It adds or replaces packs, never deletes
  any, and needs no restart.

On import, each adventure becomes a new act, the NPC templates go to a bestiary folder named after the pack, and the handouts
stay hidden until you reveal them.
