# 腰の皮膚の格子の点も書き出す（腰スマホの付け方のずれの仮想実験。計画は sim/plan-blender-mount.md の 3.1）。
# 後ろ（腰の後ろ、PSIS の真ん中）と前（お腹、へその下。job の gridSide が front）のどちらか
# sim/blender/body.py をそのまま動かして体と走りを作ってから（書き出しも .blend も body.py と同じ）、
# 腰の後ろ〜横の皮膚に格子の点を置き、1コマずつ、皮膚の点（面の上の点。面の頂点の重みつきの平均）と、骨盤に固く付けた点を書き出す。
# body.py を書き換えないのは、書き換えると body.py の指紋が変わって、②③④ の Blender の書き出しが全部作り直しになるため。
# body.py の中身が変わったときに作り直すよう、呼ぶ側（sim/blender-data.ts の gridOut）が job に body.py の指紋（bodyPy）を入れる。
#
# 動かし方（ふつうは sim/blender-data.ts の gridOut から）：
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python sim/blender/body_grid.py -- <job.json> <出力の名前（拡張子なし）> [<保存する .blend>]
# 出力：body.py の <名前>.json・<名前>.bin に加えて、
#   <名前>.grid.json：格子（左右 dy・上下 dz、cm。腰の後ろの点 psisRest から、体の座標 y 左・z 上）、点ごとの面の頂点の番号と重み、
#                     立った形の点の場所・面の向き・腰の後ろの点より何 mm 後ろか（behindMm。負なら前）、骨盤の骨の立った形の向き
#   <名前>.grid.bin：コマ × 列 の float64（little endian）。列は 骨盤の向き 9・骨盤の位置 3、点ごとに 皮膚 xyz・固い xyz（世界、m）
#
# 格子の点の決め方（立った形）：格子の (dy, dz) ごとに、前後の向きの線（y ＝ 腰の後ろの点の y ＋ dy、z ＝ 同じく z ＋ dz）を体の後ろから前へ飛ばし、
#   最初に当たった目に見える面の点。その面の頂点の重み（面の中の場所）を立った形で決め、1コマずつ同じ重みで頂点を平均する（皮膚といっしょに動く点）。
#   体の頂点は 2〜3cm おきなので、頂点にそろえると格子が 1cm 以上ずれた（初めの作りで線から最大 15mm）。そのため頂点ではなく面の上の点にした。
#   横 8cm では背中の面が前へ回り込むので、線と面は斜めに交わる
# 範囲と点の数（左右 ±8cm・上下 ±6cm を 2cm おき、63点）は仮の値（計画書の【仮】）
import json
import os
import sys

import numpy as np

_argv = sys.argv[sys.argv.index("--") + 1:]
_OUT = _argv[1]
_here = os.path.dirname(os.path.abspath(__file__))
exec(compile(open(os.path.join(_here, "body.py")).read(), os.path.join(_here, "body.py"), "exec"))

GRID_Y = [-8, -6, -4, -2, 0, 2, 4, 6, 8]
GRID_Z = [-6, -4, -2, 0, 2, 4, 6]

from mathutils import Vector as _V
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

for m in mask:
    m.show_viewport = False
bpy.context.view_layer.update()
cr = co_rest
# 目に見える面（頂点が全部目に見えるもの）で、立った形の体の表面の木を作る
polys = [list(pl.vertices) for pl in human.data.polygons if all(visible[v] for v in pl.vertices)]
tree = BVHTree.FromPolygons([_V(v) for v in cr.tolist()], polys)
# 後ろ（既定）：もとの点は腰の後ろの点（直立の左右の PSIS の真ん中）。前（job の gridSide が front）：もとの点は、左右の ASIS の真ん中（job の asisRest）の
# 真上 frontUp（m）の高さ・体の真ん中の、お腹の皮膚の上（へその下のウエストポーチ。2026-12-01 本人「スマホはウエストポーチに入れて、へその下あたり」）
SIDE = job.get("gridSide", "back")
asis_to_skin = None
if SIDE == "front":
    ref = h_r + np.array(job["asisRest"], dtype=float)
    origin = ref + np.array([0.0, 0.0, float(job["frontUp"])])
    # 左右の ASIS の印が、体の皮膚からどれだけ離れているか（mm。正は体の外、負は体の中）。体の前の厚みは人に合わせていないので、その確かめ
    asis_to_skin = {}
    for side_ in ("R", "L"):
        pnt = h_r + np.array(job["asisRestRL"][side_], dtype=float)
        loc, nrm_, _, d_ = tree.find_nearest(_V(pnt.tolist()))
        asis_to_skin[side_] = float(d_ * 1000 * (1 if np.dot(np.array(nrm_), pnt - np.array(loc)) >= 0 else -1))
