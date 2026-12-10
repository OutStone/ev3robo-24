#!/usr/bin/env pybricks-micropython
"""
RUN BLOCKS - jizda poskladana z bloku planneru podle otocenych dilku
====================================================================

Nemeni zadny existujici kod. Pouziva:
  graphics.py      vyber otocenych dilku tlacitky (select_bricks)
  MAPA_X_blocks.py BLOCKS z planneru pro mapu X = A/B/C/D (Log -> Uložit -> Bloky pro kostku)
  Blocks_log.py    stary soubor bez mapy, porad jde vybrat
  constants_*.py   porty a rychlosti

Prubeh:
  0. Vyberes mapu (sipky, stred = OK). Nabidnou se jen soubory, ktere na kostce jsou;
     kdyz je jen jeden, vybere se sam.
  1. Na displeji vyberes otocene dilky, stred = hotovo.
  2. Kostka ukaze, ktera varianta pojede v kazdem bloku.
  3. Postav robota do startu (rameno A u zlutomodreho dilku), stred = jed.
     Kdyz je otoceny dilek v prvni dvojici a planner ma pro nej posunuty start,
     kostka napise START POSUNUTY a robot se stavi tam.
  4. Motory se nastavi na hodnoty startu (standard = 0) a jede se blok po bloku.

Varianta bloku podle dvojice [dilek ramene A, dilek ramene D]:
  std = nic neotocene, A = otoceny dilek u ramene A, D = u ramene D, AD = oba.
Kazda varianta konci na stejnem navazovacim bodu, takze se bloky daji skladat.
"""

from pybricks.ev3devices import Motor
from pybricks.parameters import Direction, Button
from pybricks.tools import wait, StopWatch

import constants_robo as RC
import constants_code as CC
from graphics import select_bricks, wait_button, ORDER, ev3, LINE

try:
    import os
except ImportError:
    import uos as os

MAPS = 'ABCD'
OLD_FILE = 'Blocks_log'


def block_files():
    """Soubory s bloky, ktere na kostce jsou: [(popisek, modul)], mapy A-D a pak stary Blocks_log."""
    try:
        here = os.listdir()
    except Exception:
        here = None
    files = [('Mapa ' + m, 'MAPA_%s_blocks' % m) for m in MAPS]
    files.append(('Blocks_log', OLD_FILE))
    if here is None:                    # nejde precist slozku: nabidnout vsechno, import pak rekne
        return files
    return [f for f in files if f[1] + '.py' in here]


def select_map():
    """Vyber souboru s bloky na displeji; vrati jmeno modulu (napr. 'MAPA_C_blocks')."""
    files = block_files()
    if not files:
        screen(['ZADNE BLOKY!', '', 'nahraj z planneru', 'MAPA_X_blocks.py', '(Bloky pro kostku)'])
        wait(5000)
        raise SystemExit
    if len(files) == 1:
        return files[0][1]
    i = 0
    while True:
        lines = ['Vyber mapu:', '']
        for k, f in enumerate(files):
            lines.append(('> ' if k == i else '  ') + f[0])
        lines += ['', '^ v zmena, stred OK']
        screen(lines[:10])
        button, held = wait_button()
        if button == Button.CENTER:
            ev3.speaker.beep(1500, 80)
            return files[i][1]
        if button in (Button.UP, Button.LEFT):
            i = (i - 1) % len(files)
        elif button in (Button.DOWN, Button.RIGHT):
            i = (i + 1) % len(files)


rotor = Motor(RC.Motors['rotor'], positive_direction=Direction.CLOCKWISE)
arm1 = Motor(RC.Motors['1'], positive_direction=Direction.CLOCKWISE)
arm2 = Motor(RC.Motors['2'], positive_direction=Direction.CLOCKWISE)
v = CC.v


def variant_key(block, flipped):
    """Ktera varianta bloku pojede: std / A / D / AD podle otocenych dilku jeho dvojice."""
    if not block['pair']:
        return 'std'
    fa = flipped[ORDER.index(block['pair'][0])]
    fd = flipped[ORDER.index(block['pair'][1])]
    k = 'AD' if fa and fd else 'A' if fa else 'D' if fd else 'std'
    # jednobarevny dilek: planner predpocital, ktera varianta je kratsi ('use')
    return block.get('use', {}).get(k, k)


