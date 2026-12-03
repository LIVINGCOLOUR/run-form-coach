# よい走りの上体（腕・胸・首・頭）を付けた体を作る。脚と骨盤は sim/blender/body.py と同じ（研究データ RBDS の印のまま）。
# body.py の「上体の差し込み口」の行を、下の ideal_upper の呼び出しに差し替えて body.py をそのまま動かす（書き出し .json・.bin・.blend も body.py と同じ形）。
# body.py を書き換えないのは、書き換えると body.py の指紋が変わって、②③④ と格子の Blender の書き出しが全部作り直しになるため（指紋はコメントの行を数えない）。
# job に gridSide があれば、そのあと sim/blender/body_grid.py の格子の書き出しも動かす（body_grid.py の、body.py を動かす行だけ飛ばす）。
#
# 動かし方（ふつうは sim/blender-ideal.sim.ts から）：
#   Blender -b --python sim/blender/body_ideal.py -- <job.json> <出力の名前（拡張子なし）> [<保存する .blend>]
#   job["upper"]：{ "cmuDir": CMU の ASF/AMC の置き場所, "trials": ["16_35", …], "leanDeg": 上体の前傾（度）, "harmonics": 曲線をならす高調波の数,
#                   "elbowMeanDeg": 肘の曲がりの1周の平均（度、0 でまっすぐ。なければ記録のまま）,
#                   "fist": { "thumb"・"index"・"middle"・"ring"・"pinky": 根元から3本の骨の [X, Y, Z]（度）}（なければ MakeHuman の開いた手のまま） }
#
# 上体の作り方（2026-12-03。くわしい根拠は sim/blender-ideal.sim.ts と sim/result-blender-ideal.md）：
#   腕と胸の回り：CMU の動きの記録（mocap.cs.cmu.edu。「写し・作り変え・配布に許しは要らない」と FAQ にある）の走りの関節の角度（ASF/AMC）から、
#     胸（thorax の骨）の座標で見た上腕（肩→肘）と前腕（肘→手首）の向き、胸の向きの揺れ（上から見た回り・前後・左右）を、
#     「右の太ももが一番前に出た瞬間を 0、左を 0.5」とした1周の割合でそろえて平均し、左右を入れ替えて半周ずらした形と平均し（左右対称にする）、
#     低い高調波（harmonics 本）だけ残してならす。研究データ（RBDS）の走りの1コマずつにも同じ割合を付け（太ももの角度から）、その割合の値を置く
#   肘：記録の肘は曲がりが深い（subject 16 で1周の平均 115°。0 でまっすぐ）ので、elbowMeanDeg を渡したときは、1周の平均だけその値にずらす（変わり方は記録のまま）
#   上体の前傾：股関節の真ん中 → 肩（上腕の根元）の真ん中の線が、鉛直から平均で leanDeg 前に傾くよう、胸を前に傾ける（アプリの「上体」と同じ線）
#   首・頭：頭は、上から見た走る向きと、立った形の頭の向きのまま（揺らさない。よい走りの「頭がぶれない」を、ゆれ 0 で置いた。本物の頭はふつう数度揺れる）。
#     首は、胸と頭の向きの真ん中
#   腰（spine_01）と骨盤・脚は body.py のまま（腰のスマホの点は骨盤に付いているので、変わらないはず。皮膚の点は胸の骨の重みで動きうる）
#   鎖骨は胸といっしょ（肩をすくめる・前に出す動きはない）
#   手：fist を渡したときは、指を曲げて軽く握った形（グー）にする。どのコマも同じ形（2026-12-03 本人「手をグーにしてください」）。
#     角度は、手の近くから描いて目で選び、指が手のひら・ほかの指にめりこまないところで止めたもの（根拠のある値ではない。値と決め方は sim/blender-ideal.sim.ts の FIST）
import json
import math
import os
import re
import sys

import numpy as np

_argv = sys.argv[sys.argv.index("--") + 1:]
_here = os.path.dirname(os.path.abspath(__file__))
_MARK = "# ==== 上体の差し込み口"


# ---- CMU の ASF/AMC（関節の角度）→ 骨の位置と向き（順運動学） ----
# 長さの単位：ASF の長さ × (1/0.45) × 2.54/100 で m（CMU の FAQ）。角度の回し方は ASF の決まり（回す順 X → Y → Z）。
# 中立（角度が全部 0）の体の向き：x 左・y 上・z 前
CMU_SCALE = (1.0 / 0.45) * 2.54 / 100.0


