#!/usr/bin/env python3
"""
PLANNER - server na notebooku
=============================

Spusteni (z korene repa):   python planner/server.py
Pak se samo otevre prohlizec na http://localhost:8026

Potrebuje jen Python 3.8+ (zadne knihovny, zadny internet).

Co dela:
  - servíruje webove UI ze slozky planner/static
  - cte rychlosti a prevody z constants_code.py (jen cteni, nic nemeni)
  - importuje logy z Main_Log.py (MAIN_log, Move_log, ...)
  - exportuje log zpet do Main_Log.py (vymeni jen jednu promennou,
    predtim udela zalohu do planner/backups/) nebo do noveho souboru
  - uklada projekty (body, krivky, kalibraci) do planner/projects/*.json
  - kazda mapa A-D ma svuj projekt planner/maps/MAPA_X.json (jde do gitu, uklada se samo),
    zalohy v planner/backups/maps/ (jen u tebe)
  - drzi TCP spojeni s kostkou (planner_live.py) a predava prikazy
"""

import ast
import json
import os
import re
import shutil
import socket
import sys
import threading
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
STATIC = os.path.join(HERE, "static")
PROJECTS = os.path.join(HERE, "projects")
BACKUPS = os.path.join(HERE, "backups")
HTTP_PORT = 8026
EV3_PORT = 9999

MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg",
        ".svg": "image/svg+xml", ".json": "application/json"}


# ================================================================ cteni python souboru bez importu
def read_assignments(path=None, src=None):
    """Vrati {jmeno: hodnota} vsech jednoduchych prirazeni v souboru (literal_eval, nic nespousti)."""
    if src is None:
        with open(path, encoding="utf-8") as f:
            src = f.read()
    tree = ast.parse(src)
    out = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            try:
                out[node.targets[0].id] = ast.literal_eval(node.value)
            except ValueError:
                pass                     # neni literal (napr. odkaz na promennou) -> preskocit
    return out


def read_constants():
    """Rychlosti a prevody z constants_code.py; kdyz neco chybi, pouzije vychozi hodnoty."""
    path = os.path.join(REPO, "constants_code.py")
    with open(path, encoding="utf-8") as f:
        tree = ast.parse(f.read())
    env = {}
    # constants_code pocita v z dictu Fast/Quick... a arm_m = 1002/60 -> vyhodnotime bezpecne
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            try:
                env[node.targets[0].id] = safe_eval(node.value, env)
            except Exception:
                pass
    v = env.get("v") or {"max": [1000, 1000], "ultra": [900, 500], "fast": [700, 300], "quick": [500, 200], "slow": [250, 50]}
    return {"v": v, "rot_m": env.get("rot_m", 10400), "arm_m": env.get("arm_m", 1002 / 60),
            "safety_delay": env.get("safety_delay", 100), "game_ms": env.get("GameLenght", 90000)}


def safe_eval(node, env):
    """Vyhodnoti jen cisla, retezce, seznamy, slovniky, + - * /, jmena a indexovani - nic jineho."""
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.List):
        return [safe_eval(e, env) for e in node.elts]
    if isinstance(node, ast.Tuple):
        return tuple(safe_eval(e, env) for e in node.elts)
    if isinstance(node, ast.Dict):
        return {safe_eval(k, env): safe_eval(v, env) for k, v in zip(node.keys, node.values)}
    if isinstance(node, ast.Name):
        return env[node.id]
    if isinstance(node, ast.Subscript):
        return safe_eval(node.value, env)[safe_eval(node.slice, env)]
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        return -safe_eval(node.operand, env)
    if isinstance(node, ast.BinOp):
        a, b = safe_eval(node.left, env), safe_eval(node.right, env)
        ops = {ast.Add: lambda: a + b, ast.Sub: lambda: a - b, ast.Mult: lambda: a * b, ast.Div: lambda: a / b}
        return ops[type(node.op)]()
    raise ValueError("nepodporovany vyraz")


def list_logs(path=None, src=None):
    """Vsechny promenne v souboru, ktere vypadaji jako log (seznam prikazu)."""
    out = {}
    for name, val in read_assignments(path, src).items():
        if isinstance(val, list) and val and all(isinstance(c, (dict, list)) for c in val):
            out[name] = val
    return out


CALIB_SUFFIX = "_calib"


