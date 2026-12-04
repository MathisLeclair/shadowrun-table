"""Showcase maps for the painted tile sets: street (street + tech folders), corp, lab, apartment, bar and club, with every tile
kind the painted art covers (cover, vehicles, machinery, pillars and lamps, hazards, furniture, counters, carpet,
stairs, elevators, doors and shutters, water). Writes them into a table's state.json (stop the server first), in the
« Painted showcase » folder; running it again replaces them.
Usage: python showcase.py <runtime>/tables/<table>/state.json"""
import json, sys, pathlib


class Grid:
    def __init__(self, w, h, fill=','):
        self.w, self.h = w, h
        self.g = [[fill] * w for _ in range(h)]
        self.doors = []

    def rect(self, x0, y0, x1, y1, ch):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.g[y][x] = ch

    def room(self, x0, y0, x1, y1, floor='.'):
        self.rect(x0, y0, x1, y1, '#')
        self.rect(x0 + 1, y0 + 1, x1 - 1, y1 - 1, floor)

    def door(self, x, y, kind='door', state='closed'):
        self.g[y][x] = 'D'
        self.doors.append({'id': f'sc_d{len(self.doors) + 1:02d}', 'x': x, 'y': y, 'state': state, 'kind': kind, 'name': kind})

    def cells(self, ch, *xy):
        for x, y in xy:
            self.g[y][x] = ch

    def tiles(self):
        return [''.join(r) for r in self.g]


def street():
    m = Grid(48, 34)
    # warehouse: generators and machines, crates, a hazard, pillars
    m.room(1, 1, 16, 10)
    m.rect(2, 2, 5, 2, 'm'); m.rect(2, 4, 2, 6, 'm'); m.cells('m', (7, 2), (9, 2)); m.rect(11, 2, 12, 3, 'm')
    m.cells('c', (14, 2), (15, 2), (14, 3), (15, 5), (15, 6), (4, 9), (5, 9))
    m.rect(6, 6, 8, 8, 'x'); m.cells('o', (11, 6), (11, 8))
    m.door(8, 10); m.door(12, 10, 'shutter'); m.door(13, 10, 'shutter')
    # shop: counter, tables, a sofa, vending machines, windows
    m.room(31, 1, 46, 10)
    m.rect(33, 3, 38, 3, '='); m.cells('T', (41, 4), (43, 4)); m.rect(41, 7, 42, 7, 'T'); m.rect(45, 6, 45, 8, 'b')
    m.cells('m', (32, 9), (33, 9))
    m.cells('W', (34, 10), (35, 10), (42, 10), (43, 10)); m.door(38, 10)
    # plaza: lamps, outdoor machines, dumpster, crates, a hazard
    m.cells('o', (19, 3), (28, 3), (19, 9), (28, 9))
    m.rect(22, 1, 23, 1, 'm'); m.cells('m', (17, 1), (30, 1))
    m.rect(21, 7, 22, 7, 'c'); m.cells('c', (25, 7), (26, 8), (17, 6))
    m.rect(23, 4, 24, 5, 'x')
    # road: cars, vans, bikes
    m.rect(2, 13, 5, 14, 'v'); m.rect(8, 13, 11, 14, 'v'); m.rect(14, 13, 18, 15, 'v')
    m.rect(22, 16, 25, 17, 'v'); m.rect(28, 16, 31, 17, 'v'); m.rect(34, 13, 37, 14, 'v'); m.rect(40, 16, 44, 18, 'v')
    m.rect(20, 13, 21, 13, 'v'); m.rect(46, 13, 46, 14, 'v'); m.rect(26, 13, 27, 13, 'v')
    # stairwell building: stairs, elevator, pillars, crates
    m.room(1, 21, 14, 31)
    m.rect(2, 22, 4, 23, 's'); m.rect(11, 22, 12, 23, 'e'); m.cells('o', (5, 27), (9, 27)); m.cells('c', (2, 30), (3, 30), (13, 30))
    m.door(7, 21); m.door(14, 26, 'shutter'); m.door(14, 27, 'shutter')
    # park, canal with a railing, hazards in the open
    m.rect(17, 21, 29, 26, 'g'); m.cells('t', (18, 22), (21, 24), (25, 22), (28, 25), (23, 26))
    m.rect(16, 28, 47, 28, '='); m.rect(16, 29, 47, 33, '~')
    m.rect(33, 22, 35, 24, 'x'); m.rect(39, 22, 40, 23, 'x'); m.rect(43, 24, 45, 25, 'x')
    m.cells('c', (33, 26), (34, 26), (37, 26), (46, 21))
    return m