def _rx(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def _ry(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def _rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def _eul(ax, ay, az):
    return _rz(math.radians(az)) @ _ry(math.radians(ay)) @ _rx(math.radians(ax))


def read_asf(path):
    txt = open(path).read()
    bones = {}
    for blk in re.findall(r"begin(.*?)end", txt.split(":bonedata")[1].split(":hierarchy")[0], re.S):
        d = {"dof": []}
        for line in blk.strip().split("\n"):
            p = line.split()
            if not p:
                continue
            if p[0] == "name":
                d["name"] = p[1]
            elif p[0] == "direction":
                d["dir"] = np.array([float(x) for x in p[1:4]])
            elif p[0] == "length":
                d["len"] = float(p[1]) * CMU_SCALE
            elif p[0] == "axis":
                d["axis"] = [float(x) for x in p[1:4]]
            elif p[0] == "dof":
                d["dof"] = p[1:]
        bones[d["name"]] = d
    hier = {}
    for line in txt.split(":hierarchy")[1].split("\n"):
        p = line.split()
        if p and p[0] not in ("begin", "end"):
            for c in p[1:]:
                hier[c] = p[0]
    return bones, hier


def read_amc(path):
    frames = []
    for line in open(path):
        line = line.strip()
        if not line or line[0] in "#:":
            continue
        if line.isdigit():
            frames.append({})
            continue
        p = line.split()
        frames[-1][p[0]] = [float(x) for x in p[1:]]
    return frames


def cmu_fk(bones, hier, frames):
    order = []

    def add(n):
        for c, par in hier.items():
            if par == n:
                order.append(c)
                add(c)
    add("root")
    N_ = len(frames)
    pos = {n: np.zeros((N_, 3)) for n in ["root"] + order}  # 骨の先
    rot = {n: np.zeros((N_, 3, 3)) for n in ["root"] + order}
    C = {n: _eul(*bones[n]["axis"]) for n in order}
    for f, fr in enumerate(frames):
        r = fr["root"]
        pos["root"][f] = np.array(r[:3]) * CMU_SCALE
        rot["root"][f] = _eul(*r[3:6])
        for n in order:
            b = bones[n]
            vals = {"rx": 0.0, "ry": 0.0, "rz": 0.0}
            for k, v in zip(b["dof"], fr.get(n, [])):
                vals[k] = v
            G = rot[hier[n]][f] @ C[n] @ _eul(vals["rx"], vals["ry"], vals["rz"]) @ C[n].T
            rot[n][f] = G
            pos[n][f] = pos[hier[n]][f] + b["len"] * (G @ b["dir"])
    return pos, rot


# ---- 1周の割合（右の太ももが一番前＝0、左が一番前＝0.5） ----
def gait_phase(thR, thL, fps, half_min=0.2, half_max=0.6):
    # 太ももの前後の角度（鉛直から前へ +）の山を、左右交互・半周 half_min〜half_max 秒のものだけ拾い、その間を直線で割り振る。
    # 最初の山より前・最後の山より後は、半周の長さの真ん中で外へのばす
    w = max(3, int(0.04 * fps))
    N_ = len(thR)

    def peaks(a):
        hi = np.percentile(a, 60)
        return [i for i in range(w, N_ - w) if a[i] == a[i - w:i + w + 1].max() and a[i] > hi]
    anc = sorted([(i, 0.0) for i in peaks(thR)] + [(i, 0.5) for i in peaks(thL)])
    good = []
    for a in anc:
        if good:
            gap = a[0] - good[-1][0]
            if a[1] == good[-1][1]:
                th = thR if a[1] == 0.0 else thL
                if th[a[0]] > th[good[-1][0]] and gap < half_min * fps:
                    good[-1] = a
                continue
            if gap < half_min * fps:
                continue
        good.append(a)
    halves = [b[0] - a[0] for a, b in zip(good, good[1:]) if a[1] != b[1] and half_min * fps <= b[0] - a[0] <= half_max * fps]
    ph = np.full(N_, np.nan)
    for (i0, p0), (i1, p1) in zip(good, good[1:]):
        if p0 != p1 and half_min * fps <= i1 - i0 <= half_max * fps:
            ph[i0:i1 + 1] = (p0 + 0.5 * np.arange(i1 - i0 + 1) / (i1 - i0)) % 1.0
    info = {"anchors": len(good), "halfCycles": len(halves), "halfMedianS": float(np.median(halves) / fps) if halves else float("nan")}
    return ph, info, good, (float(np.median(halves)) if halves else None)


def fourier_fit(phase, values, H):
    # 1周の割合 phase（0〜1）での値を、H 本までの高調波でならす。values はコマ × 列
    X = [np.ones_like(phase)]
    for h in range(1, H + 1):
        X += [np.cos(2 * np.pi * h * phase), np.sin(2 * np.pi * h * phase)]
    X = np.stack(X, axis=1)
    coef, *_ = np.linalg.lstsq(X, values, rcond=None)
    return coef


def fourier_eval(coef, phase, H):
    X = [np.ones_like(phase)]
    for h in range(1, H + 1):
        X += [np.cos(2 * np.pi * h * phase), np.sin(2 * np.pi * h * phase)]
    return np.stack(X, axis=1) @ coef


def _rotvec(R):
    # 回転行列 → 回転のベクトル（軸 × 角、ラジアン）
    a = math.acos(max(-1.0, min(1.0, (np.trace(R) - 1) / 2)))
    if a < 1e-9:
        return np.zeros(3)
    v = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]) / (2 * math.sin(a))
    return v * a