def list_calibs(path=None, src=None):
    """Kalibrace ulozene vedle logu: {jmeno_logu: {'calib': {...}, 'start': [r, a1, a2]}}."""
    return {name[:-len(CALIB_SUFFIX)]: val for name, val in read_assignments(path, src).items()
            if name.endswith(CALIB_SUFFIX) and isinstance(val, dict)}


def format_calib(name, calib):
    """Kalibrace ramen + start jako python slovnik (promenna <log>_calib)."""
    lines = ["%s%s= {" % (name, CALIB_SUFFIX)]
    for k, v in calib.items():
        lines.append(" %r: %r," % (k, v))
    lines.append("}")
    return "\n".join(lines) + "\n"


def format_log(name, entries):
    """Zformatuje log jako python prirazeni, jeden prikaz na radek (stejny styl jako Main_Log.py)."""
    if not entries:
        return "%s= []\n" % name
    lines = [" " + repr(e) for e in entries]
    return "%s= [\n%s]\n" % (name, ",\n".join(lines))


def format_blocks(name, blocks):
    """Bloky pro run_blocks.py: kazdy blok s variantami std / A / D / AD, jeden prikaz na radek."""
    out = ["%s= [" % name]
    for b in blocks:
        out.append(" {'name': %r, 'pair': %r," % (b.get("name", ""), b.get("pair")))
        if b.get("mono") is not None:
            out.append("  'mono': %r," % (b["mono"],))
        if b.get("use"):
            out.append("  'use': %r," % (b["use"],))
        if b.get("start"):
            out.append("  'start': %r," % (b["start"],))
        for k in ("std", "A", "D", "AD"):
            if k in b:
                out.append("  %r: [" % k)
                out.extend("   %r," % (e,) for e in b[k])
                out.append("  ],")
        out.append(" },")
    out.append("]")
    return "\n".join(out) + "\n"


def write_log_var(path, name, entries=None, text=None):
    """Vymeni (nebo prida) jednu promennou v souboru, zbytek souboru necha byt. Vrati cestu zalohy."""
    text = text if text is not None else format_log(name, entries)
    backup = None
    if os.path.exists(path):
        os.makedirs(BACKUPS, exist_ok=True)
        backup = os.path.join(BACKUPS, "%s.%s.bak" % (os.path.basename(path), time.strftime("%Y%m%d-%H%M%S")))
        shutil.copy2(path, backup)
        with open(path, encoding="utf-8") as f:
            src = f.read()
        tree = ast.parse(src)
        lines = src.splitlines(keepends=True)
        for node in tree.body:
            if (isinstance(node, ast.Assign) and len(node.targets) == 1
                    and isinstance(node.targets[0], ast.Name) and node.targets[0].id == name):
                start, end = node.lineno - 1, node.end_lineno
                # zbytek posledniho radku za prirazenim (treba komentar) zachovat
                tail = lines[end - 1][node.end_col_offset:]
                new = lines[:start] + [text.rstrip("\n") + tail if tail.strip() else text] + lines[end:]
                src = "".join(new)
                break
        else:
            src = src.rstrip("\n") + "\n\n" + text
    else:
        src = text
    with open(path, "w", encoding="utf-8") as f:
        f.write(src)
    return backup


SKIP_DIRS = {".git", "__pycache__", "planner", "download", "node_modules", ".venv", "venv"}


def list_py_files():
    """Vsechny .py soubory v repu (i v podslozkach); soubory s 'log' v nazvu prvni."""
    files = []
    for root, dirs, names in os.walk(REPO):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        for n in names:
            if n.lower().endswith(".py"):
                files.append(os.path.relpath(os.path.join(root, n), REPO).replace("\\", "/"))
    return sorted(files, key=lambda f: ("log" not in os.path.basename(f).lower(), f.lower()))


def safe_repo_path(rel):
    """Cesta k .py souboru uvnitr repa; nic mimo repo."""
    rel = rel.replace("\\", "/").lstrip("/")
    if not re.fullmatch(r"[A-Za-z0-9_\-./]+\.py", rel) or ".." in rel.split("/"):
        raise ValueError("neplatny nazev souboru: %s" % rel)
    return os.path.join(REPO, rel)


MAPS = os.environ.get("PLANNER_MAPS_DIR") or os.path.join(HERE, "maps")      # PLANNER_MAPS_DIR: jen pro testy
MAP_BACKUPS = os.path.join(MAPS, "_zalohy") if os.environ.get("PLANNER_MAPS_DIR") else os.path.join(BACKUPS, "maps")
MAP_BACKUP_EVERY = 300          # s: nejvyse jedna zaloha za 5 minut automatickeho ukladani
MAP_BACKUP_KEEP = 60            # kolik zaloh jedne mapy se necha


