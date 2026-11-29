import constants_code as CC

log = CC.Move_log

new_log = []

mustr = {
    't' : 'A',
    'xy': [],
    'v' : 'fast',
    'c' : '' 
}
arm = [0,0]

for item in log:
    new_log.append({})
    
    new_log[-1]['t'] = item[0]
    
    if item[0] == 'A':    
        new_log[-1]['xy']  = [item[1]]
        if item[2] == 1:
            new_log[-1]['xy'].append(item[1])
        else:
            new_log[-1]['t'] = 'R'

    elif item[0] == 'D':
        new_log[-1]['xy']  = [[item[1]],[item[2],item[2]]]

    elif item[0] == 'S':
        new_log[-1]['xy']  = []

    new_log[-1]['v'] = item[3]


    new_log[-1]['c'] = ''

print(new_log)