def corp():
    m = Grid(44, 30, '.')
    m.room(0, 0, 43, 29)
    m.rect(15, 1, 15, 28, '#'); m.rect(16, 14, 42, 14, '#'); m.rect(29, 15, 29, 28, '#')
    # lobby: reception counter, planters, waiting area on carpet, elevator, stairs
    m.rect(4, 6, 10, 6, '='); m.cells('o', (2, 2), (13, 2), (2, 27), (13, 27))
    m.rect(3, 16, 12, 24, '_'); m.rect(4, 17, 7, 17, 'b'); m.cells('b', (10, 18), (10, 20)); m.rect(5, 19, 6, 20, 'T'); m.cells('T', (11, 23))
    m.rect(1, 10, 2, 11, 'e'); m.rect(12, 10, 13, 12, 's')
    m.door(7, 29); m.door(8, 29)
    # open-plan office: rows of desks, a conference table, planters
    m.door(15, 6)
    m.rect(18, 3, 21, 3, 'T'); m.rect(18, 7, 21, 7, 'T'); m.rect(24, 3, 27, 3, 'T'); m.rect(24, 7, 27, 7, 'T'); m.rect(18, 11, 23, 11, 'T')
    m.rect(32, 3, 37, 4, 'T'); m.cells('o', (41, 2), (41, 12), (30, 9))
    m.cells('W', (19, 0), (20, 0), (25, 0), (26, 0), (34, 0), (35, 0))
    # server room: racks, cabinets, a terminal, live wires
    m.door(22, 14, 'shutter')
    m.rect(17, 16, 22, 16, 'm'); m.rect(17, 19, 22, 19, 'm'); m.rect(17, 22, 22, 22, 'm')
    m.cells('m', (25, 16), (26, 16), (25, 19), (25, 23)); m.rect(24, 26, 26, 27, 'x')
    # suite: bed, kitchen counter, living room on carpet
    m.door(29, 20)
    m.rect(39, 15, 42, 17, 'b'); m.rect(30, 16, 30, 19, '=')
    m.rect(30, 24, 38, 28, '_'); m.rect(31, 28, 34, 28, 'b'); m.cells('b', (36, 26)); m.cells('T', (33, 26)); m.cells('o', (42, 28))
    return m


def lab():
    m = Grid(30, 20, '.')
    m.room(0, 0, 29, 19)
    m.rect(3, 3, 8, 3, 'T'); m.rect(3, 7, 8, 7, 'T'); m.rect(3, 11, 8, 11, 'T')
    m.rect(14, 2, 14, 7, 'm'); m.cells('m', (17, 1), (19, 1), (21, 1))
    m.rect(20, 10, 23, 13, 'x'); m.rect(12, 15, 13, 16, 'x')
    m.cells('o', (11, 9), (26, 8))
    m.rect(25, 2, 27, 3, 's'); m.rect(18, 16, 24, 16, '=')
    m.door(15, 19); m.door(16, 19)
    return m


def residential():
    m = Grid(30, 20, '.')
    m.room(0, 0, 29, 19)
    m.rect(10, 0, 10, 10, '#'); m.rect(0, 10, 29, 10, '#'); m.rect(15, 10, 15, 19, '#')
    m.door(10, 4); m.door(5, 10); m.door(20, 10); m.door(15, 14); m.door(25, 19)
    # bedroom: double and single bed, wardrobe, rug, boxes
    m.rect(4, 5, 8, 8, '_'); m.rect(1, 1, 3, 4, 'b'); m.rect(7, 1, 8, 4, 'b'); m.rect(1, 8, 3, 8, 'm'); m.cells('c', (9, 8), (9, 9))
    # living room: rug, couch, armchair, coffee table, decker desk, bookshelf
    m.rect(12, 5, 19, 9, '_'); m.rect(13, 9, 16, 9, 'b'); m.cells('b', (18, 7)); m.cells('T', (14, 7))
    m.rect(23, 1, 26, 1, 'T'); m.rect(28, 3, 28, 6, 'm')
    # kitchen: counter, fridge, dining table, washing machine
    m.rect(2, 11, 8, 11, '='); m.cells('m', (1, 11), (13, 18)); m.rect(4, 14, 6, 15, 'T')
    # studio: bed, table, armchair, moving boxes
    m.rect(25, 15, 28, 17, 'b'); m.cells('T', (18, 13)); m.cells('b', (17, 17)); m.cells('c', (20, 18), (21, 18), (22, 18), (28, 11))
    return m


