#!/usr/bin/env pybricks-micropython
"""
VYBER OTOCENYCH DILKU DOMINA  (EV3, Pybricks MicroPython v2.x)
==============================================================

CO TO DELA
  Na displeji kostky nakresli hriste se 16 dilky. Tlacitky oznacis, ktere
  dilky jsou OTOCENE. Po potvrzeni (stred) vrati a vypise JEDEN LIST
  16 cisel:
      1 = dilek je otoceny (flipped)
      0 = dilek je normalni

  Pouziti z main.py:
      from filip import select_bricks
      flipped = select_bricks()        # napr. [0,1,0,0, 0,0,1,0, ...]
      if flipped[4]: ...               # je dilek R1 otoceny?


SCHEMA HRISTE - orientace jako na obrazku zadani
  [n] = index v listu, ktery program vrati
  poradi = po smeru hodinovych rucicek od T1 (zmenis v ORDER nize)

                [0]   [1]   [2]   [3]
                 T1    T2    T3    T4
            +---------------------------+
   [15] L1  |                           |  R1 [4]
   [14] L2  |       +---------+         |  R2 [5]
   [13] L3  |       |  zluta  |         |  R3 [6]
   [12] L4  |       |  start  |         |  R4 [7]
            |       +---------+         |
            +---------------------------+
                 B1    B2    B3    B4
                [11]  [10]   [9]   [8]


SCHEMA NA DISPLEJI - hriste je otocene o 180 stupnu
  (nahore na displeji = dole na obrazku)

                 B4    B3    B2    B1          <- sipka UP vybere tuhle stranu
            +---------------------------+
        R4  |                           |  L4
  LEFT  R3  |                           |  L3  RIGHT
   ->   R2  |                           |  L2   <-
        R1  |                           |  L1
            +---------------------------+
                 T4    T3    T2    T1          <- sipka DOWN


OVLADANI
  Rezim STRANA : sipka       -> vybere stranu, ktera je na tom okraji displeje
                 stred       -> HOTOVO (vypise list)
  Rezim DILEK  : sipka PODEL strany  -> posune kurzor
                 stred               -> prepne dilek (otoceny / normalni)
                 sipka NAPRIC strany -> zpet do rezimu STRANA
  Kdekoliv     : podrz stred > 1 s   -> HOTOVO (pipne, az muzes pustit)

KRESLENI
  prazdny obdelnik  = normalni dilek (0)
  plny obdelnik     = otoceny dilek (1)
  dvojity ramecek   = kurzor
  teckovany ramecek = aktivni strana
"""

from pybricks.hubs import EV3Brick
from pybricks.parameters import Button
from pybricks.tools import wait, StopWatch
from pybricks.media.ev3dev import Font

ev3 = EV3Brick()
FONT = Font(size=10)
ev3.screen.set_font(FONT)


# ================================================================ PORADI V LISTU
# Index v tomhle listu = index ve vystupu select_bricks().
# Chces jine poradi? Prehazej jmena tady, nic jineho menit nemusis.
ORDER = ["T1", "T2", "T3", "T4",        # [0..3]   horni rada, zleva doprava
         "R1", "R2", "R3", "R4",        # [4..7]   pravy sloupec, shora dolu
         "B4", "B3", "B2", "B1",        # [8..11]  spodni rada, zprava doleva
         "L4", "L3", "L2", "L1"]        # [12..15] levy sloupec, zdola nahoru


# ================================================================ ROZMERY
IMG_W, IMG_H = 530, 720     # rozmer obrazku zadani (px)
SCALE = 0.172               # px obrazku -> px displeje (720 vysky -> ~124 px)
OX, OY = 2, 2               # posun hriste na displeji
LONG, SHORT = 16, 7         # velikost nakresleneho dilku (schvalne zvetsena)
LINE = 11                   # vyska radku textu
LONG_PRESS = 1000           # ms, jak dlouho drzet stred pro HOTOVO


def to_screen(ix, iy):
    """Prevede souradnice z obrazku zadani na souradnice displeje, otocene o 180 st."""
    return OX + (IMG_W - ix) * SCALE, OY + (IMG_H - iy) * SCALE


