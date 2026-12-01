# 土台の目視の動画（計画書 sim/plan-blender-mount.md の 7.1 (a)）のコマを描く。sim/blender/body_grid.py が保存した .blend を開き、
# 腰のスマホの箱（付け方の例いくつか）と、腰の皮膚の格子の点を足して、決めたコマを真横と、後ろ斜め（格子が後ろ）か前斜め（格子が前）から PNG に描く。
# 箱と格子の点の場所は、1コマずつ皮膚の面の上の点（.grid.json の頂点の番号と重み）から出す（Blender の中で、書き出しと同じ数え方）
#
# 動かし方（ふつうは sim/blender-mount-grid.sim.ts から）：
#   Blender -b <走り.blend> --python sim/blender/render_mount.py -- <出力のフォルダ> <床の高さ m> <.grid.json> <計画の .json>
#   計画の .json：{ "frames": [コマ番号（1 から）…], "labels": [コマごとの真横の画の字…], "variant": [コマごとに描く付け方の番号（VARIANTS の順）…], "size": [幅, 高さ], "prefix": "名前の頭" }
#   箱は重なると見えないので、1コマに1つの付け方だけ描く。もとの場所（ずれなし）は格子の点のうち赤い点で示す
#   描き方は Workbench（速い描き方）。字は Arial Unicode（日本語の字があるフォント）
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
OUT, FLOOR, GRID, PLAN = argv[0], float(argv[1]), argv[2], argv[3]
os.makedirs(OUT, exist_ok=True)
grid = json.load(open(GRID))
plan = json.load(open(PLAN))
scene = bpy.context.scene
rig = next(o for o in scene.objects if o.type == "ARMATURE")
human = next(o for o in scene.objects if o.type == "MESH" and any(m.type == "MASK" for m in o.modifiers))
mask = [m for m in human.modifiers if m.type == "MASK"]
pts = grid["points"]
key = {(p["dy"], p["dz"]): p for p in pts}
R_rest = np.array(grid["pelvisRestRot"])

# 床（render.py と同じ）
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


# 付け方の例：場所（格子の点の平均）と、骨盤に対する回し方。箱は縦 14cm・横 7cm・厚さ 1cm（render.py と同じ）。
# 横へ 3cm は右（体の −y。phone.sim.ts の「右へ 3cm」と同じ向き）。上へ・横へ 3cm は 2cm と 4cm の点の平均
def rot_z(deg):
    a = math.radians(deg)
    return np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]])


def rot_x(deg):
    a = math.radians(deg)
    return np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])


VARIANTS = [
    ("ずれなし", [(0, 0)], np.eye(3), (0.9, 0.1, 0.1, 1)),
    ("上へ 3cm", [(0, 2), (0, 4)], np.eye(3), (0.1, 0.35, 0.95, 1)),
    ("横へ 3cm", [(-2, 0), (-4, 0)], np.eye(3), (0.1, 0.7, 0.2, 1)),
    ("ひねり 20°", [(0, 0)], rot_z(20), (1.0, 0.55, 0.0, 1)),
    ("横向き", [(0, 0)], rot_x(90), (0.6, 0.2, 0.8, 1)),
]
boxes = []
for name, _, _, rgba in VARIANTS:
    bpy.ops.mesh.primitive_cube_add(size=1)
    b = bpy.context.active_object
    b.name = f"box_{name}"
    b.data.materials.append(material(name, rgba))
    boxes.append(b)
dot_mat = material("dot", (1, 1, 0.85, 1))
origin_mat = material("origin", (0.9, 0.1, 0.1, 1))
dots = []
for p in pts:
    center = p["dy"] == 0 and p["dz"] == 0
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.007 if center else 0.004, segments=8, ring_count=6)
    d = bpy.context.active_object
    d.data.materials.append(origin_mat if center else dot_mat)
    dots.append(d)

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_shadows = False
scene.render.resolution_x, scene.render.resolution_y = plan["size"]
r = scene.render
r.use_stamp = False

cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 50
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
# 字：カメラに付けて、画面の上に置く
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
txt.data.materials.append(material("text", (0.05, 0.05, 0.05, 1)))
scene.collection.objects.link(txt)
txt.parent = cam
txt.location = (-0.135, 0.162, -0.5)
COLOR = ["赤", "青", "緑", "橙", "紫"]