def map_path(m):
    """Soubor projektu mapy A-D (planner/maps/MAPA_X.json, jde do gitu)."""
    if not re.fullmatch(r"[A-D]", str(m)):
        raise ValueError("mapa musi byt A az D")
    return os.path.join(MAPS, "MAPA_%s.json" % m)


def file_rev(path):
    """Otisk obsahu souboru (None, kdyz neexistuje): zmena = nekdo ho zmenil (git pull, jiny prohlizec)."""
    import hashlib
    try:
        with open(path, "rb") as f:
            return hashlib.sha1(f.read()).hexdigest()[:12]
    except FileNotFoundError:
        return None


def map_backup(m, data=None, tag="", force=False):
    """Zaloha mapy do planner/backups/maps (v gitu se nenosi, jen se drzi u tebe).
    data = text, co se ma zalohovat (jinak soucasny soubor). Automaticke zalohy max 1 za 5 min."""
    os.makedirs(MAP_BACKUPS, exist_ok=True)
    pref = "MAPA_%s." % m
    olds = sorted(f for f in os.listdir(MAP_BACKUPS) if f.startswith(pref))
    if data is None:
        path = map_path(m)
        if not os.path.exists(path):
            return None
        if not force and olds and time.time() - os.path.getmtime(os.path.join(MAP_BACKUPS, olds[-1])) < MAP_BACKUP_EVERY:
            return None
        with open(path, encoding="utf-8") as f:
            data = f.read()
    name = "%s%s%s.json" % (pref, time.strftime("%Y%m%d-%H%M%S"), tag)
    with open(os.path.join(MAP_BACKUPS, name), "w", encoding="utf-8", newline="\n") as f:
        f.write(data)
    for old in sorted(f for f in os.listdir(MAP_BACKUPS) if f.startswith(pref))[:-MAP_BACKUP_KEEP]:
        os.remove(os.path.join(MAP_BACKUPS, old))
    return name


def map_text(project):
    return json.dumps(project, ensure_ascii=False, indent=1) + "\n"


def save_map(m, project, base, force=False, backup=False):
    """Ulozi projekt mapy. base = otisk souboru, ktery klient naposled videl ("" = nic):
    kdyz se soubor mezitim zmenil jinde, nic se neprepise (conflict), pokud neni force."""
    path = map_path(m)
    cur = file_rev(path)
    if not force and cur != (base or None):
        return {"ok": False, "conflict": True, "rev": cur}
    text = map_text(project)
    if cur is not None:
        with open(path, encoding="utf-8") as f:
            if f.read() == text:
                return {"ok": True, "rev": cur}
        map_backup(m, force=backup or force)
    os.makedirs(MAPS, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, path)
    return {"ok": True, "rev": file_rev(path)}


def safe_project_path(name):
    """Cesta k projektu v planner/projects."""
    if not re.fullmatch(r"[A-Za-z0-9_\- ]{1,60}", name):
        raise ValueError("nazev projektu jen pismena, cisla, mezera, - a _")
    return os.path.join(PROJECTS, name + ".json")


# ================================================================ spojeni s kostkou
class Robot:
    """Jedno TCP spojeni na planner_live.py; kazdy prikaz = jeden radek tam a jeden zpet."""

    def __init__(self):
        self.sock = None
        self.file = None
        self.host = None
        self.lock = threading.Lock()

    def connect(self, host, port=EV3_PORT):
        """Pripoji se ke kostce a vrati odpoved na hello."""
        self.close()
        s = socket.create_connection((host, port), timeout=3)
        s.settimeout(3)
        self.sock, self.file, self.host = s, s.makefile("rb"), host
        return self.cmd({"op": "hello"})

    def cmd(self, obj):
        """Posle prikaz a vrati odpoved; pri chybe spojeni se odpoji."""
        with self.lock:
            if not self.sock:
                return {"ok": False, "error": "robot neni pripojeny"}
            try:
                self.sock.sendall((json.dumps(obj) + "\n").encode())
                line = self.file.readline()
                if not line:
                    raise OSError("kostka zavrela spojeni")
                return json.loads(line)
            except (OSError, ValueError) as e:
                self._drop()
                return {"ok": False, "error": "spojeni spadlo: %s" % e}

    def _drop(self):
        try:
            if self.sock:
                self.sock.close()
        except OSError:
            pass
        self.sock = self.file = self.host = None

    def close(self):
        """Slusne se odpoji (robot zastavi)."""
        if self.sock:
            try:
                with self.lock:
                    self.sock.sendall(b'{"op":"bye"}\n')
                    self.file.readline()
            except OSError:
                pass
        with self.lock:
            self._drop()


