# 3Dの人の体（MakeHuman の体を MPFB で作る、素材は CC0）を、研究データの走り（sim/blender-data.ts の bodyJob）で動かし、
# 腰のスマホの点・皮膚の点・関節の動きを1コマずつ書き出す。sim/blender.sim.ts が呼ぶ
#
# 動かし方（ふつうは sim/blender.sim.ts から）：
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python sim/blender/body.py -- <job.json> <出力の名前（拡張子なし）> [<保存する .blend>]
#   MPFB（Blender の拡張、2.0.18）を入れておく。--factory-startup を付けると拡張が読まれないので付けない
# 出力：<名前>.json（決めた値と確かめの数、列の名前 cols）と <名前>.bin（コマ × 列 の float64、little endian）
#
# 体の作り方：
#   1. MPFB で体を作る（男女は研究データの名簿の Gender。ほかの形はふつうのまま）。骨は MPFB の "game_engine"（53本。脚は thigh・calf・foot・ball）
#   2. 体を +x に向け（MakeHuman の体は −y を向いている）、脚の長さ（股関節〜膝〜足首）が研究データの人と同じになるよう全体を同じ割合で大きくする
#   3. 骨の置き方（1コマずつ、骨のつながりの上から順に。どの骨も親とはつながっていない〔use_connect が False〕ので、根元を好きな場所に置ける）：
#        骨盤：データの骨盤の回転、体の股関節の真ん中をデータの股関節の中心の真ん中に
#        太もも・すね・足：根元を関節（太ももは体の股関節、すね・足はデータの膝・足首）に、先をデータの次の関節（膝・足首・つま先の付け根の下）に向け、
#                         ねじれはデータのその部分の「左」に合わせる。太もも・すねは、長さのちがいを骨の長さの向きに一定の割合で伸ばして合わせる
#                         （子の骨が親の伸びを受け継ぐとゆがむので、すね・足は親の大きさを受け継がない〔inherit_scale を NONE〕）
#        股関節の幅：MakeHuman の体の股関節（太ももの骨の根元）は、研究データの股関節の中心（Harrington 2007 の式）より片側 3cm 前後 外にある
#                   （RBDS002 で 11.3cm と 7.9cm）。根元をデータの股関節に寄せると腰まわりの形がつぶれるので、体の股関節のまま膝へ向ける。
#                   そのぶん、正面から見た太ももの向きはデータと数度ちがう（横から見た角度はほとんど変わらない）
#        上体：腰（spine_01）は骨盤といっしょに、胸から上（spine_02 より上）は骨盤の平均の向きのまま（研究データに上体の印がないため）
#        腕：研究データに腕の印がないので、下ろして肘を 80° 曲げ、同じ側の太ももと逆に振る形を作る（見た目のためだけ。腰の点には関係しない）
#   ik のかたち（job に "ik": true。崩れた走り。sim/blender-form.ts が作る）：上の太もも・すねの置き方の代わりに、
#        骨を伸ばさず、膝を体の股関節とデータの足首から2本の骨の IK で決める（膝の曲がる向きは job の bend）。
#        体の大きさは、脚（太もも＋すね）が job の legRef（元の走りの 股関節〜足首 の 99.5% の 1.01 倍）になるようにする（どの走り方でも同じ体）。
#        足首が太もも＋すねより遠いコマは、脚を伸ばしきった形で止め、届かなかったずれを書き出し（ikInfo）に残す
#   4. 腰のスマホの点：骨盤の骨にくっつけた点（腰の後ろ＝直立の左右の PSIS の真ん中。phone-data.ts の BACK と同じ場所）と、
#      その近くの皮膚の点（体の表面の、いちばん近い頂点と、半径 3cm の頂点の平均。皮膚は脚の骨にも引っぱられて動く）
import json
import math
import os
import sys
import time

import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
JOB, OUT = argv[0], argv[1]
BLEND = argv[2] if len(argv) > 2 else None
job = json.load(open(JOB))
N = job["frames"]
t_start = time.time()


def imp(path, key):
    # MPFB は拡張として読まれるので、名前の終わりで探す（MPFB の script_samples と同じやり方）
    import importlib
    for m in list(sys.modules):
        if m.endswith(path):
            return getattr(importlib.import_module(m), key)
    raise RuntimeError(f"MPFB が読まれていません（{path}）。Blender に MPFB を入れ、--factory-startup を付けずに動かす")


