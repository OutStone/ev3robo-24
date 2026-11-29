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
import Move_log as M_l


## robo setup
if True:
    Rotor = Motor( RC.Motors['rotor'],positive_direction = Direction.COUNTERCLOCKWISE )

    Ev3 = EV3Brick()
    Ev3.speaker.beep()
    Rotor.run(CC.v['fast'][0])
    
    while not Button.CENTER in Ev3.buttons.pressed():
            wait(10)
    
    
    Rotor.hold()
    Ev3.speaker.beep()