def build_log(blocks, flipped):
    """Posklada jeden seznam prikazu z variant vsech bloku. Vrati (log, [(nazev, varianta)])."""
    log, chosen = [], []
    for b in blocks:
        k = variant_key(b, flipped)
        log.extend(b[k])
        chosen.append((b['name'], k))
    return log, chosen


def speeds(cmd):
    """Rychlosti [rotor, A, D] v deg/s; 'v' je jmeno rychlosti nebo seznam tri jmen."""
    s = cmd['v'] if isinstance(cmd['v'], list) else [cmd['v']] * 3
    return v[s[0]][0], v[s[1]][1], v[s[2]][1]


def wait_done(*motors):
    """Pocka, az vsechny motory dojedou na cil."""
    while not all(m.control.done() for m in motors):
        wait(CC.arm_delay)


def sync_speeds(targets, vs):
    """Plynuly 2D pohyb (jako _2D v main.py): nejdelsi pohyb jede plnou rychlosti,
    ostatni motory zpomali, aby vsechny dojely najednou. Stojici motor si necha rychlost."""
    motors = (rotor, arm1, arm2)
    d = [abs(targets[i] - motors[i].angle()) for i in range(3)]
    T = max(d[i] / vs[i] for i in range(3) if vs[i] > 0)
    if T <= 0:
        return vs
    # min 5 deg/s: pod ~1 deg/s se rychlost zaokrouhli na 0 a motor da "Invalid argument"
    return [vs[i] if d[i] < 1 else min(vs[i], max(5, d[i] / T)) for i in range(3)]


def run_cmd(cmd):
    """Provede jeden prikaz logu. xy = [rotor, A, D] = cil VSECH motoru;
    R hybe jen rotorem, A jen rameny, D vsim najednou (plynule)."""
    t = cmd['t']
    xy = cmd['xy']
    vr, va1, va2 = speeds(cmd)
    if t == 'R':
        rotor.run_target(vr, xy[0])
    elif t == 'A':
        arm1.run_target(va1, xy[1], wait=False)
        arm2.run_target(va2, xy[2], wait=False)
        wait_done(arm1, arm2)
    elif t == 'D':
        vr, va1, va2 = sync_speeds(xy, [vr, va1, va2])
        rotor.run_target(vr, xy[0], wait=False)
        arm1.run_target(va1, xy[1], wait=False)
        arm2.run_target(va2, xy[2], wait=False)
        wait_done(rotor, arm1, arm2)
    else:
        print('preskakuju neznamy prikaz:', cmd)


def screen(lines):
    """Vypise radky na displej."""
    ev3.screen.clear()
    y = 2
    for line in lines:
        ev3.screen.draw_text(2, y, line)
        y += LINE


def wait_center():
    """Pocka na stisk a pusteni stredoveho tlacitka."""
    while Button.CENTER not in ev3.buttons.pressed():
        wait(10)
    while Button.CENTER in ev3.buttons.pressed():
        wait(10)


# ---------------------------------------------------------------- jizda
blocks_module = select_map()
blocks = __import__(blocks_module).BLOCKS
print('Bloky z:', blocks_module)
flipped = select_bricks()
log, chosen = build_log(blocks, flipped)
print('Otocene:', flipped)
for name, k in chosen:
    print('  %-10s %s' % (name, k))

first = blocks[0] if blocks else {'pair': None}
start = (first.get('start') or {}).get(variant_key(first, flipped), [0, 0, 0])
shifted = start != [0, 0, 0]
print('Start:', 'POSUNUTY' if shifted else 'standard', start)

lines = ['START POSUNUTY!' if shifted else 'start standard', 'Varianty:']
for name, k in chosen:
    if k != 'std':
        lines.append('%s: %s' % (name, k))
if len(lines) == 2:
    lines.append('vse standard')
lines += ['', 'robot do startu', 'stred = JED']
screen(lines[:10])
wait_center()

# stejne souradnice jako standardni start: posunuty start = motory na jeho hodnoty misto 0
rotor.reset_angle(start[0])
arm1.reset_angle(start[1])
arm2.reset_angle(start[2])
clock = StopWatch()
ev3.speaker.beep()

for cmd in log:
    run_cmd(cmd)

t = clock.time()
ev3.speaker.beep(1500, 150)
screen(['HOTOVO', '%.1f s' % (t / 1000), '%d prikazu' % len(log)])
print('Hotovo za %.1f s, %d prikazu' % (t / 1000, len(log)))
wait(3000)