HumanService = imp("mpfb.services.humanservice", "HumanService")
HumanObjectProperties = imp("mpfb.entities.objectproperties", "HumanObjectProperties")
TargetService = imp("mpfb.services.targetservice", "TargetService")

A3 = lambda key: np.array(job[key], dtype=float).reshape(N, 3)
pelvis_rot = np.array(job["pelvisRot"], dtype=float).reshape(N, 3, 3)
hjc_mid = A3("hjcMid")
J = {k: np.array(v, dtype=float).reshape(N, 3) for k, v in job["joints"].items()}
L = {k: np.array(v, dtype=float).reshape(N, 3) for k, v in job["left"].items()}

# ---- 1. 体と骨 ----
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
human = HumanService.create_human()
HumanObjectProperties.set_value("gender", 1.0 if job["gender"] == "M" else 0.0, entity_reference=human)
TargetService.reapply_macro_details(human)
rig = HumanService.add_builtin_rig(human, "game_engine")

# ---- 2. 向きと大きさ ----
bones0 = rig.data.bones
rest_leg = np.mean([
    (bones0[f"thigh_{s}"].tail_local - bones0[f"thigh_{s}"].head_local).length + (bones0[f"calf_{s}"].tail_local - bones0[f"calf_{s}"].head_local).length
    for s in "lr"])
data_leg = np.mean([np.linalg.norm(J[f"knee{s}"] - J[f"hip{s}"], axis=1).mean() + np.linalg.norm(J[f"ankle{s}"] - J[f"knee{s}"], axis=1).mean() for s in "RL"])
S = float(data_leg / rest_leg)
S_mean = S
if job.get("ik") and job.get("legRef"):
    # ik のかたち：脚の長さを、元の走りの 股関節〜足首 の 99.5% の 1.01 倍にする（sim/blender-form.ts。どの走り方でも同じ体になる）
    S = float(job["legRef"] / rest_leg)
# 回すのと大きくするのは骨（親）だけにする。体は骨の子なので、いっしょに回る（体にも同じ回転を入れると二重に回り、骨と体がずれて脚がねじれた）
rig.rotation_euler = (0, 0, math.pi / 2)  # −y 向き → +x 向き
rig.scale = (S, S, S)
bpy.context.view_layer.update()
for o in (rig, human):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
bpy.context.view_layer.update()
for o in (rig, human):
    if not np.allclose(np.array(o.matrix_world), np.eye(4), atol=1e-6):
        raise RuntimeError(f"{o.name} の向き・大きさが残っています")

bones = rig.data.bones
for name in ("calf_l", "calf_r", "foot_l", "foot_r"):
    bones[name].inherit_scale = "NONE"
rest = {b.name: np.array(b.matrix_local) for b in bones}
SIDE = {"R": "r", "L": "l"}
h_r = (rest["thigh_l"][:3, 3] + rest["thigh_r"][:3, 3]) / 2  # 体の股関節の真ん中（立った形）


def frame3(u, l):
    # 長い軸 u と左 l から、正規直交の3つの軸（列：u・左・u×左）
    u = u / np.linalg.norm(u, axis=-1, keepdims=True)
    l = l - u * np.sum(l * u, axis=-1, keepdims=True)
    l = l / np.linalg.norm(l, axis=-1, keepdims=True)
    return np.stack([u, l, np.cross(u, l)], axis=-1)


def mat4(R, t, sy=1.0):
    M = np.zeros((N, 4, 4))
    M[:, :3, :3] = R
    M[:, :3, 1] *= sy  # 骨の長さの向き（骨の y）に伸ばす
    M[:, :3, 3] = t
    M[:, 3, 3] = 1
    return M


