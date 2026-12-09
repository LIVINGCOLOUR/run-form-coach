# カメラ版の置き方の仮想実験（計画 sim/plan-blender-camera.md）：Blender の走る体を、置き方を変えた仮想のスマホで描く。
# 描いた画像は、アプリと同じ骨格の推定（scripts/video-judge/landmarks.mjs）に通す。画像はリポジトリに入れない（research-data に置く）。
#
# スマホはトレッドミルの横に「置いたまま」（体を追いかけない）。置く場所の基準は、走り全体の骨盤の平均の位置（真上から見た位置）と床。
#   yaw：真横からのずれ（度）。正は走る向きの前側へ回り込む（sim/camera.ts・アプリの「前側」と同じ向き）
#   dist：骨盤の平均の位置からスマホまでの水平の距離（m）。height：床からのスマホの高さ（m）
#   pitch：スマホの下向き（度、下向きが正。アプリの傾きセンサーの gravityPitch と同じ向き）。roll：見る向きを軸にした傾き（度）
#   vfov：縦の画角（度。アプリの CORRECT の超広角 106・1倍 67）
# 体の座標（body.py の書き出し）：走る向き +x、体の左 +y、上 +z。真横のスマホは体の右（−y）から見る（render.py と同じ）
#
# 動かし方：
#   /Applications/Blender.app/Contents/MacOS/Blender -b <走り.blend> --python sim/blender/render_camera.py -- <計画の .json>
#   計画：{ "out": 出力のフォルダ, "size": [幅, 高さ], "start": 始めのコマ（1 から）, "count": 描くコマの数, "step": 何コマおきに描くか,
#          "views": [{ "name", "yaw", "dist", "height", "pitch", "roll", "vfov" }],
#          "engine": "WORKBENCH"（既定）か "EEVEE", "skin": [r, g, b]（体の色。なければ blend のまま）, "bg": [r, g, b]（背景。なければ既定） }
#   出力：<out>/<view の name>/00001.png …（1 から）、<out>/<view の name>/camera.json（置き方・床・画像の大きさ）、
#         <out>/<view の name>/joints.json（コマごとの、骨の付け根を同じスマホで映した画素の位置）
import json
import math
import os
import sys
import time

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view

plan = json.load(open(sys.argv[sys.argv.index("--") + 1]))
OUT = plan["out"]
scene = bpy.context.scene
rig = next(o for o in scene.objects if o.type == "ARMATURE")
meshes = [o for o in scene.objects if o.type == "MESH" and not o.hide_render]


# 床：描くコマの、体（靴を含む）のいちばん低い点の高さ。トレッドミルの面にあたる
def lowest_z():
    dg = bpy.context.evaluated_depsgraph_get()
    z = 1e9
    for o in meshes:
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        a = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", a)
        e.to_mesh_clear()
        co = a.reshape(-1, 3) @ np.array(o.matrix_world)[:3, :3].T + np.array(o.matrix_world)[:3, 3]
        z = min(z, float(co[:, 2].min()))
    return z


frames = [plan["start"] + i * plan.get("step", 1) for i in range(plan["count"])]
xs, ys, lows = [], [], []
for f in range(scene.frame_start, scene.frame_end + 1, 150):
    scene.frame_set(f)
    h = rig.matrix_world @ rig.pose.bones["pelvis"].head
    xs.append(h.x)
    ys.append(h.y)
for f in frames[:: max(1, len(frames) // 20)]:
    scene.frame_set(f)
    lows.append(lowest_z())
CX, CY = sum(xs) / len(xs), sum(ys) / len(ys)
FLOOR = min(lows)

# トレッドミルの面（走る向きに 2m・幅 0.6m）
bpy.ops.mesh.primitive_plane_add(size=1, location=(CX, CY, FLOOR))
floor = bpy.context.active_object
floor.scale = (2.0, 0.6, 1.0)
fm = bpy.data.materials.new("floor")
fm.diffuse_color = (0.25, 0.25, 0.27, 1)
floor.data.materials.append(fm)

if plan.get("skin"):
    r, g, b = plan["skin"]
    for o in meshes:
        for m in o.data.materials:
            if m:
                m.diffuse_color = (r, g, b, 1)
engine = plan.get("engine", "WORKBENCH")
if engine == "EEVEE":
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(40), 0, math.radians(-30))
    scene.collection.objects.link(sun)
else:
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.display.shading.show_shadows = False
if plan.get("bg"):
    scene.world = scene.world or bpy.data.worlds.new("w")
    scene.world.color = tuple(plan["bg"])
W, H = plan["size"]
scene.render.resolution_x, scene.render.resolution_y = W, H
scene.render.resolution_percentage = 100
scene.render.use_stamp = False
scene.render.image_settings.file_format = "PNG"

cam_data = bpy.data.cameras.new("cam")
cam_data.sensor_fit = "VERTICAL"
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

BONES = ["head", "neck_01", "upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r", "hand_l", "hand_r", "thigh_l", "thigh_r", "calf_l", "calf_r", "foot_l", "foot_r", "ball_l", "ball_r"]
t0 = time.time()
for v in plan["views"]:
    d = os.path.join(OUT, v["name"])
    os.makedirs(d, exist_ok=True)
    yaw = math.radians(v["yaw"])
    cam.location = (CX + v["dist"] * math.sin(yaw), CY - v["dist"] * math.cos(yaw), FLOOR + v["height"])
    # (90° − 下向き) で水平から下へ。オイラーの Y はこのとき見る向きを軸にした回り
    cam.rotation_euler = (math.radians(90 - v["pitch"]), math.radians(v.get("roll", 0)), yaw)
    cam_data.lens = cam_data.sensor_height / 2 / math.tan(math.radians(v["vfov"]) / 2)
    tv = time.time()
    joints = []
    for i, f in enumerate(frames):
        scene.frame_set(f)
        scene.render.filepath = os.path.join(d, f"{i + 1:05d}.png")
        bpy.ops.render.render(write_still=True)
        # 骨の付け根（関節）を同じスマホで画面に映した位置（画素。左上が 0）。骨格の推定の点の場所と左右の取り違えを確かめるため
        row = {}
        for b in BONES:
            if b in rig.pose.bones:
                q = world_to_camera_view(scene, cam, rig.matrix_world @ rig.pose.bones[b].head)
                row[b] = [round(q.x * W, 2), round((1 - q.y) * H, 2)]
        joints.append(row)
    json.dump(joints, open(os.path.join(d, "joints.json"), "w"))
    json.dump({"view": v, "floor": FLOOR, "center": [CX, CY], "size": [W, H], "frames": frames, "fps": scene.render.fps / max(1, plan.get("step", 1)),
               "blendFps": scene.render.fps, "engine": engine, "seconds": time.time() - tv}, open(os.path.join(d, "camera.json"), "w"), indent=1)
    print("VIEW_DONE", v["name"], len(frames), f"{time.time() - tv:.1f}s")
print("RENDER_CAMERA_OK", f"{time.time() - t0:.1f}s")
