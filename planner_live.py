#!/usr/bin/env pybricks-micropython
"""
PLANNER LIVE - kousek plannera, ktery bezi NA KOSTCE
=====================================================

Nemeni zadny existujici kod. Pouziva stejne porty a rychlosti jako
manual_drive.py (constants_robo.py, constants_code.py) a jen poslouchá
na siti prikazy z notebooku (planner/server.py).

Spusteni:  nahraj repo na kostku a spust tenhle soubor misto main.py
           (VS Code: pravym na planner_live.py -> Run). Kostka pipne
           a na displeji ukaze "PLANNER LIVE".
Konec:     stredove tlacitko na kostce, nebo "Odpojit" v planneru.

Protokol: TCP port 9999, jeden JSON na radek, kazdy prikaz dostane
jednu odpoved na radek. Uhly jsou motorove stupne, rychlosti deg/s.
  {"op":"hello"}                               -> info o robotovi
  {"op":"state"}                               -> {"r","a1","a2","done"}
  {"op":"move","r":..,"a1":..,"a2":..,"v":[vr,va1,va2]}
                                               -> rozjede motory na cil (nececka)
                                                  vynechany / null cil = motor stoji
  {"op":"jog","m":"r"|"a","speed":deg_s}       -> toci, dokud neprijde stop
  {"op":"stop"}                                -> vsechny motory hold
  {"op":"set_angles","r":..,"a1":..,"a2":..}   -> prepise aktualni uhly (reset_angle)
  {"op":"bye"}                                 -> ukonci spojeni

Bezpecnost: kdyz 1,5 s neprijde zadny prikaz (notebook spadne, kabel
vypadne...), vsechny motory zastavi a drzi.
"""

from pybricks.hubs import EV3Brick
from pybricks.ev3devices import Motor
from pybricks.parameters import Direction, Button
from pybricks.tools import wait, StopWatch

import constants_robo as RC
import constants_code as CC

try:
    import usocket as socket
except ImportError:
    import socket
try:
    import ujson as json
except ImportError:
    import json
try:
    import uselect as select
except ImportError:
    import select

PORT = 9999
WATCHDOG_MS = 1500          # bez prikazu tak dlouho -> stop
POLL_MS = 20                # jak casto kontrolovat sit a tlacitka
MIN_SPEED = 5               # deg/s; pod 1 se rychlost zaokrouhli na 0 a motor da "Invalid argument"

# --------------------------------------------------------------- robot (stejne jako manual_drive.py)
ev3 = EV3Brick()
rotor = Motor(RC.Motors['rotor'], positive_direction=Direction.CLOCKWISE)
arm1 = Motor(RC.Motors['1'], positive_direction=Direction.CLOCKWISE)
arm2 = Motor(RC.Motors['2'], positive_direction=Direction.CLOCKWISE)
MOTORS = {"r": rotor, "a1": arm1, "a2": arm2}

# rychlost, kdyz prikaz zadnou neposle
DEFAULT_V = [CC.v['quick'][0], CC.v['quick'][1], CC.v['quick'][1]]


def screen(lines):
    """Prepise displej kostky par radky textu."""
    ev3.screen.clear()
    y = 2
    for line in lines:
        ev3.screen.draw_text(2, y, line)
        y += 14


def hold_all():
    """Zastavi vsechny motory a drzi pozici."""
    for m in MOTORS.values():
        m.hold()


def is_done():
    """True, kdyz uz zadny motor nedojizdi na cil."""
    for m in MOTORS.values():
        try:
            if not m.control.done():
                return False
        except AttributeError:          # starsi firmware bez control.done()
            if abs(m.speed()) > 10:
                return False
    return True


def state():
    """Aktualni uhly vsech motoru + jestli uz dojely."""
    return {"ok": True, "r": rotor.angle(), "a1": arm1.angle(), "a2": arm2.angle(),
            "done": is_done()}


def num(x):
    """Prevede hodnotu z JSONu na int, None nechá byt."""
    return None if x is None else int(round(x))