# ---- 3. 骨の置き方（骨格の空間＝世界。体と骨は transform_apply で原点・回転なし・大きさ 1） ----
pose = {}
# 骨盤：立った形の点 x を d(f) + R(f)(x − h_r) に運ぶ
T_pel = np.zeros((N, 4, 4))
T_pel[:, :3, :3] = pelvis_rot
T_pel[:, :3, 3] = hjc_mid - np.einsum("fij,j->fi", pelvis_rot, h_r)
T_pel[:, 3, 3] = 1
pose["pelvis"] = T_pel @ rest["pelvis"]
stretch = {}
seg_of = {"thigh": ("hip", "knee", "thigh"), "calf": ("knee", "ankle", "shank"), "foot": ("ankle", "toe", "foot")}
IK = bool(job.get("ik"))
ik_info = {}
if IK:
    # ik のかたち（崩れた走り。sim/blender-form.ts が作る）：骨を伸ばさない。膝は、体の股関節（骨盤といっしょに動く太ももの根元）と
    # データの足首から、太もも・すねの長さ（体の骨の長さ）で決める（2本の骨の IK）。膝の曲がる向きは job の bend（元の膝の、股関節〜足首の線からの向き）
    for s, b in SIDE.items():
        L1 = float(np.linalg.norm(np.array(bones[f"thigh_{b}"].tail_local) - rest[f"thigh_{b}"][:3, 3]))
        L2 = float(np.linalg.norm(np.array(bones[f"calf_{b}"].tail_local) - rest[f"calf_{b}"][:3, 3]))
        Hh = (T_pel @ np.append(rest[f"thigh_{b}"][:3, 3], 1.0))[:, :3]
        Aa = J[f"ankle{s}"]
        bend = np.array(job["bend"][s], dtype=float).reshape(N, 3)
        d_vec = Aa - Hh
        d = np.linalg.norm(d_vec, axis=1)
        u = d_vec / d[:, None]
        dc = np.clip(d, abs(L1 - L2) + 1e-4, L1 + L2 - 1e-4)
        along = (L1 ** 2 - L2 ** 2 + dc ** 2) / (2 * dc)
        perp = np.sqrt(np.maximum(L1 ** 2 - along ** 2, 0))
        bp = bend - u * np.sum(bend * u, axis=1, keepdims=True)
        bp /= np.linalg.norm(bp, axis=1, keepdims=True)
        knee = Hh + u * along[:, None] + bp * perp[:, None]
        ank = knee + L2 * (Aa - knee) / np.linalg.norm(Aa - knee, axis=1, keepdims=True)
        J[f"knee{s}"] = knee
        J[f"ankle{s}"] = ank  # 届かないときは、伸びきった脚の先
        ik_info[s] = {"L1": L1, "L2": L2, "clipped": int(np.sum(d > L1 + L2 - 1e-4)), "ankleErrMaxM": float(np.max(np.linalg.norm(ank - Aa, axis=1))),
                      "ankleErrP95M": float(np.percentile(np.linalg.norm(ank - Aa, axis=1), 95))}
for s, b in SIDE.items():
    for bone, (j0, j1, seg) in seg_of.items():
        name = f"{bone}_{b}"
        Rr = rest[name][:3, :3]
        head_rest, tail_rest = rest[name][:3, 3], np.array(bones[name].tail_local)
        u_rest = (tail_rest - head_rest)
        # 足は、直立の足の向き（データの足首 → つま先の付け根の下）を立った形の骨の向きとみなし、そこからの回り方で動かす。
        # 骨の先をデータのつま先の付け根の下へ向けると、データの点は靴の底の高さなので、裸足の体の足がつま先下がりになった（差は書き出しの footPitchDiffDeg）
        u_from = np.array(job["footRest"][s]) if bone == "foot" else u_rest
        F_rest = frame3(u_from[None, :], np.array([[0.0, 1.0, 0.0]]))[0]
        # 太ももの根元は、骨盤といっしょに動く体の股関節（データの股関節の中心ではない。下の「股関節の幅」）
        head = (T_pel @ np.append(head_rest, 1.0))[:, :3] if bone == "thigh" else J[f"{j0}{s}"]
        u = J[f"{j1}{s}"] - head
        F = frame3(u, L[f"{seg}{s}"])
        A = F @ F_rest.T
        k = float(np.linalg.norm(u, axis=1).mean() / np.linalg.norm(u_rest)) if bone != "foot" and not IK else 1.0
        stretch[name] = k
        pose[name] = mat4(A @ Rr, head, k)
# 上体：胸から上は骨盤の平均の向き
U, _, Vt = np.linalg.svd(pelvis_rot.mean(axis=0))
R_mean = U @ Vt


def follow(name, parent):
    # 親といっしょに動く（動かさない骨の、決まりどおりの姿勢）
    return pose[parent] @ np.linalg.inv(rest[parent]) @ rest[name]