# (jmeno, x na obrazku, y na obrazku, svisly?)
RAW = []
for i, x in enumerate((153, 233, 313, 392)):
    RAW.append(("T%d" % (i + 1), x, 78, True))
    RAW.append(("B%d" % (i + 1), x, 645, True))
for i, y in enumerate((196, 307, 418, 529)):
    RAW.append(("L%d" % (i + 1), 75, y, False))
    RAW.append(("R%d" % (i + 1), 474, y, False))

# strana na obrazku -> na kterem okraji displeje skonci po otoceni o 180 st.
SCREEN_EDGE = {"T": Button.DOWN, "B": Button.UP, "L": Button.RIGHT, "R": Button.LEFT}
EDGE_NAME = {Button.UP: "NAHORE", Button.DOWN: "DOLE",
             Button.LEFT: "VLEVO", Button.RIGHT: "VPRAVO"}

# vsechny dilky s pozici na displeji
BRICKS = []
for name, ix, iy, vertical in RAW:
    cx, cy = to_screen(ix, iy)
    w, h = (SHORT, LONG) if vertical else (LONG, SHORT)
    x1, y1 = int(cx - w / 2), int(cy - h / 2)
    BRICKS.append({"name": name, "cx": cx, "cy": cy,
                   "box": (x1, y1, x1 + w, y1 + h),
                   "edge": SCREEN_EDGE[name[0]]})

# dilky kazdeho okraje displeje, serazene tak, jak jdou na displeji
SIDES = {}
for edge in (Button.UP, Button.DOWN, Button.LEFT, Button.RIGHT):
    members = [b for b in BRICKS if b["edge"] == edge]
    if edge in (Button.UP, Button.DOWN):
        members.sort(key=lambda b: b["cx"])     # zleva doprava na displeji
    else:
        members.sort(key=lambda b: b["cy"])     # shora dolu na displeji
    SIDES[edge] = members

FIELD_BOX = (1, 1, 92, 126)
yx1, yy1 = to_screen(360, 528)                  # zluta startovni zona z obrazku
yx2, yy2 = to_screen(185, 195)
YELLOW_BOX = (int(yx1), int(yy1), int(yx2), int(yy2))


# ================================================================ PREVOD NA LIST
def to_list(selected):
    """Z mnoziny jmen otocenych dilku udela list 16 nul/jednicek v poradi ORDER."""
    return [1 if name in selected else 0 for name in ORDER]


# ================================================================ KRESLENI
def dotted_box(x1, y1, x2, y2, step=3):
    """Nakresli teckovany obdelnik (tecka kazdych `step` px)."""
    for x in range(x1, x2 + 1, step):
        ev3.screen.draw_pixel(x, y1)
        ev3.screen.draw_pixel(x, y2)
    for y in range(y1, y2 + 1, step):
        ev3.screen.draw_pixel(x1, y)
        ev3.screen.draw_pixel(x2, y)


def draw(mode, side, cursor, selected):
    """Prekresli cely displej: hriste, dilky, kurzor a textovy panel vpravo."""
    scr = ev3.screen
    scr.clear()

    # hriste + zluta zona
    scr.draw_box(*FIELD_BOX)
    dotted_box(*YELLOW_BOX, step=4)

    # dilky (plny = otoceny)
    for b in BRICKS:
        scr.draw_box(*b["box"], fill=b["name"] in selected)

    # aktivni strana + kurzor
    if mode == "brick":
        members = SIDES[side]
        xs1 = min(b["box"][0] for b in members) - 3
        ys1 = min(b["box"][1] for b in members) - 3
        xs2 = max(b["box"][2] for b in members) + 3
        ys2 = max(b["box"][3] for b in members) + 3
        dotted_box(max(xs1, 0), max(ys1, 0), min(xs2, 177), min(ys2, 127))

        x1, y1, x2, y2 = members[cursor]["box"]
        scr.draw_box(x1 - 2, y1 - 2, x2 + 2, y2 + 2)
        scr.draw_box(x1 - 3, y1 - 3, x2 + 3, y2 + 3)

    # textovy panel vpravo
    tx, ty = 97, 2
    if mode == "side":
        lines = ["Vyber stranu:",
                 "^ B   v T",
                 "< R   > L",
                 "OK = hotovo"]
    else:
        name = members[cursor]["name"]
        along = "< >" if side in (Button.UP, Button.DOWN) else "^ v"
        lines = ["Strana " + EDGE_NAME[side],
                 "Dilek %s [%d]" % (name, ORDER.index(name)),
                 along + " posun",
                 "OK prepni"]
    lines.append("Otoc.: %d" % len(selected))
    names = sorted(selected)
    for i in range(0, len(names), 4):
        lines.append(" ".join(names[i:i + 4]))
    for line in lines:
        scr.draw_text(tx, ty, line)
        ty += LINE