def handle(cmd):
    """Provede jeden prikaz z notebooku a vrati odpoved (dict)."""
    op = cmd.get("op")

    if op == "hello":
        return {"ok": True, "robot": "ev3robo-26-spinner", "port": PORT,
                "v": CC.v, "rot_m": CC.rot_m, "arm_m": CC.arm_m}

    if op == "state":
        return state()

    if op == "move":
        v = cmd.get("v") or DEFAULT_V
        targets = [("r", num(cmd.get("r")), v[0]),
                   ("a1", num(cmd.get("a1")), v[1]),
                   ("a2", num(cmd.get("a2")), v[2])]
        for key, target, speed in targets:
            if target is not None:
                MOTORS[key].run_target(max(MIN_SPEED, int(abs(speed))), target, wait=False)
        return state()

    if op == "jog":
        speed = int(cmd.get("speed", 0))
        if cmd.get("m") == "r":
            rotor.run(speed)
        else:
            arm1.run(speed)
            arm2.run(speed)
        return state()

    if op == "stop":
        hold_all()
        return state()

    if op == "set_angles":
        for key in ("r", "a1", "a2"):
            if cmd.get(key) is not None:
                MOTORS[key].reset_angle(num(cmd[key]))
        hold_all()
        return state()

    return {"ok": False, "error": "neznamy prikaz: %s" % op}


def send(conn, obj):
    """Posle jednu odpoved jako JSON radek."""
    data = (json.dumps(obj) + "\n").encode()
    while data:
        n = conn.send(data)
        data = data[n:]


def serve_client(conn):
    """Obsluhuje jednoho pripojeneho klienta, dokud se neodpoji. Vrati False = konec programu."""
    poller = select.poll()
    poller.register(conn, select.POLLIN)
    buf = b""
    last_msg = StopWatch()
    jogging = False                             # jog toci bez cile -> hlida ho watchdog

    while True:
        if Button.CENTER in ev3.buttons.pressed():
            hold_all()
            return False

        events = poller.poll(POLL_MS)
        if events:
            chunk = conn.recv(512)
            if not chunk:                       # klient zavrel spojeni
                hold_all()
                return True
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                line = line.strip()
                if not line:
                    continue
                last_msg.reset()
                try:
                    cmd = json.loads(line)
                    if cmd.get("op") == "bye":
                        hold_all()
                        send(conn, {"ok": True})
                        return True
                    reply = handle(cmd)
                    if cmd.get("op") == "jog":
                        jogging = int(cmd.get("speed", 0)) != 0
                    elif cmd.get("op") in ("stop", "move", "set_angles"):
                        jogging = False
                except Exception as e:          # spatny prikaz nesmi shodit robota
                    reply = {"ok": False, "error": str(e)}
                send(conn, reply)

        # watchdog: notebook ztichl a neco se hybe -> stop
        if last_msg.time() > WATCHDOG_MS and (jogging or not is_done()):
            hold_all()
            jogging = False
            ev3.speaker.beep(300, 200)
            last_msg.reset()


def main():
    """Otevre port a ceka na notebook; po odpojeni ceka na dalsi pripojeni."""
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(socket.getaddrinfo("0.0.0.0", PORT)[0][-1])
    srv.listen(1)

    poller = select.poll()
    poller.register(srv, select.POLLIN)

    ev3.speaker.beep()
    running = True
    while running:
        screen(["PLANNER LIVE", "port %d" % PORT, "cekam na notebook", "", "stred = konec"])
        conn = None
        while conn is None:
            if Button.CENTER in ev3.buttons.pressed():
                running = False
                break
            if poller.poll(100):
                conn, addr = srv.accept()
        if conn is None:
            break

        screen(["PLANNER LIVE", "PRIPOJENO", "", "stred = konec"])
        ev3.speaker.beep(1000, 80)
        try:
            running = serve_client(conn)
        except OSError:
            hold_all()
        conn.close()
        ev3.speaker.beep(400, 80)

    hold_all()
    srv.close()
    screen(["PLANNER LIVE", "konec"])
    wait(300)


main()
