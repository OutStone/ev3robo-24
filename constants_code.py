Rotor_times= [[1471, 5], [2320, 9]] 
Arm_times= [[2486, 6], [855, 7], [1399, 8]] 

EndRun_at = -1 # TESTING ONLY

##--##--## Time Constants (in ms) ##--##--##
GameLenght = 90 * 1000
safety_delay = 100 #in ms
_2d_delay = 10 #in ms
arm_delay = 10 #in ms
button_delay = 15 #in ms



Ultra = {
    'rotor': 900,
    'arm' : 500
}
Fast = {
    'rotor': 700,
    'arm' : 300
}
Quick = {
    'rotor': 500,
    'arm' : 200
}
Max = {
    'rotor': 1000,
    'arm' : 1000
}
Slow = {
    'rotor': 250,
    'arm' : 50
}

##--##--## Motors ratio convertion ##--##--##
rot_m = 10400 # degrees of motor coresponding to 360 degs of arm rotation 
arm_m = 1002/60  # degrees of motor coresponding to 60cm TODO:(check) of arm movement / 60 cm of movement

v = {
        "max" :   [ Max['rotor'], Max['arm'], Max['arm']],
        "ultra" : [ Ultra['rotor'], Ultra['arm'], Ultra['arm']],
        "fast" :  [ Fast[ 'rotor'], Fast[ 'arm'],  Fast['arm']],
        "quick" : [ Quick['rotor'], Quick['arm'], Quick['arm']],
        "slow" :  [ Slow[ 'rotor'], Slow[ 'arm'],  Slow['arm']]
    }