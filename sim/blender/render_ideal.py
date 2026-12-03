# よい走りの上体を付けた体（sim/blender/body_ideal.py）と、もとの体（body.py）を、本人が目で見るためのコマに描き、上体の動きを測る。
# sim/blender-ideal.sim.ts が呼ぶ。.blend を開き、床と、お腹（へその下）のスマホの箱（格子の真ん中の点。render_mount.py と同じく、お腹の面に沿って傾ける）を足して、
# 決めたコマを、真横（体の右から）と正面（体の前から、少し右・少し上）の全身で PNG に描く。
# 測るもの（1コマずつ、骨の姿勢と体の頂点から。式ではなく、描いたものと同じ姿勢で）：
#   上腕の前後の角度（胸の座標で、鉛直下から前へ +）、肘の曲がり（0 でまっすぐ）、手首の左右（体の真ん中から）、
#   胸と骨盤の上から見たねじれ、頭の向き（上から見た回り・前後）、上体の前傾（股関節の真ん中 → 肩の真ん中）、
#   前腕と手の頂点が胴の中にめりこむ深さ（胴の面からの距離。体の中が負。上腕は肩の付け根で胴と重なるので数えない）、手とスマホの箱の真ん中の距離
#
# 動かし方：Blender -b <走り.blend> --python sim/blender/render_ideal.py -- <計画の .json>
#   計画：{ "out": 出力のフォルダ, "prefix": 名前の頭, "floor": 床の高さ, "grid": .grid.json, "frames": [描くコマ（1 から）], "labels": [字],
#          "measure": [測るコマ（1 から）], "measureOut": 測った値の .json, "size": [幅, 高さ] }
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

plan = json.load(open(sys.argv[sys.argv.index("--") + 1]))
OUT = plan["out"]
os.makedirs(OUT, exist_ok=True)
scene = bpy.context.scene
rig = next(o for o in scene.objects if o.type == "ARMATURE")
human = next(o for o in scene.objects if o.type == "MESH" and any(m.type == "MASK" for m in o.modifiers))
mask = [m for m in human.modifiers if m.type == "MASK"]
grid = json.load(open(plan["grid"]))
pts = grid["points"]
R_rest = np.array(grid["pelvisRestRot"])
FLOOR = float(plan["floor"])
W = np.array(rig.matrix_world)


def world(v):
    return (W @ np.append(np.array(v), 1.0))[:3]


def mesh_co():
    for m in mask:
        m.show_viewport = False
    e = human.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = e.to_mesh()
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", a)
    e.to_mesh_clear()
    for m in mask:
        m.show_viewport = True
    Mw = np.array(human.matrix_world)
    return a.reshape(-1, 3) @ Mw[:3, :3].T + Mw[:3, 3]


# ---- 頂点の分け方：腕（前腕・手の重みが 0.5 より大きい）と胴（背骨・骨盤・鎖骨の重みがいちばん大きい頂点だけの面） ----
names = {g.index: g.name for g in human.vertex_groups}
nv = len(human.data.vertices)
best_w = np.zeros(nv)
best_g = np.array([""] * nv, dtype=object)
arm_w = {"l": np.zeros(nv), "r": np.zeros(nv)}
hand_w = {"l": np.zeros(nv), "r": np.zeros(nv)}
for v in human.data.vertices:
    for g in v.groups:
        n = names.get(g.group, "")
        if n not in rig.data.bones:  # 骨の重みだけ（Left・Mid・body などの組は除く）
            continue
        if g.weight > best_w[v.index]:
            best_w[v.index], best_g[v.index] = g.weight, n
        for b in "lr":
            if n in (f"lowerarm_{b}", f"hand_{b}") or (n.endswith(f"_{b}") and any(k in n for k in ("thumb", "index", "middle", "ring", "pinky"))):
                arm_w[b][v.index] += g.weight
            if n == f"hand_{b}" or (n.endswith(f"_{b}") and any(k in n for k in ("thumb", "index", "middle", "ring", "pinky"))):
                hand_w[b][v.index] += g.weight
# 目に見える頂点（MASK の頂点の組）
vis = np.ones(nv, bool)
if mask and mask[0].vertex_group:
    gi = human.vertex_groups[mask[0].vertex_group].index
    vis[:] = False
    for v in human.data.vertices:
        if any(g.group == gi and g.weight > 0 for g in v.groups):
            vis[v.index] = True
    if mask[0].invert_vertex_group:
        vis = ~vis