ROBOT = Robot()


# ================================================================ hledani kostky (bez psani IP)
def local_ipv4s():
    """IPv4 adresy tohohle pocitace (Bluetooth, USB, Wi-Fi...)."""
    ips = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    for probe in ("10.255.255.255", "192.168.255.255", "172.31.255.255"):
        try:                                      # UDP "connect" nic neposila, jen zjisti vlastni adresu
            u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            u.connect((probe, 1))
            ips.add(u.getsockname()[0])
            u.close()
        except OSError:
            pass
    return sorted(ip for ip in ips if not ip.startswith("127.") and not ip.startswith("169.254."))


def is_brick(host, port, timeout):
    """True, kdyz na adrese bezi planner_live.py."""
    try:
        with socket.create_connection((host, port), timeout=timeout) as s:
            s.settimeout(timeout + 0.5)
            s.sendall(b'{"op":"hello"}\n')
            ok = b"ev3robo" in s.makefile("rb").readline()
            s.sendall(b'{"op":"bye"}\n')
            return ok
    except (OSError, ValueError):
        return False


def find_brick(port=EV3_PORT):
    """Najde kostku: nejdriv podle jmena jako VS Code (ev3dev.local), pak projde site pocitace."""
    for name in ("ev3dev.local", "ev3dev"):
        try:
            ip = socket.gethostbyname(name)
            if is_brick(ip, port, 1.5):
                return ip
        except OSError:
            pass
    cands = []
    for ip in local_ipv4s():
        base = ip.rsplit(".", 1)[0]
        cands += ["%s.%d" % (base, i) for i in range(1, 255) if "%s.%d" % (base, i) != ip]
    with ThreadPoolExecutor(64) as ex:
        futs = {ex.submit(is_brick, h, port, 0.6): h for h in cands}
        for f in as_completed(futs):
            if f.result():
                for g in futs:
                    g.cancel()
                return futs[f]
    return None


