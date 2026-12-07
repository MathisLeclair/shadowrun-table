# Player invitations: invite links and QR codes

Issue #208. Server: `server/modules/97-invites.ts` (`state.invites`, GM actions, `GET /api/invite-hosts`), the invite
lookup and redeeming in `server/index.ts` (`GET /api/invite`, `POST /api/login`), rules in `shared/invites.ts`. Client:
`client/modules/invites/` (`Invites.tsx`: dialog, QR view, Settings panel; `QrCode.tsx`), the join banner in the login
(`client/app.tsx`). French in `client/i18n/fr/invites.json` (login and checklist text in `core.json`). Test:
`tools/test-invites.ts`.

## What the GM gets

- **« Invite a player »** (Settings → Player invitations, « Invite » on a free runner's card in Characters, « Invite with
  a QR code » in the getting-started list): an optional player name, a character (a free one, or « their choice »),
  how long it works (one day, one week, one month) and how many logins (one player, or up to 6 for the whole group; an
  invite with a character is always one login). Then its **QR code**, large, with « Full screen » for players around
  the table to scan from the GM's screen, and « Copy the link » for remote players.
- **The list** in Settings: player, character, status (active, used, expired), logins used / allowed (hover: who came
  in), expiry, and for active ones « QR code » and « Copy the link »; « Delete » stops a link at once.
- **The address in the links**: `localhost` is useless on a phone. The GM picks among `SR_PUBLIC_URL` (when set), the
  address of the page they are on, and this machine's LAN addresses (`http://<ip>:<port>`); the choice is kept in the
  browser. Default: `SR_PUBLIC_URL`, else the page's address unless it is local, else the first LAN address. A
  warning shows while a local address is picked. In Docker the LAN addresses are the container's: set `SR_PUBLIC_URL`.

## What the player gets

The link `/t/<slug>/?invite=<token>` opens the table's login (even if this browser has another session: the invite
wins) with « You are invited to play Jane » (or « to this table »), the name filled in, the character chosen and
locked (an invite with a character shows only that one). The player checks the name and chooses a PIN, as for any
login. After the login, or when the invite can't be used (unknown, used up, expired: the reason shows), `?invite=` is
removed from the address bar and the normal login stays available.

## Rules

- An invite is **not a session**: it fills in the login and its character is the one claimed. A name that already
  exists still needs its PIN; a refused login doesn't use the invite.
- Its character is checked at login: gone or retired → refused; taken by another player since → « already taken ».
- Uses are counted on each successful login (`used`, `usedBy`); used up or past `expiresAt` → refused.
- Unknown tokens count as failed attempts, throttled like PINs (10 per 10 minutes per IP and table, shared by
  `GET /api/invite` and the login).
- Tokens are secrets: `state.invites` is never in a player's or a display's view (`viewSource` leaves it out), only
  in the GM's (`view.invites`). `GET /api/invite` answers the name, character, campaign and expiry, never the token
  or who used it.
- The QR code is drawn in the browser (`qrcode-generator`, SVG, no network): links never go to an outside service.
- No invites on the demo table (the action, the lookup and the login refuse; the panel and buttons are hidden).
- At most 40 invites per table; invites are dropped 30 days after their expiry date (boot, or next creation). Reset
  and import keep them, like display links.

## State and API

```js
state.invites: { [id]: { id, token, createdAt, expiresAt, name ('' = player types it), characterId|null, uses, used, usedBy: [userId] } }
view.invites                                // GM only
```

| Action / route | Who | Payload / reply |
|---|---|---|
| `invites/create` | GM | `{ name?, characterId?, hours? (1…720, default 168), uses? (1…20, default 1) }` → `{ id, token }` |
| `invites/delete` | GM | `{ inviteId }` |
| `GET /api/invite?table=<slug>&token=` | anyone | `{ name, characterId, characterName, campaignName, expiresAt }`; 404 unknown, 410 used / expired, 403 demo, 429 throttled |
| `POST /api/login` | anyone | player login body + `invite: <token>` |
| `GET /api/invite-hosts` | GM | `{ publicUrl: SR_PUBLIC_URL or null, lan: ['http://<ip>:<port>'] }` |

## Not done yet

Showing an invitation's QR code on a table display (the GM's « Full screen » covers the in-person case for now).