torso_v = vis & np.array([g in ("pelvis", "spine_01", "spine_02", "spine_03") for g in best_g])
torso_f = [list(p.vertices) for p in human.data.polygons if all(torso_v[i] for i in p.vertices)]
arm_v = {b: np.where(vis & (arm_w[b] > 0.5))[0] for b in "lr"}
hand_v = {b: np.where(vis & (hand_w[b] > 0.5))[0] for b in "lr"}

# ---- 床・スマホの箱 ----
xs, ys = [], []
for f in range(scene.frame_start, scene.frame_end + 1, 150):
    scene.frame_set(f)
    h = rig.matrix_world @ rig.pose.bones["pelvis"].head
    xs.append(h.x)
    ys.append(h.y)
bpy.ops.mesh.primitive_plane_add(size=1, location=(sum(xs) / len(xs), sum(ys) / len(ys), FLOOR))
bpy.context.active_object.scale = (2.0, 0.6, 1.0)


def material(name, rgba):
    m = bpy.data.materials.new(name)
    m.diffuse_color = rgba
    return m


bpy.ops.mesh.primitive_cube_add(size=1)
box = bpy.context.active_object
box.data.materials.append(material("phone", (0.9, 0.1, 0.1, 1)))
STEP = 2


def skin_points(co):
    return {(p["dy"], p["dz"]): np.array(p["weights"]) @ co[p["verts"]] for p in pts}


def surface_frame(sp, dy, dz, outward):
    # render_mount.py と同じ：その場所のお腹の面に沿った向き（x 外向き・y 左・z 上）
    def p(a, b):
        return sp.get((a, b))
    up = (p(dy, dz + STEP) if p(dy, dz + STEP) is not None else p(dy, dz)) - (p(dy, dz - STEP) if p(dy, dz - STEP) is not None else p(dy, dz))
    left = (p(dy + STEP, dz) if p(dy + STEP, dz) is not None else p(dy, dz)) - (p(dy - STEP, dz) if p(dy - STEP, dz) is not None else p(dy, dz))
    n = np.cross(left, up)
    n /= np.linalg.norm(n)
    if np.dot(n, outward) < 0:
        n = -n
    z = up - np.dot(up, n) * n
    z /= np.linalg.norm(z)
    return np.column_stack([n, np.cross(z, n), z])


def place_box(co):
    sp = skin_points(co)
    Mp = W @ np.array(rig.pose.bones["pelvis"].matrix)
    outward = Mp[:3, :3] @ R_rest.T @ np.array([1.0, 0, 0])
    F = surface_frame(sp, 0, 0, outward)
    c = sp[(0, 0)] + F[:, 0] * 0.006
    M = np.eye(4)
    M[:3, :3] = F @ np.diag([0.01, 0.07, 0.14])
    M[:3, 3] = c
    box.matrix_world = Matrix(M.tolist())
    return c, F


# ---- 測る ----
pb = rig.pose.bones


def bone_rot(name):
    return (W @ np.array(pb[name].matrix))[:3, :3]


