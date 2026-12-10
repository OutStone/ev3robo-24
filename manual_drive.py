#!/usr/bin/env pybricks-micropython
# pri spusteni:
#   - nastaveni dopredu dozadu na tu klasickou pozici
#   - nastaveni pravolevo
#   - vybrani tech otocenych
#   - otazka zda muze popojet (kdyz treba)
#   - popojeti 


# TODO:
#            - try to give one arm another command while the other still hasn't finished (look one move ahead - if it does not include rotor then it is possible)
#            - understand the concept of the web editor
#            - understand the concept of the graphics brick choosing
from pybricks.hubs import EV3Brick
from pybricks.ev3devices import (Motor, TouchSensor, ColorSensor,
                                 InfraredSensor, UltrasonicSensor, GyroSensor)
from pybricks.parameters import Port, Stop, Direction, Button, Color
from pybricks.tools import wait, StopWatch, DataLog
from pybricks.robotics import DriveBase
from pybricks.media.ev3dev import SoundFile, ImageFile

##--##--##--## ROBO CONSTANTS ##--##--## 
import constants_robo as RC

##--##--##--## CODE CONSTANTS ##--##--##--##
import constants_code as CC

##--##--##--## CODE CONSTANTS ##--##--##--##
import Main_Log as M_L
## robo setup
if True:


    Rotor = Motor( RC.Motors['rotor'],positive_direction = Direction.CLOCKWISE )

    Arm1 = Motor( RC.Motors['1'],positive_direction = Direction.CLOCKWISE )
    Arm2 = Motor( RC.Motors['2'],positive_direction = Direction.CLOCKWISE )


    Motors = [Rotor, Arm1, Arm2]

    Btn_l = 2#TouchSensor(RC.Buttons['l'])
    Btn_r = 1#TouchSensor(RC.Buttons['r'])

    Btns = [ 
        Btn_l,
        Btn_r
    ]

    Ev3 = EV3Brick()

## variables setup
if True:
    hodinky = StopWatch()
    hodinky.reset()

    Time_log = [0,0,0] # rotor, arm, 2d
    t = 0
    time_last = 0

    Move_log = []

    v = CC.v
    
    Record_log = M_L.Move_log
    record_index = 1

# helping funcs
def move_info():
    global t,Move_log
    gap = '           '
    if Move_log[-1]['t'] == 'R':
        print(gap + 'R:',round(Move_log[-1]['xy'][0]*2,-2)/2)
    elif Move_log[-1]['t'] == 'A':
        print(gap + 'A:',round(Move_log[-1]['xy'][1]*2,-2)/2)
        print(gap + 'D:',round(Move_log[-1]['xy'][2]*2,-2)/2)
    elif Move_log[-1]['t'] == 'D':
        print(gap + 'A:',round(Move_log[-1]['xy'][1]*2,-2)/2)
        print(gap + 'D:',round(Move_log[-1]['xy'][2]*2,-2)/2)
        print(gap + 'R:',round(Move_log[-1]['xy'][0]*2,-2)/2)

    print(gap + '   T=  '+ str(round(t,-2)))

def reset():
    global Move_log,Time_log,hodinky,time_last,record_index,Motors
    Move_log = []
    Time_log = [0,0,0]
    hodinky.reset()
    time_last = 0
    record_index = 1

    Motors[0][0].reset_angle(0)
    Motors[1][0].reset_angle(0)
    Motors[1][1].reset_angle(0)

    cls()
    print("     reset completed - list of moves is now empty")

def time_info():
    global Time_log,time_last
    print("         T:",time_last,
        "\n     rotor:",Time_log[0],
        "\n       arm:",Time_log[1],
        "\n        2D:",Time_log[2],
        "\n   remains:", 90*1000 - time_last)
    
def update_Time_log(i):
    global Time_log,t,time_last,hodinky
    t = hodinky.time()
    Time_log[i] += t - time_last
    time_last = t

def pos():
    global Motors
    print('rotor:',Motors[0].angle())
    print('arm A:',Motors[1].angle())
    print('arm D:',Motors[2].angle())