def bar():
    m = Grid(32, 20, '.')
    m.room(0, 0, 31, 19)
    # bar: bottle shelves behind the counter, tables, booths, pool tables on the checkered floor, arcade and jukebox
    m.rect(3, 1, 14, 1, 'm'); m.rect(3, 3, 14, 3, '=')
    m.cells('T', (4, 8), (8, 8), (12, 8), (4, 12), (8, 12))
    m.rect(1, 14, 1, 17, 'b'); m.rect(12, 18, 15, 18, 'b')
    m.rect(18, 2, 29, 9, '_'); m.rect(20, 4, 22, 5, 'T'); m.rect(25, 4, 27, 5, 'T')
    m.cells('b', (20, 13), (23, 13)); m.cells('m', (30, 11), (30, 12), (18, 1))
    m.cells('c', (27, 16), (28, 16), (29, 16), (27, 17), (28, 17), (30, 18))
    m.cells('o', (17, 11))
    m.door(16, 19); m.door(17, 19)
    return m


def club():
    m = Grid(36, 24, '.')
    m.room(0, 0, 35, 23)
    # dance floor (carpet) with spotlights and lasers, DJ booth and speakers, bar, lounge, neon columns
    m.rect(10, 6, 25, 17, '_')
    m.rect(15, 3, 20, 3, 'm'); m.rect(12, 2, 13, 3, 'm'); m.rect(22, 2, 23, 3, 'm')
    m.rect(2, 3, 2, 12, '=')
    m.rect(28, 1, 33, 1, 'b'); m.rect(34, 4, 34, 9, 'b'); m.cells('T', (30, 3), (32, 3), (31, 7))
    m.rect(4, 22, 9, 22, 'b'); m.cells('T', (5, 20), (8, 20))
    m.cells('o', (9, 5), (26, 5), (9, 18), (26, 18))
    m.door(17, 23); m.door(18, 23)
    return m


def as_map(mid, name, theme, grid):
    return {
        'id': mid, 'name': name, 'folder': 'Painted showcase', 'width': grid.w, 'height': grid.h, 'metersPerCell': 1,
        'theme': theme, 'lighting': 'bright', 'fog': False, 'sharedVision': True, 'movementLocked': False,
        'tiles': grid.tiles(), 'doors': grid.doors, 'lights': [], 'regions': [], 'notes': [], 'drawings': [],
        'playersDraw': True, 'tokens': [], 'walls': [], 'explored': {},
        'description': 'Every tile kind the painted art covers, to review a new set of images.',
    }


state_path = pathlib.Path(sys.argv[1])
state = json.loads(state_path.read_text(encoding='utf-8'))
for mid, name, theme, build in [('map_showcase_street', 'Showcase: street', 'street', street),
                                ('map_showcase_corp', 'Showcase: corp', 'corp', corp),
                                ('map_showcase_lab', 'Showcase: lab', 'lab', lab),
                                ('map_showcase_residential', 'Showcase: apartment', 'residential', residential),
                                ('map_showcase_bar', 'Showcase: bar', 'bar', bar),
                                ('map_showcase_club', 'Showcase: club', 'club', club)]:
    g = build()
    assert all(len(r) == g.w for r in g.tiles()) and len(g.tiles()) == g.h
    state['maps'][mid] = as_map(mid, name, theme, g)
    print(mid, f'{g.w}x{g.h}')
    print('\n'.join(g.tiles()))
state_path.write_text(json.dumps(state, ensure_ascii=False), encoding='utf-8')