else:
    ref = psis_rest
    origin = psis_rest
grid = []
for dz in GRID_Z:
    for dy in GRID_Y:
        y0 = origin[1] + dy / 100
        z0 = origin[2] + dz / 100
        if SIDE == "front":
            # 体の前 40cm から後ろへ向けて線を飛ばし、最初に当たった面（お腹の面）の点
            hit, nrm, fi, dist = tree.ray_cast(_V((ref[0] + 0.4, y0, z0)), _V((-1, 0, 0)))
            if hit is None or hit.x < ref[0] - 0.15:
                raise RuntimeError(f"格子の点 dy {dy} dz {dz} の線が、お腹の面に当たりません")
            out_mm = float((hit.x - ref[0]) * 1000)
        else:
            # 体の後ろ 30cm から前へ向けて線を飛ばし、最初に当たった面（背中の面）の点を格子の点にする
            hit, nrm, fi, dist = tree.ray_cast(_V((psis_rest[0] - 0.3, y0, z0)), _V((1, 0, 0)))
            if hit is None or hit.x > psis_rest[0] + 0.10:
                raise RuntimeError(f"格子の点 dy {dy} dz {dz} の線が、腰の後ろの面に当たりません")
            out_mm = float((psis_rest[0] - hit.x) * 1000)
        vs = polys[fi]
        w = poly_3d_calc([_V(cr[v].tolist()) for v in vs], hit)
        g = {"dy": dy, "dz": dz, "verts": [int(v) for v in vs], "weights": [float(x) for x in w], "outMm": out_mm, "normal": list(nrm), "rest": list(hit)}
        if SIDE != "front":
            g["behindMm"] = out_mm
        grid.append(g)
# 骨盤に固く付けた点：立った形の皮膚の面の点を、骨盤の骨の立った形の座標で持ち、1コマずつ骨盤の骨で運ぶ（体の世界は骨の空間と同じ：body.py で確かめている）
pel_rest = rest["pelvis"]
inv_rest = np.linalg.inv(pel_rest)
local = [inv_rest @ np.array(g["rest"] + [1.0]) for g in grid]
gcols = [f"pelvisW.{r}{c}" for r in range(3) for c in range(3)] + [f"pelvisW.t.{a}" for a in "xyz"]
for g in grid:
    for kind in ("skin", "rigid"):
        gcols += [f"g{g['dy']}_{g['dz']}.{kind}.{a}" for a in "xyz"]
gout = np.zeros((N, len(gcols)))
for f in range(N):
    scene.frame_set(f + 1)
    co = mesh_co()
    Mp = np.array(rig.pose.bones["pelvis"].matrix)
    row = list(Mp[:3, :3].reshape(-1)) + list(Mp[:3, 3])
    for g, lo in zip(grid, local):
        row += list(np.array(g["weights"]) @ co[g["verts"]]) + list((Mp @ lo)[:3])
    gout[f] = row
for m in mask:
    m.show_viewport = True
gout.astype("<f8").tofile(_OUT + ".grid.bin")
json.dump({"cols": gcols, "frames": N, "side": SIDE, "gridY": GRID_Y, "gridZ": GRID_Z, "psisRest": psis_rest.tolist(), "origin": origin.tolist(), "ref": ref.tolist(), "asisToSkinMm": asis_to_skin,
           "pelvisRestRot": pel_rest[:3, :3].tolist(), "points": grid}, open(_OUT + ".grid.json", "w"), ensure_ascii=False)
print("GRID_OK", len(grid))