def _exp(v):
    a = float(np.linalg.norm(v))
    if a < 1e-12:
        return np.eye(3)
    k = v / a
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def cmu_upper(cfg):
    # CMU の走りの記録から、1周の割合ごとの値（胸の座標＝x 前・y 左・z 上で見た、左右の上腕・前腕の向き、胸の向きの揺れ）を作る
    P = np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0.0]])  # CMU の体の座標（x 左・y 上・z 前）→ x 前・y 左・z 上
    ph_all, rows, used = [], [], []
    for t in cfg["trials"]:
        subj = t.split("_")[0]
        bones_c, hier_c = read_asf(os.path.join(cfg["cmuDir"], f"{subj}.asf"))
        fr = read_amc(os.path.join(cfg["cmuDir"], f"{t}.amc"))
        pos, rot = cmu_fk(bones_c, hier_c, fr)
        fps_c = 120.0
        vel = np.gradient(pos["root"], axis=0) * fps_c
        fwd = np.median(vel, axis=0)
        fwd[1] = 0
        fwd /= np.linalg.norm(fwd)
        up = np.array([0, 1.0, 0])
        W = np.stack([fwd, np.cross(up, fwd), up])  # CMU の世界 → 走る向きの座標（前・左・上）
        speed = float(np.median(vel @ fwd))
        A = np.einsum("ij,fjk,kl->fil", W, rot["thorax"], P.T)  # 胸の向き（胸の座標 → 走る向きの座標）

        def th_ang(sd):
            v = (pos[f"{sd}femur"] - pos[f"{sd}hipjoint"]) @ W.T
            return np.degrees(np.arctan2(v[:, 0], -v[:, 2]))
        ph, info, _, _ = gait_phase(th_ang("r"), th_ang("l"), fps_c)
        m = np.isfinite(ph)
        Am = A[m]
        U, _, Vt = np.linalg.svd(Am.mean(axis=0))
        Abar = U @ Vt
        dev = np.array([_rotvec(a @ Abar.T) for a in Am])  # 平均の向きからの揺れ（走る向きの座標の軸、ラジアン）
        row = [dev]
        for sd in "lr":
            ua = pos[f"{sd}humerus"] - pos[f"{sd}clavicle"]
            fa = pos[f"{sd}radius"] - pos[f"{sd}humerus"]
            # 胸の座標：A^T × 走る向きの座標
            to_th = lambda v: np.einsum("fji,fj->fi", A, v @ W.T)
            row += [to_th(ua)[m] / np.linalg.norm(ua[m], axis=1, keepdims=True), to_th(fa)[m] / np.linalg.norm(fa[m], axis=1, keepdims=True)]
        rows.append(np.concatenate(row, axis=1))
        ph_all.append(ph[m])
        used.append({"trial": t, "speedMs": speed, **info})
    ph = np.concatenate(ph_all)
    Y = np.concatenate(rows)  # 列：揺れ 3、左 上腕 3・前腕 3、右 上腕 3・前腕 3
    H = int(cfg.get("harmonics", 4))
    coef = fourier_fit(ph, Y, H)
    # 左右対称にする：右の半周ずれを左右の向き（y）を反転して左に重ねる。胸の揺れは、左右（前の軸まわり x）と上から見た回り（z）が半周で逆向き、前後（y）は同じ
    M = np.diag([1.0, -1.0, 1.0])
    g = np.linspace(0, 1, 200, endpoint=False)
    V = fourier_eval(coef, g, H)
    V2 = fourier_eval(coef, (g + 0.5) % 1.0, H)
    dev = (V[:, 0:3] * np.array([0.5, 0.5, 0.5]) + V2[:, 0:3] * np.array([-0.5, 0.5, -0.5]))
    uaL = V[:, 3:6] + V2[:, 9:12] @ M
    faL = V[:, 6:9] + V2[:, 12:15] @ M
    uaL /= np.linalg.norm(uaL, axis=1, keepdims=True)
    faL /= np.linalg.norm(faL, axis=1, keepdims=True)
    sym = np.concatenate([dev, uaL, faL], axis=1)
    coef_s = fourier_fit(g, sym, H)
    return coef_s, H, used


