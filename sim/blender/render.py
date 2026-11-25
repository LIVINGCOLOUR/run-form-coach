# 見た目の確かめ：sim/blender/body.py が保存した .blend を開き、決めたコマを真横と斜めから静止画（PNG）に描く。
# 足が床にめり込む・浮く、膝が逆に曲がる、などを目で見るためのもの（数の確かめは sim/blender.sim.ts）
#
# 動かし方：
#   /Applications/Blender.app/Contents/MacOS/Blender -b <走り.blend> --python sim/blender/render.py -- <出力のフォルダ> <床の高さ m> <コマ番号,コマ番号,…> [<向き side,oblique>] [<幅x高さ>] [<名前の頭>]
#   描き方は Workbench（光の計算をしない、速い描き方）。床（トレッドミルの面の高さ）と、腰のスマホの点（赤い箱）を足して描く
import math
import os
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
OUT, FLOOR = argv[0], float(argv[1])
FRAMES = [int(x) for x in argv[2].split(",")]
VIEW_SET = argv[3].split(",") if len(argv) > 3 else ["side", "oblique"]
SIZE = [int(v) for v in argv[4].split("x")] if len(argv) > 4 else [720, 900]
PREFIX = argv[5] if len(argv) > 5 else None
os.makedirs(OUT, exist_ok=True)
scene = bpy.context.scene
name = PREFIX or os.path.splitext(os.path.basename(bpy.data.filepath))[0]

# 床：トレッドミルの面（走る向きに長い板）。体の真下（走っている間の骨盤の平均の位置）に置く
rig0 = next(o for o in scene.objects if o.type == "ARMATURE")
xs, ys = [], []
for f in range(scene.frame_start, scene.frame_end + 1, 150):
    scene.frame_set(f)
    h = rig0.matrix_world @ rig0.pose.bones["pelvis"].head
    xs.append(h.x)
    ys.append(h.y)
bpy.ops.mesh.primitive_plane_add(size=1, location=(sum(xs) / len(xs), sum(ys) / len(ys), FLOOR))
floor = bpy.context.active_object
floor.scale = (2.0, 0.6, 1.0)
# 腰のスマホの点：縦 14cm・横 7cm・厚さ 1cm の箱を、骨盤の骨に付けた点に重ねる
phone = bpy.data.objects["phone_rigid"]
bpy.ops.mesh.primitive_cube_add(size=1)
box = bpy.context.active_object
box.scale = (0.01, 0.07, 0.14)
box.parent = phone
box.matrix_parent_inverse.identity()
box.location = (0, 0, 0)
# 箱の向き：点は骨盤の骨の向きで付いている（骨盤の骨は立った形で後ろへ傾いている）。立った形で箱がまっすぐ立つよう、骨の向きを戻す
box.rotation_mode = "QUATERNION"
box.rotation_quaternion = phone.parent.data.bones["pelvis"].matrix_local.to_quaternion().inverted()
mat = bpy.data.materials.new("phone")
mat.diffuse_color = (0.9, 0.1, 0.1, 1)
box.data.materials.append(mat)

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_shadows = False
scene.render.resolution_x, scene.render.resolution_y = SIZE
scene.render.film_transparent = False
scene.world = scene.world or bpy.data.worlds.new("w")
# 名前の頭を渡したときは、画像の下に名前を焼き込む（並べた静止画で走り方が分かるように）
r = scene.render
for k in ("date", "time", "render_time", "frame", "frame_range", "memory", "hostname", "camera", "lens", "scene", "marker", "filename", "sequencer_strip", "note"):
    setattr(r, f"use_stamp_{k}", False)
if PREFIX:
    r.use_stamp = True
    r.use_stamp_frame = True
    r.use_stamp_note = True
    r.stamp_note_text = PREFIX
    r.stamp_font_size = 22

rig = next(o for o in scene.objects if o.type == "ARMATURE")
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 50
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

VIEWS = {
    # 真横（体の右から。トレッドミルの横に置いたカメラと同じ向き）
    "side": (math.radians(90), 0.0),
    # 斜め（右前 45°、少し上から）
    "oblique": (math.radians(80), math.radians(45)),
}
for f in FRAMES:
    scene.frame_set(f)
    hip = rig.matrix_world @ rig.pose.bones["pelvis"].head
    for view, (tilt, yaw) in [(v, VIEWS[v]) for v in VIEW_SET]:
        d = 3.2
        # 体の右（−y）から見る。yaw だけ前（+x）へ回す
        x = hip.x + d * math.sin(yaw)
        y = hip.y - d * math.cos(yaw)
        z = FLOOR + 0.9 + d * math.cos(tilt)
        cam.location = (x, y, z)
        cam.rotation_euler = (tilt, 0, yaw)
        scene.render.filepath = os.path.join(OUT, f"{name}_{view}_f{f:05d}.png")
        bpy.ops.render.render(write_still=True)
print("RENDER_OK", OUT)