def merge():
    global Record_log,record_index,Move_log

    l = Record_log[record_index:]

    for item in l:
        Move_log.append(item)

    print('merged the this round with rest of the record log')

def log():
    global Move_log,Motors
    time_info()
    print('\nMove_log=',Move_log,
        '\n delta arm (A-D)=', Motors[1].angle() - Motors[2].angle())

def cls():
    print("\x1b[2J\x1b[H", end="")

# movement funcs
def manual(i,speed_type, dir):
    global hodinky, Motors, v, Ev3
    global Time_log, Move_log, time_last, t, stop
    hodinky.resume()

    Motors[i].run(v[speed_type][i] * dir)
    if i == 1:
        Motors[2].run(v[speed_type][2] * dir)

    # waiting for stop signal
    stop = input('brake or new cmd:')

    Motors[i].hold()
    if i == 1:
        Motors[2].hold()
    
    hodinky.pause()
    Ev3.speaker.beep()

    # DATA management
    p = Move_log[-1]['xy']
    t = 'R'
    p[i] = Motors[i].angle()
    if i == 1:
        t = 'A'
        p[2] = Motors[2].angle()

    Move_log.append({
        't' : t,
        'xy': p,
        'v' : speed_type,
        'c' : ''
        })
    update_Time_log(i)
    move_info()

def single(i,alpha):
    hodinky.resume()

    Motors[1+i].run_target(
            v[ 'quick' ][ i+1 ],
            alpha,
    )
    hodinky.pause()


def _2D(coords,speeds = ['fast','fast','fast']):
    if type(speeds) != type([]):
        speeds = [speeds,speeds,speeds]
    global hodinky, Motors, v

    hodinky.resume()

    times = []
    rych = []
    indexes = [0,1,2]
    # originalni trvani pohybu
    for i in indexes:
        rych.append( v[ speeds[i] ][i] )
        times.append( abs(coords[i] - Motors[i].angle())/rych[i])

    m = times.index(max(times))
    # all motors already at their targets -> nothing to do (and avoids dividing by 0)
    if times[m] == 0:
        hodinky.pause()
        return
    # adjusting speeds for all to take the same
    for i in indexes:
        if i == m:
            continue
        rych[i] = abs(coords[i] - Motors[i].angle()) / times[m]

    # getting rid of the zero value of speed
    indexes = [i for i in range(3) if rych[i] != 0]

    # running the motors and creating list of motors which havent yet reached their target
    not_finished = []
    for i in indexes:
        Motors[i].run_target(
                    max(5, rych[i]),    # under ~1 deg/s the speed rounds to 0 -> "Invalid argument"
                    coords[i],
                    wait=False
        )
        not_finished.append(Motors[i])

    # waiting for the motors to stop
    while len(not_finished) != 0:
        for m in not_finished:
            if m.control.done():
                not_finished.remove(m)
        wait(CC._2d_delay)
    hodinky.pause()

# Following STORED COMMANDS
def angle_arm(cmd):
    global hodinky, Motors, v

    hodinky.resume()
    Motors[1].run_target(
                v[ cmd['v'] ][ 1 ],
                cmd['xy'][1],
                wait=False
    )
    Motors[2].run_target(
                v[ cmd['v'] ][ 2 ],
                cmd['xy'][2],
    )
    while not Motors[1].control.done():
        wait(CC.arm_delay)
    hodinky.pause()


def angle_rotor(cmd):
    global hodinky, Motors, v

    hodinky.resume()
    Motors[0].run_target(
                v[ cmd['v'] ][ 0 ],
                cmd['xy'][0],
    )
    hodinky.pause()


def from_record(i):
    global hodinky, Ev3, Motors, Time_log, Move_log, time_last, t

    if i >= len(Record_log):
        print('Whole Record was replayed')
        print(' - no command to do')
        return
    cmd = Record_log[i]

    # the MOVEMENT
    typ = cmd['t'] 
    if typ == 'A':
        angle_arm(cmd)
    if typ == 'R':
        angle_rotor(cmd)
    if typ == 'D':
        _2D(cmd['xy'],cmd['v']) 
    if typ == 'S':
        print('this one needs to be remade - index:',i)

    # DATA management
    if True:
        t = hodinky.time()
        if typ == 'R':
            Time_log[0] += t-time_last
        if typ == 'A':
            Time_log[1] += t-time_last
        if typ == 'D':
            Time_log[2] += t-time_last

        Move_log.append(cmd) 

    move_info()
    time_last = t