pose["spine_01"] = follow("spine_01", "pelvis")
sp2 = follow("spine_02", "spine_01")
pose["spine_02"] = mat4(np.broadcast_to(R_mean @ rest["spine_02"][:3, :3], (N, 3, 3)), sp2[:, :3, 3])
pose["spine_03"] = follow("spine_03", "spine_02")
# 腕：同じ側の太ももの前後の角度（平均からのずれ）と逆に振る
for s, b in SIDE.items():
    pose[f"clavicle_{b}"] = follow(f"clavicle_{b}", "spine_03")
    th = J[f"knee{s}"] - J[f"hip{s}"]
    ang = np.arctan2(th[:, 0], -th[:, 2])
    swing = -0.8 * (ang - ang.mean())
    ua = follow(f"upperarm_{b}", f"clavicle_{b}")
    d_up = np.stack([np.sin(swing), np.zeros(N), -np.cos(swing)], axis=1) @ R_mean.T
    elbow = swing + math.radians(80)
    d_fo = np.stack([np.sin(elbow), np.zeros(N), -np.cos(elbow)], axis=1) @ R_mean.T
    left_w = np.broadcast_to(R_mean @ np.array([0.0, 1.0, 0.0]), (N, 3))
    for name, d, head in ((f"upperarm_{b}", d_up, ua[:, :3, 3]), (f"lowerarm_{b}", d_fo, None)):
        Rr = rest[name][:3, :3]
        u_rest = np.array(bones[name].tail_local) - rest[name][:3, 3]
        F_rest = frame3(u_rest[None, :], np.array([[0.0, 1.0, 0.0]]))[0]
        A = frame3(d, left_w) @ F_rest.T
        if head is None:  # 肘：上腕の先
            up = pose[f"upperarm_{b}"]
            head = up[:, :3, 3] + up[:, :3, 1] * np.linalg.norm(np.array(bones[f"upperarm_{b}"].tail_local) - rest[f"upperarm_{b}"][:3, 3])
        pose[name] = mat4(A @ Rr, head)

# 姿勢（骨格の空間）→ 骨ごとの動き（matrix_basis）。親の大きさの受け継ぎ方も含めて Blender の式で直す（Bone.convert_local_to_pose）
ORDER = ["pelvis", "spine_01", "spine_02", "spine_03", "thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r",
         "clavicle_l", "upperarm_l", "lowerarm_l", "clavicle_r", "upperarm_r", "lowerarm_r"]
KEYED = [n for n in ORDER if not n.startswith("clavicle") and n not in ("spine_01", "spine_03")]
scene = bpy.context.scene
scene.render.fps = job["fps"]
scene.frame_start, scene.frame_end = 1, N
rig.animation_data_create()
act = bpy.data.actions.new(f"{job['id']}_{job['speed']}")
# Blender 4.4 から action は「スロット」と「層」を持つ形になった（5.x では act.fcurves がない）。チャンネルの入れ物（channelbag）に曲線を作る
slot = act.slots.new(id_type="OBJECT", name=rig.name)
rig.animation_data.action = act
rig.animation_data.action_slot = slot
from bpy_extras import anim_utils
fcurves = anim_utils.action_ensure_channelbag_for_slot(act, slot).fcurves
for name in KEYED:
    b = bones[name]
    pb = rig.pose.bones[name]
    pb.rotation_mode = "QUATERNION"
    parent = b.parent.name
    P_par = pose[parent] if parent in pose else np.broadcast_to(rest[parent], (N, 4, 4))
    loc = np.zeros((N, 3))
    quat = np.zeros((N, 4))
    scl = np.zeros((N, 3))
    ml, pml = Matrix(rest[name].tolist()), Matrix(rest[parent].tolist())
    for f in range(N):
        basis = b.convert_local_to_pose(Matrix(pose[name][f].tolist()), ml, parent_matrix=Matrix(P_par[f].tolist()), parent_matrix_local=pml, invert=True)
        l_, q_, s_ = basis.decompose()
        loc[f], quat[f], scl[f] = l_, q_, s_
    # 四元数の向きをそろえる（となりのコマと逆向きだと、間の値がおかしくなる）
    for f in range(1, N):
        if np.dot(quat[f], quat[f - 1]) < 0:
            quat[f] = -quat[f]
    for path, vals, n in (("location", loc, 3), ("rotation_quaternion", quat, 4), ("scale", scl, 3)):
        for i in range(n):
            fc = fcurves.new(f'pose.bones["{name}"].{path}', index=i)
            fc.keyframe_points.add(N)
            co = np.empty(2 * N)
            co[0::2] = np.arange(1, N + 1)
            co[1::2] = vals[:, i]
            fc.keyframe_points.foreach_set("co", co)
            fc.keyframe_points.foreach_set("interpolation", [0] * N)  # CONSTANT：コマちょうどの値だけ使う
            fc.update()