def ideal_upper(G):
    # body.py の名前の場所（G）で、上体の骨の姿勢 pose を作り直し、動かす骨 KEYED を足す
    job_, N_, J_, pose_, rest_, bones_ = G["job"], G["N"], G["J"], G["pose"], G["rest"], G["bones"]
    frame3, mat4, follow = G["frame3"], G["mat4"], G["follow"]
    cfg = job_["upper"]
    coef, H, used = cmu_upper(cfg)
    # 研究データの走りの1周の割合（太ももの角度は、骨盤の平均の向きの前で）
    Rm = G["R_mean"]
    fwd = Rm @ np.array([1.0, 0, 0])
    psi = math.atan2(fwd[1], fwd[0])  # 走る向き（上から見た角）
    Rpsi = _rz(psi)

    def th_ang(s):
        v = (J_[f"knee{s}"] - J_[f"hip{s}"]) @ Rpsi  # 走る向きの座標へ
        return np.degrees(np.arctan2(v[:, 0], -v[:, 2]))
    ph, pinfo, anchors, half = gait_phase(th_ang("R"), th_ang("L"), float(job_["fps"]))
    # 最初の山より前・最後の山より後：半周の長さの真ん中で外へのばす
    idx = np.where(np.isfinite(ph))[0]
    if half is None or len(idx) == 0:
        raise RuntimeError("研究データの走りで、1周の割合が決められません（太ももの山が見つからない）")
    f0, f1 = idx[0], idx[-1]
    ph[:f0] = (ph[f0] - (f0 - np.arange(f0)) * 0.5 / half) % 1.0
    ph[f1 + 1:] = (ph[f1] + (np.arange(f1 + 1, N_) - f1) * 0.5 / half) % 1.0
    V = fourier_eval(coef, ph, H)
    dev, uaL, faL = V[:, 0:3], V[:, 3:6], V[:, 6:9]
    Mlr = np.diag([1.0, -1.0, 1.0])
    V2 = fourier_eval(coef, (ph + 0.5) % 1.0, H)
    uaR, faR = V2[:, 3:6] @ Mlr, V2[:, 6:9] @ Mlr
    unit = lambda a: a / np.linalg.norm(a, axis=1, keepdims=True)
    # 肘：job の elbowMeanDeg があれば、肘の曲がりの1周の平均をその値にずらす（1周の中の変わり方は記録のまま）。上腕と前腕の作る面の中で前腕を回す
    elbow_shift = 0.0
    if cfg.get("elbowMeanDeg") is not None:
        phi = np.degrees(np.arccos(np.clip(np.sum(unit(uaL) * unit(faL), axis=1), -1, 1)))
        elbow_shift = float(cfg["elbowMeanDeg"]) - float(phi.mean())

        def bend(ua, fa):
            e1 = unit(ua)
            e2 = unit(fa - np.sum(fa * e1, axis=1, keepdims=True) * e1)
            p = np.arccos(np.clip(np.sum(e1 * unit(fa), axis=1), -1, 1)) + math.radians(elbow_shift)
            return np.cos(p)[:, None] * e1 + np.sin(p)[:, None] * e2
        faL, faR = bend(uaL, faL), bend(uaR, faR)
    D = np.array([_exp(v) for v in dev])  # 胸の揺れ（走る向きの座標の軸）

    # 胸の向き R_chest(f) = Rψ · D(f) · Ry(θ)（立った形の体の座標 → 世界）。θ は、股関節の真ん中 → 肩の真ん中の線の平均の前傾が leanDeg になるよう決める
    sp2_rest = rest_["spine_02"]
    sp2_head = follow("spine_02", "spine_01")[:, :3, 3]
    sh_rest = (np.array(bones_["upperarm_l"].head_local) + np.array(bones_["upperarm_r"].head_local)) / 2
    hip_mid = (G["T_pel"] @ np.append(G["h_r"], 1.0))[:, :3]

    def chest(theta):
        return np.einsum("ij,fjk,kl->fil", Rpsi, D, _ry(theta))

    def lean_of(theta):
        Rc = chest(theta)
        sh = sp2_head + np.einsum("fij,j->fi", Rc, sh_rest - sp2_rest[:3, 3])
        v = (sh - hip_mid) @ Rpsi
        return float(np.degrees(np.arctan2(v[:, 0], v[:, 2])).mean())
    target = float(cfg.get("leanDeg", 5.7))
    th0, th1 = 0.0, math.radians(5)
    l0, l1 = lean_of(th0), lean_of(th1)
    if abs(l1 - l0) < 1e-6:
        raise RuntimeError(f"胸を傾けても上体の前傾が変わりません（{l0}・{l1}）")
    for _ in range(6):
        if abs(target - l1) < 1e-4 or abs(l1 - l0) < 1e-9:
            break
        th2 = th1 + (target - l1) * (th1 - th0) / (l1 - l0)
        th0, l0, th1, l1 = th1, l1, th2, lean_of(th2)
    Rc = chest(th1)
    pose_["spine_02"] = mat4(np.einsum("fij,jk->fik", Rc, sp2_rest[:3, :3]), sp2_head)
    pose_["spine_03"] = follow("spine_03", "spine_02")
    # 首・頭：頭は走る向きと立った形の頭の向きのまま、首は胸と頭の真ん中
    from mathutils import Matrix as _M
    nk_head = follow("neck_01", "spine_03")
    Rn_chest = nk_head[:, :3, :3]
    Rn_still = Rpsi @ rest_["neck_01"][:3, :3]
    qs = _M(Rn_still.tolist()).to_quaternion()
    Rn = np.array([np.array(_M(Rn_chest[f].tolist()).to_quaternion().slerp(qs, 0.5).to_matrix()) for f in range(N_)])
    pose_["neck_01"] = mat4(Rn, nk_head[:, :3, 3])
    L_neck = float(np.linalg.norm(np.array(bones_["neck_01"].tail_local) - rest_["neck_01"][:3, 3]))
    hd_pos = pose_["neck_01"][:, :3, 3] + pose_["neck_01"][:, :3, 1] * L_neck
    pose_["head"] = mat4(np.broadcast_to(Rpsi @ rest_["head"][:3, :3], (N_, 3, 3)), hd_pos)
    # 腕：胸の座標の上腕・前腕の向きを世界へ。ねじれは肘の曲がる軸（前腕 × 上腕）を、立った形の肘の軸に合わせる
    arm_info = {}
    for b, ua_t, fa_t in (("l", uaL, faL), ("r", uaR, faR)):
        pose_[f"clavicle_{b}"] = follow(f"clavicle_{b}", "spine_03")
        ua_w = unit(np.einsum("fij,fj->fi", Rc, unit(ua_t)))
        fa_w = unit(np.einsum("fij,fj->fi", Rc, unit(fa_t)))
        hinge = unit(np.cross(fa_w, ua_w))
        ua_r = np.array(bones_[f"upperarm_{b}"].tail_local) - rest_[f"upperarm_{b}"][:3, 3]
        fa_r = np.array(bones_[f"lowerarm_{b}"].tail_local) - rest_[f"lowerarm_{b}"][:3, 3]
        hinge_r = np.cross(fa_r, ua_r)
        head_ua = follow(f"upperarm_{b}", f"clavicle_{b}")[:, :3, 3]
        for name, d, u_rest in ((f"upperarm_{b}", ua_w, ua_r), (f"lowerarm_{b}", fa_w, fa_r)):
            F_rest = frame3(u_rest[None, :], hinge_r[None, :])[0]
            A = frame3(d, hinge) @ F_rest.T
            if name.startswith("upper"):
                head = head_ua
            else:
                up = pose_[f"upperarm_{b}"]
                head = up[:, :3, 3] + up[:, :3, 1] * float(np.linalg.norm(ua_r))
            pose_[name] = mat4(A @ rest_[name][:3, :3], head)
        # 確かめ：胸の座標で、上腕の前後（鉛直下から前へ +）と肘の曲がり（0 でまっすぐ）
        flex = np.degrees(np.arctan2(ua_t[:, 0], -ua_t[:, 2]))
        elb = np.degrees(np.arccos(np.clip(np.sum(unit(ua_t) * unit(fa_t), axis=1), -1, 1)))
        arm_info[b] = {"flexMinDeg": float(flex.min()), "flexMaxDeg": float(flex.max()), "elbowFlexMinDeg": float(elb.min()), "elbowFlexMaxDeg": float(elb.max()), "elbowFlexMeanDeg": float(elb.mean())}
    keyed = G["KEYED"]
    for n in ("neck_01", "head"):
        if n not in keyed:
            keyed.append(n)
    # 手：job の fist があれば、指を曲げて軽く握る（どのコマも同じ形）。値は骨ごとの立った形からの回り（度、骨の座標の X・Y・Z、Blender の XYZ の回し方）。
    #   MPFB の指の骨は X まわりの + で手のひらの側へ曲がる（描いて確かめた）。右手は左手の鏡なので、Y・Z の向きを逆にする
    fist = cfg.get("fist")
    if fist:
        from mathutils import Euler as _E
        for b in "lr":
            pose_[f"hand_{b}"] = follow(f"hand_{b}", f"lowerarm_{b}")
            for fn in ("thumb", "index", "middle", "ring", "pinky"):
                for j in (1, 2, 3):
                    name = f"{fn}_0{j}_{b}"
                    a = list(fist[fn][j - 1])
                    if b == "r":
                        a = [a[0], -a[1], -a[2]]
                    R = np.eye(4)
                    R[:3, :3] = np.array(_E([math.radians(v) for v in a], "XYZ").to_matrix())
                    pose_[name] = follow(name, bones_[name].parent.name) @ R
                    if name not in keyed:
                        keyed.append(name)
    tw = np.degrees(dev)
    G["UPPER_INFO"] = {"cmu": used, "harmonics": H, "elbowShiftDeg": elbow_shift, "phase": pinfo, "leanTargetDeg": target, "leanDeg": lean_of(th1), "chestTiltDeg": math.degrees(th1),
                       "headingDeg": math.degrees(psi), "chestSwayRangeDeg": {"roll": float(np.ptp(tw[:, 0])), "pitch": float(np.ptp(tw[:, 1])), "yaw": float(np.ptp(tw[:, 2]))},
                       "arms": arm_info}