def skin_points():
    # MASK を切って評価した形の頂点（番号が書き出しと同じになる）。世界の位置
    for m in mask:
        m.show_viewport = False
    e = human.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = e.to_mesh()
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", a)
    e.to_mesh_clear()
    for m in mask:
        m.show_viewport = True
    W = np.array(human.matrix_world)
    co = a.reshape(-1, 3) @ W[:3, :3].T + W[:3, 3]
    return {(p["dy"], p["dz"]): np.array(p["weights"]) @ co[p["verts"]] for p in pts}


FRONT = grid.get("side", "back") == "front"
# 箱の向き：前（お腹）は、面に沿って傾ける（plan の tilt。ポーチの中のスマホらしく。2026-12-01 司令塔の推し）。
# 後ろ（初めの版）は、骨盤の立った形でまっすぐ立つ向き
TILT = bool(plan.get("tilt", FRONT))
CLOSE = "front" if FRONT else "back"
VIEWS = {
    # 真横（体の右から）。体全体
    "side": dict(tilt=math.radians(90), yaw=0.0, d=3.2, z=0.9),
    # 後ろ斜め（右後ろ 60°）か、前（右へ 10° 寄った正面、少し上から。腕がお腹の前を通るので、上から見下ろして隠れにくくする）。腰・お腹のまわりを大きく
    CLOSE: dict(tilt=math.radians(78), yaw=math.radians(-60), d=1.0, z=None) if not FRONT else dict(tilt=math.radians(78), yaw=math.radians(80), d=1.1, z=None),
}
STEP = 2  # 格子の間（cm）


def surface_frame(sp, dy, dz, outward):
    # その場所の皮膚の面に沿った向き：x＝面の外向き、y＝体の左に沿う向き、z＝上に沿う向き（となりの格子の点の差から）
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
    y = np.cross(z, n)
    return np.column_stack([n, y, z])
for i, f in enumerate(plan["frames"]):
    scene.frame_set(f)
    sp = skin_points()
    Mp = np.array(rig.matrix_world) @ np.array(rig.pose.bones["pelvis"].matrix)
    Rp = Mp[:3, :3]
    # 体の外向き：立った形の体の前（+x）を、骨盤の骨の立った形の向きで骨の座標に直してから、いまの骨盤の向きで回す
    # （骨盤の骨の x の向きは体の前ではない。初めの版はここを骨の x にしていて、後ろの箱を 0.6cm 出す向きがずれていた）
    outward = Rp @ R_rest.T @ np.array([1.0 if FRONT else -1.0, 0, 0])
    for d, p in zip(dots, pts):
        d.location = tuple(sp[(p["dy"], p["dz"])])
    vi = plan["variant"][i]
    for k, b in enumerate(boxes):
        b.hide_render = k != vi
    for b, (name, where, Rv, _) in zip(boxes, VARIANTS):
        if TILT:
            F = np.mean([surface_frame(sp, w[0], w[1], outward) for w in where], axis=0)
            U, _, Vt = np.linalg.svd(F)
            F = U @ Vt  # 平均した向きを、いちばん近い回転に戻す
            c = np.mean([sp[w] for w in where], axis=0) + F[:, 0] * 0.006  # 箱の厚さの半分だけ、面の外へ
            R = F @ Rv
        else:
            c = np.mean([sp[w] for w in where], axis=0) + outward * 0.006  # 箱の厚さの半分だけ、皮膚の外へ
            R = Rp @ R_rest.T @ Rv  # 立った形で箱がまっすぐ立つよう、骨盤の骨の立った形の向きを戻してから回す
        M = np.eye(4)
        M[:3, :3] = R @ np.diag([0.01, 0.07, 0.14])
        M[:3, 3] = c
        b.matrix_world = Matrix(M.tolist())
    hip = rig.matrix_world @ rig.pose.bones["pelvis"].head
    for view, v in VIEWS.items():
        x = hip.x + v["d"] * math.sin(v["yaw"])
        y = hip.y - v["d"] * math.cos(v["yaw"])
        z = (FLOOR + v["z"] if v["z"] is not None else hip.z) + v["d"] * math.cos(v["tilt"])
        cam.location = (x, y, z)
        cam.rotation_euler = (v["tilt"], 0, v["yaw"])
        txt_data.body = plan["labels"][i] if view == "side" else f"付け方：{VARIANTS[vi][0]}（{COLOR[vi]}の箱）\n赤い点 もとの場所　白い点 皮膚の格子（2cm おき）"
        scene.render.filepath = os.path.join(OUT, f"{plan['prefix']}_{view}_{i:05d}.png")
        bpy.ops.render.render(write_still=True)
print("RENDER_OK", OUT, len(plan["frames"]))