# ---- 4. 腰のスマホの点 ----
empty = bpy.data.objects.new("phone_rigid", None)
scene.collection.objects.link(empty)
empty.parent = rig
empty.parent_type = "BONE"
empty.parent_bone = "pelvis"
psis_rest = h_r + np.array(job["psisRest"])
# 骨に付けた物は骨の先（tail）の位置が原点になる。立った形で psis_rest にくるよう、骨の先からのずれを骨の向きで入れる
pel = rest["pelvis"]
tail_rest = np.array(bones["pelvis"].tail_local)
empty.matrix_parent_inverse = Matrix.Identity(4)
empty.location = Vector((pel[:3, :3].T @ (psis_rest - tail_rest)).tolist())

scene.frame_set(1)
dg = bpy.context.evaluated_depsgraph_get()


def mesh_co():
    e = human.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = e.to_mesh()
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", a)
    e.to_mesh_clear()
    return a.reshape(-1, 3) @ np.array(human.matrix_world)[:3, :3].T + np.array(human.matrix_world)[:3, 3]


# 皮膚の点は、立った形で腰の後ろの点にいちばん近い頂点（と半径 3cm の頂点）を選ぶ。体の表面は、MASK で隠した手伝いの形（服を合わせるための形など）を除いたもの。
# MASK があると評価した形の頂点の番号が元とずれるので、MASK を切って番号をそろえ、目に見える頂点（MASK の頂点の組）の中で探す
mask = [m for m in human.modifiers if m.type == "MASK"]
for m in mask:
    m.show_viewport = False
co_all = mesh_co()
rig.data.pose_position = "REST"
bpy.context.view_layer.update()
co_rest = mesh_co()
rig.data.pose_position = "POSE"
bpy.context.view_layer.update()
if len(co_all) != len(human.data.vertices):
    raise RuntimeError("MASK を切っても頂点の数が合いません")
vis_group = mask[0].vertex_group if mask else None
gi = human.vertex_groups[vis_group].index if vis_group else None
weights = {}
visible = np.zeros(len(human.data.vertices), bool)
for v in human.data.vertices:
    for g in v.groups:
        weights.setdefault(g.group, {})[v.index] = g.weight
        if gi is not None and g.group == gi and g.weight > 0:
            visible[v.index] = True
if gi is None:
    visible[:] = True
if mask and mask[0].invert_vertex_group:
    visible = ~visible
# 立った形で、腰の後ろの点（psis_rest）にいちばん近い頂点を選ぶ
d = np.where(visible, np.linalg.norm(co_rest - psis_rest, axis=1), np.inf)
near = int(np.argmin(d))
surf_mm = float(d[near] * 1000)
surf_off = (co_rest[near] - psis_rest).tolist()  # 頂点 − 点（立った形、m。x 前・y 左・z 上）
patch = np.where(visible & (np.linalg.norm(co_rest - co_rest[near], axis=1) < 0.03))[0]
vg = {g.name: g.index for g in human.vertex_groups}
foot_v = {}
for b in "lr":
    best = np.zeros(len(co_all))
    for name in (f"foot_{b}", f"ball_{b}"):
        for i, w in weights.get(vg.get(name, -1), {}).items():
            best[i] = max(best[i], w)
    foot_v[b] = np.where(visible & (best > 0.5))[0]
    # 立った形で、足の骨（足首からつま先の付け根まで）が足の頂点の囲みの中にあるか（骨と体がずれていないかの確かめ。
    # 指の頂点が多いので、頂点の平均は骨の真ん中より前に寄る。平均では比べない）
    lo, hi = co_rest[foot_v[b]].min(axis=0) - 0.01, co_rest[foot_v[b]].max(axis=0) + 0.01
    for p in (rest[f"foot_{b}"][:3, 3], np.array(bones[f"foot_{b}"].tail_local)):
        if np.any(p < lo) or np.any(p > hi):
            raise RuntimeError(f"立った形で、足の骨 {p.round(3)} が足の頂点の囲み {lo.round(3)}〜{hi.round(3)} の外にあります（骨と体がずれている）")