# ================================================================ HTTP
class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass                                            # tichy log, at neruší konzoli

    def reply(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def body(self):
        n = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        url = urlparse(self.path)
        q = parse_qs(url.query)
        try:
            if url.path == "/api/config":
                return self.reply({"ok": True, "constants": read_constants(),
                                   "logfiles": list_py_files()})
            if url.path == "/api/logs":
                path = safe_repo_path(q.get("file", ["Main_Log.py"])[0])
                try:
                    logs, calibs = list_logs(path), list_calibs(path)
                except (SyntaxError, ValueError, UnicodeDecodeError):
                    # soubor neni platny python (napr. README ulozene jako .py): nic k nacteni, ne chyba
                    logs, calibs = {}, {}
                return self.reply({"ok": True, "logs": logs, "calibs": calibs})
            if url.path == "/api/projects":
                os.makedirs(PROJECTS, exist_ok=True)
                names = sorted(f[:-5] for f in os.listdir(PROJECTS) if f.endswith(".json"))
                return self.reply({"ok": True, "projects": names})
            if url.path == "/api/map":              # projekt jedne mapy A-D
                path = map_path(q["map"][0])
                rev = file_rev(path)
                if rev is None:
                    return self.reply({"ok": True, "project": None, "rev": ""})
                with open(path, encoding="utf-8") as f:
                    return self.reply({"ok": True, "project": json.load(f), "rev": rev})
            if url.path == "/api/maps":             # otisky souboru vsech map (zmena po git pull)
                return self.reply({"ok": True, "revs": {m: file_rev(map_path(m)) or "" for m in "ABCD"}})
            if url.path == "/api/project":
                with open(safe_project_path(q["name"][0]), encoding="utf-8") as f:
                    return self.reply({"ok": True, "project": json.load(f)})
            if url.path == "/api/robot/state":
                return self.reply(ROBOT.cmd({"op": "state"}))
            return self.static(url.path)
        except Exception as e:
            return self.reply({"ok": False, "error": str(e)}, 400)

    def do_POST(self):
        url = urlparse(self.path)
        try:
            b = self.body()
            if url.path == "/api/export":
                path = safe_repo_path(b.get("file", "Main_Log.py"))
                name = b.get("var", "Move_log")
                if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
                    raise ValueError("neplatne jmeno promenne")
                if "blocks" in b:
                    backup = write_log_var(path, name, text=format_blocks(name, b["blocks"]))
                else:
                    backup = write_log_var(path, name, b["entries"])
                if isinstance(b.get("calib"), dict):
                    # kalibrace a start vedle logu, aby po nacteni sedela poloha robota
                    write_log_var(path, name + CALIB_SUFFIX, text=format_calib(name, b["calib"]))
                return self.reply({"ok": True, "file": os.path.relpath(path, REPO),
                                   "backup": backup and os.path.relpath(backup, REPO)})
            if url.path == "/api/parse":
                # vlozeny text logu: "Move_log= [...]" nebo jen "[...]"
                text = b.get("text", "").strip()
                m = re.match(r"^[A-Za-z_][A-Za-z0-9_]*\s*=\s*", text)
                if m:
                    text = text[m.end():]
                val = ast.literal_eval(text)
                if not isinstance(val, list):
                    raise ValueError("cekam seznam prikazu [...]")
                return self.reply({"ok": True, "entries": val})
            if url.path == "/api/logs_text":
                # obsah souboru vybraneho v prohlizeci (z pocitace, mimo repo)
                text = b.get("text", "")
                return self.reply({"ok": True, "logs": list_logs(src=text), "calibs": list_calibs(src=text)})
            if url.path == "/api/map":
                if b.get("delete"):                 # smazat soubor mapy (po zaloze), napr. pri presunu trasy jinam
                    name = map_backup(b["map"], force=True, tag=".pred-smazanim")
                    if os.path.exists(map_path(b["map"])):
                        os.remove(map_path(b["map"]))
                    return self.reply({"ok": True, "backup": name})
                if b.get("backup_only"):            # jen zalohovat predanou verzi, soubor nemenit
                    name = map_backup(b["map"], data=map_text(b["project"]), tag=b.get("tag", ".local"))
                    return self.reply({"ok": True, "backup": name})
                return self.reply(save_map(b["map"], b["project"], b.get("base"),
                                           force=bool(b.get("force")), backup=bool(b.get("backup"))))
            if url.path == "/api/project":
                os.makedirs(PROJECTS, exist_ok=True)
                with open(safe_project_path(b["name"]), "w", encoding="utf-8") as f:
                    json.dump(b["project"], f, ensure_ascii=False, indent=1)
                return self.reply({"ok": True})
            if url.path == "/api/robot/connect":
                host, port = (b.get("host") or "").strip(), int(b.get("port", EV3_PORT))
                found = False
                if not host or host == "auto":
                    host = find_brick(port)
                    found = True
                    if not host:
                        return self.reply({"ok": False, "error": "kostku jsem nenašel. Běží na ní planner_live.py a je spojená s počítačem (Bluetooth nebo USB jako pro VS Code)?"})
                r = ROBOT.connect(host, port)
                r.update({"host": host, "found": found})
                return self.reply(r)
            if url.path == "/api/robot/disconnect":
                ROBOT.close()
                return self.reply({"ok": True})
            if url.path == "/api/robot/cmd":
                return self.reply(ROBOT.cmd(b))
            return self.reply({"ok": False, "error": "neznama adresa"}, 404)
        except (OSError, socket.timeout) as e:
            return self.reply({"ok": False, "error": "nepovedlo se: %s" % e})
        except Exception as e:
            return self.reply({"ok": False, "error": str(e)}, 400)

    def static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        full = os.path.normpath(os.path.join(STATIC, path.lstrip("/")))
        if not full.startswith(STATIC) or not os.path.isfile(full):
            return self.reply({"ok": False, "error": "nenalezeno"}, 404)
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(os.path.splitext(full)[1], "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


def main():
    nums = [a for a in sys.argv[1:] if a.isdigit()]
    port = int(nums[0]) if nums else HTTP_PORT
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = "http://localhost:%d" % port
    print("Planner bezi na %s   (Ctrl+C = konec)" % url)
    if "--no-browser" not in sys.argv:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        ROBOT.close()


if __name__ == "__main__":
    main()