# other movement
def home():
    global Motors, v
    # arm half way home
    if True:
        Motors[1][0].run_target(
                    v[ "fast" ][ 1 ],
                    -650,
                    wait = False
        )
        Motors[1][1].run_target(
                        v[ "fast" ][ 1 ],
                        -650
        )

    while not Motors[1][0].control.done():
        wait(10)

    # rotor home
    Motors[0][0].run_target(
                    v[ "fast" ][ 0 ],
                    0
    )

    # arm home
    if True:
        Motors[1][0].run_target(
                        v[ "fast" ][ 0 ],
                        0,
                        wait = False
        )
        Motors[1][1].run_target(
                        v[ "fast" ][ 0 ],
                        0
        )

stop = ''
while True:
    wait(CC.safety_delay)
    Ev3.speaker.beep()
    
    ##--##--##--##--##--##--##--##--##- INPUT
    if True:
        if not len(stop):
                d = input('(ws - ad - x):')
        else:
            d = stop
            stop = ''
            print('going straight to new command')

        # NO INPUT
        if d == '': continue


    ##--##--##--##--##--##--##--##--##- STATIC FUNCTIONS
    if True:
        # END of CYCLE
        if d.lower() == "x":
            break

        # HELP
        if d.lower() == 'h':
            cls()
            print("""list of keys/keywords in use:
    x    ... end run & drive back to start
                    ( X ... omits the drive)
    h    ... print help
    log  ... show the trajectory log
    t    ... show the time management data
    pos  ... show the robots pos in space
    m    ... appends the unused moves of the previosly saved log to current log
    ------------
    reset ... deletes all the saved movement of this run
    e     ... rewrite the robots pos in space
    home  ... drives back to start
    ------------
    l    ... execute previosly saved command
                    (L ... no waiting after each move)
        + n > 0; = -1  ... number of commands to execute (-1 ... all commands)
        + i > 0; =  0  ... index of command where to start
    c    ... combines last two moves into one 2D
    ------------
    w,s  ... move arm
                    (W,S ... slowly)
    a,d  ... rotate arm
                    (A,D ... slowly)
    q    ... moves a single arm to target value
    r    ... moves the rotor to target value
    2    ... makes a move with all motors at once
    ------------
    Driving speeds:""",)
            for k in v.keys():
                print(k,'=',v[k])

            stop = input('press to clear console:')
            cls()
            continue
        
        # RESET of MOVEMENT RECORDING
        if d.lower() == "reset": reset(); continue
            
        # LOG of TIME
        if d.lower() == 't':
            time_info()
            continue
        
        # LOG of movement
        if d.lower() == 'log':
            cls()
            log()
            stop = input('press to clear console:')
            cls()
            continue

        # SHOW current POS
        if d.lower() == 'pos':
            pos()
            continue

        # REWRITE current POS
        if d.lower() == 'e':
            vstupy = []
            texty = ["rotor:","arm A:","arm D:"]
            for i in range(3):
                a = input(texty[i])
                try:
                    vstupy.append(int(a))
                except:
                    print("value is not convertable to integer:",a)
                    continue
            for i in range(3):
                Motors[i].reset_angle(vstupy[i])
            Move_log.append({
                'xy': vstupy,
                't': 'POSITION REWRITING',
                'c': '',
                'v': ''})
            continue

        if d.lower() == "home":
            home()
            continue

        # MERGE last two moves into one 2D
        if d.lower() == 'c':
            if len(Move_log) < 2:
                print('Move_log is too short to collapse two movements')
                continue
            print('collapsing last two moves')
            print('-2:', Move_log[-2])
            print('-1:', Move_log[-1])
            print(' - time logs per type of movement are now irrelevant')

            # its enough to just remove the second from end and change the last one to 2D + add 2D speed to it
            Move_log.pop(-2)

            Move_log[-1]['t'] = 'D'
            Move_log[-1]['v'] = ['fast', 'fast', 'fast']
            print('new command:', Move_log[-1])
            continue

        # MERGE with the rest of record log
        if d.lower() == 'm':
            merge()
            continue

        # add a COMMENT
        if d[0].lower() in ['-','.']:
            if len(Move_log) < 2:
                print('Move_log is too short to add comments')
                continue
            d += ' '
            d = d[1:]
            Move_log[-1]['c'] = d
            continue

    
    ##--##--##--##--##--##--##--##--##- MOVEMENT FUNCTIONS
    if True:
        # sorting MOVEMENT vars
        if True:
                speed_type = 'quick'
                if d.lower() != d:
                    speed_type = 'slow'
                # Reverse
                dir = 1
                if d[0].lower() in ['s','d','e']:
                    dir = -1

                i = 0
                if d.lower() in ['s','w']:
                    i = 1

        # both axis of freedom at once
        if d[0].lower() in ['2','ě']:
            print('-- position:')
            pos()
            print('jednotky:')
            print('360° rotor:',CC.rot_m)
            print('  10 cm arm:',CC.arm_m*10)

            # choose target values
            arms = input('arm coords (A D):').split()
            if len(arms) == 1:
                arms.append(arms[0])
            try:
                for i in range(2):
                    arms[i] = int(arms[i])
            except:
                print("arm target is not convertable to integer:",arms)
                continue

            r = input('rotor coords:')
            try:
                r = int(r)
            except:
                print("rotor target is not convertable to integer:",r)
                continue

            _2D([r]+arms,['fast','fast','fast'])

            update_Time_log(2)
            Move_log.append({
                't' :'D',
                'xy':[r]+arms,
                'v' : ['fast','fast','fast'],
                'c' : ''
            })

            print('-- end position:')
            pos()
            continue
        
        # MOVEMENT - no mechanical stops
        if d.lower() in ['w','s','a','d']:
            manual(i,speed_type,dir)
            continue

        # single arm - target
        if d.lower() == 'q':
            i = input('which arm? (A=0, D=1):')
            try:
                i = int(i)
            except:
                print("invadlid arm value")
                continue

            print(Motors[1+i].angle())
            target = input('target value:')
            try:
                target = int(target)
            except:
                print("invadlid target value")
                continue


            single(i,target)
            p = Move_log[-1]['xy']
            p[1+i] = target
            Move_log.append({
                't' : 'A',
                'xy': p,
                'v' : 'quick',
                'c' : ''
                })
            update_Time_log(1)

        # rotor - target
        if d.lower() == 'r':
            print(Motors[0].angle())
            target = input('target value:')
            try:
                target = int(target)
            except:
                print("invadlid target value")
                continue

            p = Move_log[-1]['xy']
            p[0] = target
            angle_rotor({'v':'fast','xy':p})

            Move_log.append({
                't' : 'R',
                'xy': p,
                'v' : 'quick',
                'c' : ''
                })
            update_Time_log(0)
        
        # MOVEMENT - from memory
        if d[0].lower() == 'l':
            ask_questions = (d[0].lower() == d[0]) # if "l" is lower case, then it asks questions

            vstup = d.split()
            if len(vstup) >= 2:
                n = int(vstup[1])

                if len(vstup) > 2:
                    print("new memory index:",int(vstup[2]), "old memory index:", record_index)
                    record_index = int(vstup[2])
                    
                if n < 0:
                    n = len(Record_log) - record_index
            else:
                n = 1


            counter = 0
            while True:
                print('memory index:',record_index)
                from_record(record_index);   record_index += 1

                counter += 1
                if counter < n:
                    if ask_questions:
                        stop = input('press for next move (key = end):')
                        if stop != '':
                            break
                else:
                    break
            continue


if d.lower() == d:
    home()
cls()
print("End")
a = input('Do you want to merge with the rest of record log?:')
if not a in ['n','0']:
    merge()
log()