# 皮膚の点に効いている骨（重み）
gname = {g.index: g.name for g in human.vertex_groups}
skin_w = {gname[g.group]: round(g.weight, 3) for g in human.data.vertices[near].groups if g.weight > 0.01 and not gname[g.group].startswith(("joint-", "helper-"))}

# ---- 1コマずつ書き出す ----
cols = []
for s in ("pelvis",):
    cols += [f"{s}.{r}{c}" for r in range(3) for c in range(3)] + [f"{s}.t.{a}" for a in "xyz"]
for nm in ("rigid", "skin", "patch"):
    cols += [f"{nm}.{a}" for a in "xyz"]
for b in "rl":
    for j in ("hip", "knee", "ankle", "toe"):
        cols += [f"{j}{b.upper()}.{a}" for a in "xyz"]
    cols += [f"footMin{b.upper()}"]
out = np.zeros((N, len(cols)))
want_err = 0.0
for f in range(N):
    scene.frame_set(f + 1)
    co = mesh_co()
    Mp = np.array(rig.pose.bones["pelvis"].matrix)
    row = list(Mp[:3, :3].reshape(-1)) + list(Mp[:3, 3])
    row += list(empty.matrix_world.translation)
    row += list(co[near]) + list(co[patch].mean(axis=0))
    for b in "rl":
        pb = rig.pose.bones
        row += list(pb[f"thigh_{b}"].head) + list(pb[f"calf_{b}"].head) + list(pb[f"foot_{b}"].head) + list(pb[f"foot_{b}"].tail)
        row += [float(co[foot_v[b], 2].min())]
    out[f] = row
    # 置いた姿勢と、Blender が計算した姿勢の差（骨の根元と先、m）
    if f % 50 == 0:
        for name in KEYED:
            pb = rig.pose.bones[name]
            want = pose[name][f]
            L_ = np.linalg.norm(np.array(bones[name].tail_local) - rest[name][:3, 3])
            want_err = max(want_err, float(np.linalg.norm(np.array(pb.head) - want[:3, 3])), float(np.linalg.norm(np.array(pb.tail) - (want[:3, 3] + want[:3, 1] * L_))))

base = OUT
out.astype("<f8").tofile(base + ".bin")
meta = {
    "cols": cols, "frames": N, "fps": job["fps"], "id": job["id"], "speed": job["speed"],
    "blender": bpy.app.version_string, "mpfb": "2.0.18", "rig": "game_engine", "gender": job["gender"],
    "scale": S, "scaleMean": S_mean, "stretch": stretch, "restLegM": float(rest_leg * S), "dataLegM": float(data_leg),
    "hipHalfWidthRig": float(abs(rest["thigh_l"][1, 3] - rest["thigh_r"][1, 3]) / 2),
    "hipHalfWidthData": float(abs(job["hjcRest"]["L"][1] - job["hjcRest"]["R"][1]) / 2),
    "heightRig": float(max(np.array(bones["head"].tail_local)[2], 0)),
    "ankleRestZ": float(rest["foot_l"][2, 3]), "soleRestZ": float(co_rest[foot_v["l"], 2].min()),
    "skinVertex": near, "skinPatch": int(len(patch)), "skinToPointMm": surf_mm, "skinOffsetM": surf_off, "skinWeights": skin_w,
    "poseErrM": want_err, "ik": IK, "ikInfo": ik_info,
    # 直立のデータの足の向きと、体の足の骨の向きの、前後の傾きの差（度。正ならデータのほうがつま先下がり）
    "footPitchDiffDeg": float(np.mean([math.degrees(math.atan2(-job["footRest"][s][2], math.hypot(*job["footRest"][s][:2])) - math.atan2(-(bones[f"foot_{b}"].tail_local - bones[f"foot_{b}"].head_local)[2], math.hypot(*(bones[f"foot_{b}"].tail_local - bones[f"foot_{b}"].head_local)[:2]))) for s, b in SIDE.items()])), "seconds": time.time() - t_start,
}
json.dump(meta, open(base + ".json", "w"), ensure_ascii=False, indent=1)
for m in mask:
    m.show_viewport = True
if BLEND:
    bpy.context.preferences.filepaths.save_version = 0  # 古い版（.blend1）を残さない
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
print("BODY_OK", json.dumps({k: meta[k] for k in ("scale", "poseErrM", "skinToPointMm", "seconds")}))
