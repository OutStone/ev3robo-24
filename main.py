#!/usr/bin/env pybricks-micropython
from pybricks.hubs import EV3Brick
from pybricks.ev3devices import Motor, TouchSensor
from pybricks.parameters import Direction, Button
from pybricks.tools import wait, StopWatch, DataLog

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

    Btn_l = 1#TouchSensor(RC.Buttons['l'])
    Btn_r = 2#TouchSensor(RC.Buttons['r'])

    Btns = [ 
        Btn_l,
        Btn_r
    ]

    Ev3 = EV3Brick()

## variables setup
if True:
    hodinky = StopWatch()
    hodinky.reset()

    v = CC.v
    
    Move_log = M_L.Move_log
    record_index = 0


def reset():
    hodinky.reset()
    Motors[0].reset_angle(0)
    Motors[1].reset_angle(0)
    Motors[2].reset_angle(0)

## movement funcs
def angle_arm(cmd):
    global Motors, v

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


def angle_rotor(cmd):
    global Motors, v

    Motors[0].run_target(
                v[ cmd['v'] ][ 0 ],
                cmd['xy'][0],
    )


def _2D(coords,speeds = ['fast','fast','fast']):
    if type(speeds) != type([]):
        speeds = [speeds,speeds,speeds]
    global Motors, v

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


# STOPPED HERE - TO BE CONTINUED
def manual(i, dir):
    global Motors, v, Ev3

    Motors[i].run(v['slow'][i] * dir)
    if i == 1:
        Motors[2].run(v['slow'][2] * dir)

    # waiting for stop signal
    while not Button.CENTER in Ev3.buttons.pressed():
        wait(10)
    Motors[i].hold()
    if i == 1:
        Motors[2].hold()

    while Button.CENTER in Ev3.buttons.pressed():
        wait(10)

    wait(50)
    return


Ev3.speaker.beep()
while not Button.CENTER in Ev3.buttons.pressed():
    if len(Ev3.buttons.pressed()) > 0:
        b = Ev3.buttons.pressed()[0]

        dir = 1
        if b in [Button.DOWN,Button.RIGHT]:
            dir = -1
        i = 0
        if b in [Button.DOWN,Button.UP]:
            i = 1

        manual(i,dir)

hodinky.resume()
print('out of setup')
reset()

for cmd in Move_log:
    Ev3.speaker.beep()
    print('cycling')
    

    # the MOVEMENT
    typ = cmd['t'] 
    if typ == 'A':
        angle_arm(cmd)
    if typ == 'R':
        angle_rotor(cmd)
    if typ == 'D':
        _2D(cmd['xy'],cmd['v']) 

    wait(CC.safety_delay) #TODO: maybe shorten?

# End data
Ev3.speaker.beep()
hodinky.pause()
t = hodinky.time()

print("End",
      '\n time to spare: '+str(90-t/1000),
      '\n avrg time per piece: '+ str(round(t/(1000*8),2)),
       '\n sum of all waiting: ' + str( len(Move_log) * CC.safety_delay)
)