rest_sp2 = np.array(rig.data.bones["spine_02"].matrix_local)[:3, :3]
rest_pel = np.array(rig.data.bones["pelvis"].matrix_local)[:3, :3]
rest_head = np.array(rig.data.bones["head"].matrix_local)[:3, :3]
rows = []
for f in plan.get("measure", []):
    scene.frame_set(f)
    co = mesh_co()
    c, F = place_box(co)
    Rc = bone_rot("spine_02") @ rest_sp2.T  # 胸の向き（立った形の体の座標 → 世界）
    Rp = bone_rot("pelvis") @ rest_pel.T
    Rh = bone_rot("head") @ rest_head.T
    r = {"f": f}
    for b in "lr":
        sh, el, wr = world(pb[f"upperarm_{b}"].head), world(pb[f"lowerarm_{b}"].head), world(pb[f"lowerarm_{b}"].tail)
        ua, fa = Rc.T @ (el - sh), Rc.T @ (wr - el)
        r[f"flex_{b}"] = math.degrees(math.atan2(ua[0], -ua[2]))
        r[f"flexV_{b}"] = math.degrees(math.atan2((el - sh)[0], -(el - sh)[2]))  # 鉛直から（胸ではなく世界）
        r[f"elbow_{b}"] = math.degrees(math.acos(np.dot(ua, fa) / np.linalg.norm(ua) / np.linalg.norm(fa)))
        mid = (world(pb["upperarm_l"].head) + world(pb["upperarm_r"].head)) / 2
        r[f"wristLat_{b}"] = float((Rc.T @ (wr - mid))[1])  # 体の真ん中から左へ（m）
        r[f"handBox_{b}"] = float(np.min(np.linalg.norm(co[hand_v[b]] - c, axis=1)))
    # 胴にめりこむ腕の頂点（胴の面までの距離。体の中が負）
    tree = BVHTree.FromPolygons([Vector(v) for v in co.tolist()], torso_f)
    for b in "lr":
        worst = 0.0
        for i in arm_v[b][::3]:
            loc, nrm, _, d = tree.find_nearest(Vector(co[i].tolist()), 0.08)
            if loc is None:
                continue
            s = float(np.dot(np.array(nrm), co[i] - np.array(loc)))
            worst = min(worst, s if s < 0 else 0.0)
        r[f"armInside_{b}"] = worst
    fc = Rc @ np.array([1.0, 0, 0])
    fp = Rp @ np.array([1.0, 0, 0])
    fh = Rh @ np.array([1.0, 0, 0])
    r["yawChest"] = math.degrees(math.atan2(fc[1], fc[0]))
    r["yawPelvis"] = math.degrees(math.atan2(fp[1], fp[0]))
    r["yawHead"] = math.degrees(math.atan2(fh[1], fh[0]))
    uh = Rh @ np.array([0, 0, 1.0])
    r["pitchHead"] = math.degrees(math.atan2(uh[0], uh[2]))
    hip = (world(pb["thigh_l"].head) + world(pb["thigh_r"].head)) / 2
    shm = (world(pb["upperarm_l"].head) + world(pb["upperarm_r"].head)) / 2
    r["lean"] = math.degrees(math.atan2((shm - hip)[0], (shm - hip)[2]))
    r["headZ"] = float(world(pb["head"].head)[2])
    rows.append(r)
# お腹の真ん中の皮膚の点（格子 0,0）に効いている骨の重み：点の面の頂点の重みを、面の中の場所（格子の重み）で平均
p0 = next(p for p in pts if p["dy"] == 0 and p["dz"] == 0)
skin_w = {}
for vi, wv in zip(p0["verts"], p0["weights"]):
    for g in human.data.vertices[vi].groups:
        n = names.get(g.group, "")
        if n in rig.data.bones and g.weight > 0:
            skin_w[n] = skin_w.get(n, 0.0) + wv * g.weight
if plan.get("measureOut"):
    json.dump({"rows": rows, "armVerts": {b: int(len(arm_v[b])) for b in "lr"}, "torsoFaces": len(torso_f), "skinWeights": skin_w}, open(plan["measureOut"], "w"))

# ---- 描く ----
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_shadows = False
scene.render.resolution_x, scene.render.resolution_y = plan.get("size", [600, 750])
scene.render.use_stamp = False
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 50
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
font = None
for path in ("/Library/Fonts/Arial Unicode.ttf", "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc"):
    if os.path.exists(path):
        font = bpy.data.fonts.load(path)
        break
txt_data = bpy.data.curves.new("label", "FONT")
if font:
    txt_data.font = font
txt_data.size = 0.0105
txt = bpy.data.objects.new("label", txt_data)
txt.data.materials.append(material("text", (0.95, 0.95, 0.95, 1)))  # 背景が暗いので明るい字
scene.collection.objects.link(txt)
txt.parent = cam
txt.location = (-0.135, 0.162, -0.5)
VIEWS = {
    "side": dict(tilt=math.radians(90), yaw=0.0, d=3.2),  # 体の右から
    "front": dict(tilt=math.radians(84), yaw=math.radians(80), d=3.2),  # 体の前から（右へ 10° 寄せ、少し上から）
}
for i, f in enumerate(plan.get("frames", [])):
    scene.frame_set(f)
    place_box(mesh_co())
    hip = rig.matrix_world @ rig.pose.bones["pelvis"].head
    for view, v in VIEWS.items():
        cam.location = (hip.x + v["d"] * math.sin(v["yaw"]), hip.y - v["d"] * math.cos(v["yaw"]), FLOOR + 0.9 + v["d"] * math.cos(v["tilt"]))
        cam.rotation_euler = (v["tilt"], 0, v["yaw"])
        txt_data.body = plan["labels"][i]
        scene.render.filepath = os.path.join(OUT, f"{plan['prefix']}_{view}_{i:05d}.png")
        bpy.ops.render.render(write_still=True)
print("RENDER_IDEAL_OK", len(rows), len(plan.get("frames", [])))