def show_result(result):
    """Vypise vysledny list na displej (2 radky po 8) i do konzole."""
    scr = ev3.screen
    scr.clear()
    scr.draw_text(2, 2, "HOTOVO - otocenych: %d" % sum(result))
    scr.draw_text(2, 2 + LINE * 2, " 0- 7: " + " ".join(str(v) for v in result[:8]))
    scr.draw_text(2, 2 + LINE * 3, " 8-15: " + " ".join(str(v) for v in result[8:]))
    scr.draw_text(2, 2 + LINE * 5, "poradi: T1-4 R1-4")
    scr.draw_text(2, 2 + LINE * 6, "        B4-1 L4-1")
    print("Flipped:", result)


# ================================================================ VSTUP
def wait_button():
    """Pocka na jeden stisk + pusteni tlacitka a vrati (tlacitko, jak dlouho drzeno v ms)."""
    pressed = []
    while not pressed:                      # vysledek si ulozime -> zadny IndexError,
        pressed = ev3.buttons.pressed()     # kdyz se tlacitko pusti mezi dvema ctenimi
        wait(10)
    button = pressed[0]

    timer = StopWatch()
    beeped = False
    while ev3.buttons.pressed():
        # pipnuti = dlouhy stisk stredu uz plati, muzes pustit
        if button == Button.CENTER and not beeped and timer.time() > LONG_PRESS:
            ev3.speaker.beep(1500, 50)
            beeped = True
        wait(10)
    return button, timer.time()


# ================================================================ HLAVNI VYBER
def select_bricks():
    """Interaktivni vyber na displeji; vrati list 16 nul/jednicek (1 = otoceny) v poradi ORDER."""
    selected = set()                        # jmena otocenych dilku, napr. {"T2", "R4"}
    mode, side, cursor = "side", None, 0    # mode: "side" = vyber strany, "brick" = vyber dilku

    while True:
        draw(mode, side, cursor, selected)
        button, held = wait_button()

        # dlouhy stisk stredu = hotovo odkudkoliv
        if button == Button.CENTER and held > LONG_PRESS:
            break

        # --- rezim STRANA
        if mode == "side":
            if button == Button.CENTER:
                break
            if button in SIDES:
                side, cursor, mode = button, 0, "brick"
            continue

        # --- rezim DILEK
        members = SIDES[side]
        prev_b, next_b = ((Button.LEFT, Button.RIGHT) if side in (Button.UP, Button.DOWN)
                          else (Button.UP, Button.DOWN))
        if button == prev_b:
            cursor = (cursor - 1) % len(members)
        elif button == next_b:
            cursor = (cursor + 1) % len(members)
        elif button == Button.CENTER:
            name = members[cursor]["name"]
            if name in selected:
                selected.remove(name)
                ev3.speaker.beep(500, 60)       # nizky ton = normalni
            else:
                selected.add(name)
                ev3.speaker.beep(1000, 60)      # vysoky ton = otoceny
        else:
            mode = "side"                       # sipka napric strany -> zpet na vyber strany

    ev3.speaker.beep(1500, 150)
    return to_list(selected)


# ================================================================ SAMOSTATNE SPUSTENI
if __name__ == "__main__":
    flipped = select_bricks()
    show_result(flipped)
    wait(5000)
