"""Glass stops (ACE-339-4125) in every non-door glazing section.
Position measured from M-F-GlassStop.dxf: the stop's die-x runs inward starting 2.000" in from the outer face of
the frame members; its die-y runs into the opening, starting 0.166" behind the frame body face (the clip).
Horizontal stops run between the vertical body faces (butt cut); vertical stops run between the horizontal stops."""
import json, math, io, contextlib
ns = {}
with contextlib.redirect_stdout(io.StringIO()):
    exec(open('members4.py').read(), ns)
P = ns['P']; at = ns['at']; WALLDEF = ns['WALLDEF']; FIN = ns['FIN']; vcut = ns['vcut']; prism = ns['prism']
FRONT_OPEN, SIDE_OPEN, DOORS = ns['FRONT_OPEN'], ns['SIDE_OPEN'], ns['DOORS']
Z0, Z1_FRONT, SEAT_T, TAN, COS, SIN, H_FRONT = ns['Z0'], ns['Z1_FRONT'], ns['SEAT_T'], ns['TAN'], ns['COS'], ns['SIN'], ns['H_FRONT']
RAIL_TOPS = ns['RAIL_TOPS']
GI = json.load(open('gs/gs_instances.json'))
BODY = 1.04462                                      # T02/T04 body height (face to leg tips / body)
T04_BODY = ns['T04_BODY_TOP'] - ns['T04_BODY_BOT']
# ---- measured offsets from the drawing ----
def inst(p, r, m): return [i for i in GI if i['part'] == p and i['rot'] == r and i['mir'] == m][0]
t02 = inst('T02', 270, False); t03 = inst('T03', 90, True); gm = inst('GS', 270, False); gf = inst('GS', 90, True)
def sz(k, r): s = P[k]['size']; return s if r in (0, 180) else s[::-1]
outer = t02['pos'][1] + sz('T02', 270)[1]                        # frame outer face (y max)
face_m = t02['pos'][0] + sz('T02', 270)[0] - FIN                  # male body face, opening +x
face_f = t03['pos'][0] + FIN                                      # female body face, opening -x
DEPTH_GS = outer - (gm['pos'][1] + sz('GS', 270)[1])              # inward start of die x=0
CLIP_M = face_m - gm['pos'][0]
CLIP_F = (gf['pos'][0] + sz('GS', 90)[0]) - face_f
CLIP = (CLIP_M + CLIP_F) / 2
GW = P['GS']['size'][1]                                           # 0.8049 extent across the face direction
REACH = GW - CLIP                                                 # how far the stop stands out from the face
print(f"glass stop: depth start {DEPTH_GS:.4f} (female {outer-(gf['pos'][1]+sz('GS',90)[1]):.4f})  clip male {CLIP_M:.4f} female {CLIP_F:.4f} -> {CLIP:.4f}  reach {REACH:.4f}")

MEM = []
def add(name, loops, extrude, cuts=None):
    MEM.append({'name': name, 'part': 'ACE-339', 'group': 'glassstop', 'loops': loops, 'extrude': list(extrude), 'cuts': cuts or [], 'meta': {}})
def gs_loops(f):                                                  # f(gx, gy) -> world xyz
    return [{'segs': [[s[0]] + [list(f(p[0], p[1])) for p in s[1:]] for s in L['segs']], 'depth': L['depth']} for L in P['GS']['loops']]
def unit(wall): return WALLDEF[wall]['run']

def horiz(name, wall, s0, s1, zface, up):
    o = 1 if up else -1
    f = lambda gx, gy: at(wall, s0, DEPTH_GS + gx, zface + o*(gy - CLIP))
    add(name, gs_loops(f), [c*(s1 - s0) for c in unit(wall)])
def vert(name, wall, sface, o, z0, z1, cuts=None):
    f = lambda gx, gy: at(wall, sface + o*(gy - CLIP), DEPTH_GS + gx, z0)
    add(name, gs_loops(f), [0, 0, z1 - z0], cuts)
def side_seat(y): return H_FRONT + TAN*y - SEAT_T/COS             # receptor leg-tip line (vertical Z) on side walls
def raked_top(name, wall, s0, s1):
    t = [0, COS, SIN]; vd = [0, SIN, -COS]
    ya = s0 - 1.0
    def f(gx, gy):
        p = at(wall, ya, DEPTH_GS + gx, side_seat(ya)); k = BODY + (gy - CLIP)
        return [p[i] + k*vd[i] for i in range(3)]
    L = (s1 - s0 + 2.0)/COS
    add(name, gs_loops(f), [c*L for c in t], [vcut(wall, s0, True), vcut(wall, s1, False)])
def raked_cut(wall, s0, s1):
    """remove vertical-stop material above the underside of the raked top stop"""
    dz = (BODY + REACH)/COS
    x0, x1 = (-30, 40) if wall == 'LEFT' else (190, 250)
    z = lambda y: side_seat(y) - dz
    return prism([[-20, z(-20)], [170, z(170)], [170, 200], [-20, 200]], 'YZ', x0, x1)

n_sec = 0; tiny = []
for wall, opens in (('FRONT', FRONT_OPEN), ('LEFT', SIDE_OPEN), ('RIGHT', SIDE_OPEN)):
    for j, (a, b) in enumerate(opens):
        s0, s1 = a - FIN, b + FIN
        door = j in DOORS.get(wall, [])
        lo_bot, lo_top = RAIL_TOPS[0] - T04_BODY, RAIL_TOPS[0]
        hi_bot, hi_top = RAIL_TOPS[1] - T04_BODY, RAIL_TOPS[1]
        secs = []
        if not door:
            secs.append(('S1', Z0 + BODY, lo_bot, False))
            secs.append(('S2', lo_top, hi_bot, False))
        secs.append(('S3', hi_top, None if wall != 'FRONT' else Z1_FRONT - BODY, wall != 'FRONT'))
        for tag, zb, zt, raked in secs:
            nm = f"{wall} P{j+1}_{tag}"
            n_sec += 1
            horiz(nm + "_GS_B", wall, s0, s1, zb, True)
            v0 = zb + REACH
            if not raked:
                horiz(nm + "_GS_T", wall, s0, s1, zt, False)
                v1 = zt - REACH
                if zt - zb < 6: tiny.append((nm, round(zt - zb, 3)))
                vert(nm + "_GS_L", wall, s0, +1, v0, v1)
                vert(nm + "_GS_R", wall, s1, -1, v0, v1)
            else:
                raked_top(nm + "_GS_T", wall, s0, s1)
                cut = raked_cut(wall, s0, s1)
                vert(nm + "_GS_L", wall, s0, +1, v0, 110, [cut])
                vert(nm + "_GS_R", wall, s1, -1, v0, 110, [cut])
json.dump({'members': MEM}, open('gs4.json', 'w'))
print(f"{n_sec} glazing sections, {len(MEM)} glass stops")
print("sections under 6\" tall:", tiny)