# ---- body.py を、差し込み口だけ差し替えて動かす ----
_src = open(os.path.join(_here, "body.py")).read()
_lines = _src.split("\n")
_hits = [i for i, l in enumerate(_lines) if l.startswith(_MARK)]
if len(_hits) != 1:
    raise RuntimeError(f"body.py に「上体の差し込み口」の行が1つではありません（{len(_hits)}）")
_lines[_hits[0]] = "__ideal_upper__(globals())"
_G = {"__name__": "__main__", "__ideal_upper__": ideal_upper}
exec(compile("\n".join(_lines), os.path.join(_here, "body.py"), "exec"), _G)
# body.py の書き出し（.json）に、上体の作り方の値を足す
_meta_path = _argv[1] + ".json"
_meta = json.load(open(_meta_path))
_meta["upper"] = _G.get("UPPER_INFO")
json.dump(_meta, open(_meta_path, "w"), ensure_ascii=False, indent=1)
# 格子の点（job の gridSide があるとき）：body_grid.py の、body.py を動かす行を飛ばして、同じ名前の場所で続ける
if _G["job"].get("gridSide") or _G["job"].get("grid"):
    _gsrc = open(os.path.join(_here, "body_grid.py")).read()
    _gl = _gsrc.split("\n")
    _ex = [i for i, l in enumerate(_gl) if l.startswith("exec(compile(open(os.path.join(_here, \"body.py\"))")]
    if len(_ex) != 1:
        raise RuntimeError("body_grid.py の、body.py を動かす行が見つかりません")
    _gl[_ex[0]] = "pass"
    _G["__file__"] = os.path.join(_here, "body_grid.py")
    exec(compile("\n".join(_gl), os.path.join(_here, "body_grid.py"), "exec"), _G)
print("IDEAL_OK", json.dumps(_G.get("UPPER_INFO", {}).get("arms", {})))
