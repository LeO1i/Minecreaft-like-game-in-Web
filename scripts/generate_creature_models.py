"""Generate detailed low-poly articulated voxel creature AND 3D tool meshes in Blender 5.3+
and export them to:
  - assets/models/creatures.json
  - assets/models/creatures.blend
  - js/creatures-data.js (for synchronous loading on both file:// and http://)

Run with a single headless Blender process:
  blender --background --python scripts/generate_creature_models.py
"""
import json
import math
import os
import bpy
import bmesh

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)
JSON_PATH = os.path.join(OUT_DIR, "creatures.json")
BLEND_PATH = os.path.join(OUT_DIR, "creatures.blend")
JS_DATA_PATH = os.path.join(ROOT, "js", "creatures-data.js")

bpy.ops.wm.read_factory_settings(use_empty=True)


def face_shade(normal):
    nx, ny, nz = normal.x, normal.y, normal.z
    if ny > 0.5:
        return 1.0
    if ny < -0.5:
        return 0.58
    if abs(nx) > abs(nz):
        return 0.79
    return 0.89


def add_box_part(collection, name, center, size, color_hex, anim="none", pivot=None, phase=0.0, rot_deg=(0, 0, 0)):
    """Create a box mesh in Blender with optional Euler rotation (degrees) around its center."""
    cx, cy, cz = center
    sx, sy, sz = size
    rx, ry, rz = [math.radians(a) for a in rot_deg]
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    cx_r, sx_r = math.cos(rx), math.sin(rx)
    cy_r, sy_r = math.cos(ry), math.sin(ry)
    cz_r, sz_r = math.cos(rz), math.sin(rz)
    for v in bm.verts:
        x, y, z = v.co.x * sx, v.co.y * sy, v.co.z * sz
        if rx:
            y, z = y * cx_r - z * sx_r, y * sx_r + z * cx_r
        if ry:
            x, z = x * cy_r + z * sy_r, -x * sy_r + z * cy_r
        if rz:
            x, y = x * cz_r - y * sz_r, x * sz_r + y * cz_r
        v.co.x = cx + x
        v.co.y = cy + y
        v.co.z = cz + z
    bm.faces.ensure_lookup_table()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj["color"] = color_hex
    obj["anim"] = anim
    obj["pivot"] = list(pivot) if pivot else [cx, cy, cz]
    obj["phase"] = float(phase)
    return obj


def export_collection(collection):
    parts = []
    for obj in collection.objects:
        mesh = obj.data
        quads = []
        for poly in mesh.polygons:
            verts = [mesh.vertices[i].co for i in poly.vertices]
            if len(verts) != 4:
                continue
            e1 = verts[1] - verts[0]
            e2 = verts[2] - verts[0]
            n = e1.cross(e2)
            if n.length > 1e-6:
                n.normalize()
            quads.append({
                "v": [[round(v.x, 4), round(v.y, 4), round(v.z, 4)] for v in verts],
                "s": round(face_shade(n), 3),
            })
        parts.append({
            "name": obj.name,
            "color": obj["color"],
            "anim": obj["anim"],
            "pivot": [round(float(x), 4) for x in obj["pivot"]],
            "phase": round(float(obj["phase"]), 4),
            "quads": quads,
        })
    return parts


def build_creatures():
    creatures = {}

    # 1. Cow (detailed horns, ears, nostrils, spots, udder, tail, hooves)
    col = bpy.data.collections.new("cow")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "cow_body", (0, 0.54, 0), (0.56, 0.46, 0.88), "#6b3e28")
    add_box_part(col, "cow_back_patch", (0.04, 0.775, 0.08), (0.34, 0.02, 0.42), "#f7f3eb")
    add_box_part(col, "cow_spot_l", (-0.285, 0.58, 0.08), (0.02, 0.28, 0.38), "#f7f3eb")
    add_box_part(col, "cow_spot_r", (0.285, 0.52, -0.10), (0.02, 0.24, 0.32), "#f7f3eb")
    add_box_part(col, "cow_udder", (0, 0.29, 0.16), (0.24, 0.08, 0.22), "#ebb3bd")
    add_box_part(col, "cow_tail", (0, 0.52, 0.47), (0.05, 0.28, 0.05), "#4a2c1d", "tail", (0, 0.64, 0.44))
    add_box_part(col, "cow_head", (0, 0.78, -0.49), (0.40, 0.38, 0.38), "#6b3e28")
    add_box_part(col, "cow_blaze", (0, 0.82, -0.685), (0.14, 0.20, 0.02), "#f7f3eb")
    add_box_part(col, "cow_snout", (0, 0.67, -0.71), (0.30, 0.16, 0.11), "#d7b4a0")
    add_box_part(col, "cow_nostril_l", (-0.08, 0.68, -0.768), (0.04, 0.04, 0.015), "#4d362c")
    add_box_part(col, "cow_nostril_r", (0.08, 0.68, -0.768), (0.04, 0.04, 0.015), "#4d362c")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"cow_ear_{sn}", (sx * 0.24, 0.86, -0.44), (0.12, 0.07, 0.09), "#583220", rot_deg=(0, 0, sx * -15))
        add_box_part(col, f"cow_horn_{sn}", (sx * 0.22, 0.99, -0.46), (0.06, 0.14, 0.06), "#dcd5c8", rot_deg=(0, 0, sx * -18))
        add_box_part(col, f"cow_eye_w_{sn}", (sx * 0.13, 0.83, -0.685), (0.07, 0.055, 0.015), "#ffffff")
        add_box_part(col, f"cow_eye_{sn}", (sx * 0.12, 0.83, -0.692), (0.04, 0.045, 0.015), "#181613")
        for sz, en, anim in [(-0.29, "f", "limb_l" if sx < 0 else "limb_r"), (0.29, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"cow_leg_{en}_{sn}", (sx * 0.17, 0.18, sz), (0.13, 0.28, 0.13), "#5c3624", anim, (sx * 0.17, 0.32, sz))
            add_box_part(col, f"cow_hoof_{en}_{sn}", (sx * 0.17, 0.03, sz), (0.135, 0.06, 0.135), "#2e2520", anim, (sx * 0.17, 0.32, sz))
    creatures["cow"] = export_collection(col)

    # 2. Pig (snout + nostrils, floppy ears, curly tail, hooves)
    col = bpy.data.collections.new("pig")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "pig_body", (0, 0.50, 0), (0.56, 0.44, 0.84), "#f096a2")
    add_box_part(col, "pig_belly", (0, 0.29, 0), (0.48, 0.05, 0.72), "#e28290")
    add_box_part(col, "pig_tail", (0, 0.56, 0.45), (0.07, 0.08, 0.08), "#df7988", "tail", (0, 0.56, 0.42))
    add_box_part(col, "pig_head", (0, 0.68, -0.46), (0.42, 0.40, 0.40), "#f096a2")
    add_box_part(col, "pig_snout", (0, 0.59, -0.69), (0.24, 0.15, 0.10), "#de7b8b")
    add_box_part(col, "pig_nostril_l", (-0.06, 0.59, -0.745), (0.04, 0.05, 0.015), "#8c3d4b")
    add_box_part(col, "pig_nostril_r", (0.06, 0.59, -0.745), (0.04, 0.05, 0.015), "#8c3d4b")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"pig_ear_{sn}", (sx * 0.22, 0.84, -0.42), (0.08, 0.10, 0.10), "#e5818f", rot_deg=(0, 0, sx * -20))
        add_box_part(col, f"pig_eye_w_{sn}", (sx * 0.14, 0.74, -0.664), (0.075, 0.055, 0.015), "#ffffff")
        add_box_part(col, f"pig_eye_{sn}", (sx * 0.15, 0.74, -0.672), (0.04, 0.045, 0.015), "#181613")
        for sz, en, anim in [(-0.27, "f", "limb_l" if sx < 0 else "limb_r"), (0.27, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"pig_leg_{en}_{sn}", (sx * 0.17, 0.16, sz), (0.14, 0.26, 0.14), "#ea8896", anim, (sx * 0.17, 0.30, sz))
            add_box_part(col, f"pig_hoof_{en}_{sn}", (sx * 0.17, 0.03, sz), (0.145, 0.06, 0.145), "#b5606e", anim, (sx * 0.17, 0.30, sz))
    creatures["pig"] = export_collection(col)

    # 3. Chicken (crest, sculpted beak, wattle, tail feathers, webbed feet)
    col = bpy.data.collections.new("chicken")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "chk_body", (0, 0.48, 0.02), (0.44, 0.36, 0.62), "#fffaf0")
    add_box_part(col, "chk_tail", (0, 0.60, 0.36), (0.24, 0.18, 0.14), "#f0e6d2", rot_deg=(-25, 0, 0))
    add_box_part(col, "chk_wing_l", (-0.25, 0.49, 0.02), (0.08, 0.25, 0.48), "#eadfc4", "wing_l", (-0.22, 0.60, 0.02))
    add_box_part(col, "chk_wing_r", (0.25, 0.49, 0.02), (0.08, 0.25, 0.48), "#eadfc4", "wing_r", (0.22, 0.60, 0.02))
    add_box_part(col, "chk_head", (0, 0.76, -0.30), (0.28, 0.30, 0.28), "#fffaf0")
    add_box_part(col, "chk_comb", (0, 0.94, -0.30), (0.06, 0.10, 0.18), "#de3333")
    add_box_part(col, "chk_beak_top", (0, 0.75, -0.49), (0.16, 0.06, 0.16), "#f7b82d")
    add_box_part(col, "chk_beak_bot", (0, 0.70, -0.47), (0.13, 0.04, 0.12), "#e09c1e")
    add_box_part(col, "chk_wattle", (0, 0.63, -0.45), (0.09, 0.11, 0.07), "#de3333")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"chk_eye_{sn}", (sx * 0.09, 0.81, -0.445), (0.05, 0.05, 0.02), "#181613")
        add_box_part(col, f"chk_leg_{sn}", (sx * 0.11, 0.16, 0), (0.055, 0.28, 0.055), "#f7b82d", f"limb_{sn}", (sx * 0.11, 0.30, 0))
        add_box_part(col, f"chk_foot_{sn}", (sx * 0.11, 0.02, -0.04), (0.12, 0.04, 0.15), "#e09c1e", f"limb_{sn}", (sx * 0.11, 0.30, 0))
    creatures["chicken"] = export_collection(col)

    # 4. Sheep (fluffy layered wool coat, ears, pink nose, wool cuffs)
    col = bpy.data.collections.new("sheep")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "shp_wool", (0, 0.54, 0), (0.64, 0.52, 0.90), "#f5f0e6")
    add_box_part(col, "shp_wool_top", (0, 0.81, 0), (0.54, 0.06, 0.78), "#fffaf2")
    add_box_part(col, "shp_tail", (0, 0.56, 0.48), (0.16, 0.16, 0.10), "#ebe3d5")
    add_box_part(col, "shp_head", (0, 0.75, -0.49), (0.34, 0.34, 0.36), "#63534b")
    add_box_part(col, "shp_crown", (0, 0.92, -0.45), (0.38, 0.12, 0.36), "#f5f0e6")
    add_box_part(col, "shp_nose", (0, 0.65, -0.675), (0.16, 0.09, 0.03), "#e2a2ab")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"shp_ear_{sn}", (sx * 0.20, 0.80, -0.46), (0.10, 0.07, 0.08), "#53453f", rot_deg=(0, 0, sx * -20))
        add_box_part(col, f"shp_eye_w_{sn}", (sx * 0.11, 0.79, -0.674), (0.07, 0.05, 0.015), "#ffffff")
        add_box_part(col, f"shp_eye_{sn}", (sx * 0.11, 0.79, -0.682), (0.04, 0.045, 0.015), "#181613")
        for sz, en, anim in [(-0.27, "f", "limb_l" if sx < 0 else "limb_r"), (0.27, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"shp_cuff_{en}_{sn}", (sx * 0.17, 0.27, sz), (0.15, 0.12, 0.15), "#f5f0e6", anim, (sx * 0.17, 0.32, sz))
            add_box_part(col, f"shp_leg_{en}_{sn}", (sx * 0.17, 0.12, sz), (0.12, 0.24, 0.12), "#695850", anim, (sx * 0.17, 0.32, sz))
    creatures["sheep"] = export_collection(col)

    # 5. Zombie (brow ridge, deep eyes, torn tunic, belt, boots)
    col = bpy.data.collections.new("zombie")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "zmb_head", (0, 0.855, 0), (0.30, 0.29, 0.30), "#6a994d")
    add_box_part(col, "zmb_hair", (0, 0.995, 0.02), (0.31, 0.05, 0.31), "#486b35")
    add_box_part(col, "zmb_brow", (0, 0.91, -0.155), (0.24, 0.04, 0.025), "#547c3c")
    add_box_part(col, "zmb_eye_l", (-0.075, 0.86, -0.155), (0.06, 0.04, 0.02), "#181613")
    add_box_part(col, "zmb_eye_r", (0.075, 0.86, -0.155), (0.06, 0.04, 0.02), "#181613")
    add_box_part(col, "zmb_mouth", (0, 0.77, -0.155), (0.12, 0.04, 0.02), "#3b592b")
    add_box_part(col, "zmb_torso", (0, 0.54, 0), (0.29, 0.34, 0.16), "#228d90")
    add_box_part(col, "zmb_tear", (0.05, 0.46, -0.083), (0.10, 0.10, 0.015), "#6a994d")
    add_box_part(col, "zmb_belt", (0, 0.37, 0), (0.30, 0.05, 0.17), "#3b2c22")
    for sx, sn, anim_a, anim_l in [(-1, "l", "limb_l", "limb_r"), (1, "r", "limb_r", "limb_l")]:
        add_box_part(col, f"zmb_sleeve_{sn}", (sx * 0.20, 0.62, -0.04), (0.12, 0.12, 0.16), "#228d90", anim_a, (sx * 0.20, 0.64, 0))
        add_box_part(col, f"zmb_arm_{sn}", (sx * 0.20, 0.62, -0.22), (0.105, 0.105, 0.28), "#6a994d", anim_a, (sx * 0.20, 0.64, 0))
        add_box_part(col, f"zmb_leg_{sn}", (sx * 0.08, 0.20, 0), (0.12, 0.30, 0.12), "#374d94", anim_l, (sx * 0.08, 0.36, 0))
        add_box_part(col, f"zmb_boot_{sn}", (sx * 0.08, 0.04, -0.01), (0.125, 0.08, 0.14), "#36363d", anim_l, (sx * 0.08, 0.36, 0))
    creatures["zombie"] = export_collection(col)

    # 6. Skeleton (skull, jaw, ribcage slats, spine, pelvis, quiver, curved bow)
    col = bpy.data.collections.new("skeleton")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "skl_head", (0, 0.86, 0), (0.28, 0.27, 0.28), "#eee8d7")
    add_box_part(col, "skl_eye_l", (-0.07, 0.87, -0.145), (0.065, 0.05, 0.02), "#181613")
    add_box_part(col, "skl_eye_r", (0.07, 0.87, -0.145), (0.065, 0.05, 0.02), "#181613")
    add_box_part(col, "skl_nose", (0, 0.81, -0.145), (0.04, 0.04, 0.02), "#2a2622")
    add_box_part(col, "skl_jaw", (0, 0.75, -0.145), (0.18, 0.035, 0.02), "#545049")
    add_box_part(col, "skl_spine", (0, 0.54, 0.02), (0.06, 0.36, 0.06), "#d8d1c0")
    for i, ry in enumerate([0.65, 0.57, 0.49]):
        add_box_part(col, f"skl_rib_{i}", (0, ry, -0.01), (0.26, 0.045, 0.13), "#eee8d7")
    add_box_part(col, "skl_pelvis", (0, 0.38, 0), (0.24, 0.06, 0.11), "#d8d1c0")
    add_box_part(col, "skl_quiver", (-0.06, 0.58, 0.11), (0.10, 0.24, 0.07), "#7a4d2b", rot_deg=(0, 0, 18))
    add_box_part(col, "skl_arm_l", (-0.18, 0.63, -0.16), (0.06, 0.06, 0.42), "#eee8d7", "limb_l", (-0.18, 0.64, 0))
    add_box_part(col, "skl_arm_r", (0.18, 0.63, -0.16), (0.06, 0.06, 0.42), "#eee8d7", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_bow_mid", (0.18, 0.63, -0.39), (0.04, 0.16, 0.05), "#8c4d24", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_bow_top", (0.18, 0.76, -0.34), (0.035, 0.14, 0.045), "#a86234", "limb_r", (0.18, 0.64, 0), rot_deg=(-28, 0, 0))
    add_box_part(col, "skl_bow_bot", (0.18, 0.50, -0.34), (0.035, 0.14, 0.045), "#a86234", "limb_r", (0.18, 0.64, 0), rot_deg=(28, 0, 0))
    add_box_part(col, "skl_bow_str", (0.18, 0.63, -0.29), (0.015, 0.36, 0.015), "#d8d8d8", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_leg_l", (-0.08, 0.18, 0), (0.06, 0.36, 0.06), "#eee8d7", "limb_r", (-0.08, 0.36, 0))
    add_box_part(col, "skl_leg_r", (0.08, 0.18, 0), (0.06, 0.36, 0.06), "#eee8d7", "limb_l", (0.08, 0.36, 0))
    creatures["skeleton"] = export_collection(col)

    # 7. Spider (striped abdomen, thorax, mandibles, 6 glowing red eyes, jointed legs)
    col = bpy.data.collections.new("spider")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "spd_abdomen", (0, 0.50, 0.28), (0.80, 0.52, 0.82), "#26212e")
    add_box_part(col, "spd_stripe_1", (0, 0.765, 0.18), (0.58, 0.02, 0.12), "#472c3d")
    add_box_part(col, "spd_stripe_2", (0, 0.765, 0.42), (0.48, 0.02, 0.12), "#472c3d")
    add_box_part(col, "spd_thorax", (0, 0.45, -0.14), (0.48, 0.34, 0.26), "#1d1824")
    add_box_part(col, "spd_head", (0, 0.44, -0.42), (0.58, 0.42, 0.46), "#211c29")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"spd_fang_{sn}", (sx * 0.11, 0.30, -0.68), (0.09, 0.13, 0.10), "#141019")
        add_box_part(col, f"spd_eye_m_{sn}", (sx * 0.12, 0.50, -0.655), (0.10, 0.08, 0.025), "#ff1936")
        add_box_part(col, f"spd_eye_s_{sn}", (sx * 0.23, 0.54, -0.64), (0.06, 0.06, 0.025), "#d9162e")
        add_box_part(col, f"spd_eye_b_{sn}", (sx * 0.18, 0.42, -0.65), (0.055, 0.05, 0.025), "#ff3b52")
        for i in range(4):
            lz = i * 0.29 - 0.46
            anim = "limb_l" if (i % 2 == 0) == (sx < 0) else "limb_r"
            add_box_part(col, f"spd_leg_up_{sn}_{i}", (sx * 0.52, 0.42, lz), (0.52, 0.09, 0.09), "#2c2636", anim, (sx * 0.24, 0.38, lz), rot_deg=(0, 0, sx * 22))
            add_box_part(col, f"spd_leg_dn_{sn}_{i}", (sx * 0.80, 0.20, lz), (0.09, 0.42, 0.09), "#1b1721", anim, (sx * 0.24, 0.38, lz), rot_deg=(0, 0, sx * -10))
    creatures["spider"] = export_collection(col)

    # 8. Creeper (mottled multi-tone camo, deep-set iconic face, 4 splayed feet)
    col = bpy.data.collections.new("creeper")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "crp_torso", (0, 0.45, 0), (0.42, 0.46, 0.30), "#3ea642")
    add_box_part(col, "crp_patch_1", (-0.12, 0.52, -0.155), (0.14, 0.14, 0.015), "#2d8231")
    add_box_part(col, "crp_patch_2", (0.10, 0.36, -0.155), (0.16, 0.14, 0.015), "#54bd58")
    add_box_part(col, "crp_head", (0, 0.83, 0), (0.42, 0.34, 0.40), "#48b54c")
    add_box_part(col, "crp_crown", (0.08, 1.005, 0.04), (0.20, 0.015, 0.20), "#318a35")
    add_box_part(col, "crp_eye_l", (-0.095, 0.87, -0.205), (0.09, 0.085, 0.02), "#141614")
    add_box_part(col, "crp_eye_r", (0.095, 0.87, -0.205), (0.09, 0.085, 0.02), "#141614")
    add_box_part(col, "crp_nose", (0, 0.80, -0.205), (0.09, 0.07, 0.02), "#141614")
    add_box_part(col, "crp_frown_l", (-0.07, 0.74, -0.205), (0.06, 0.09, 0.02), "#141614")
    add_box_part(col, "crp_frown_r", (0.07, 0.74, -0.205), (0.06, 0.09, 0.02), "#141614")
    for sx, sn in [(-1, "l"), (1, "r")]:
        for sz, en, anim in [(-0.17, "f", "limb_l" if sx < 0 else "limb_r"), (0.17, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"crp_leg_{en}_{sn}", (sx * 0.13, 0.12, sz), (0.15, 0.24, 0.15), "#39963d", anim, (sx * 0.13, 0.24, sz))
            add_box_part(col, f"crp_claw_{en}_{sn}", (sx * 0.13, 0.02, sz), (0.155, 0.045, 0.155), "#266e29", anim, (sx * 0.13, 0.24, sz))
    creatures["creeper"] = export_collection(col)

    # 9. Blaze (glowing helmeted core, ember crown, 2 orbiting rod tiers)
    col = bpy.data.collections.new("blaze")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "blaze_head", (0, 0.78, 0), (0.28, 0.28, 0.28), "#f5b82e", "bob")
    add_box_part(col, "blaze_crown", (0, 0.94, 0), (0.22, 0.06, 0.22), "#ff6a00", "bob")
    add_box_part(col, "blaze_visor", (0, 0.79, -0.142), (0.24, 0.08, 0.015), "#80300a", "bob")
    add_box_part(col, "blaze_eye_l", (-0.07, 0.79, -0.152), (0.06, 0.05, 0.015), "#fff8c8", "bob")
    add_box_part(col, "blaze_eye_r", (0.07, 0.79, -0.152), (0.06, 0.05, 0.015), "#fff8c8", "bob")
    add_box_part(col, "blaze_core", (0, 0.45, 0), (0.13, 0.36, 0.13), "#d95b16", "bob")
    add_box_part(col, "blaze_smoke", (0, 0.34, 0), (0.18, 0.14, 0.18), "#473b35", "bob")
    for i in range(4):
        ang = i * math.pi * 0.5
        rx, rz = math.cos(ang) * 0.29, math.sin(ang) * 0.29
        add_box_part(col, f"blaze_rod_hi_{i}", (rx, 0.62, rz), (0.06, 0.28, 0.06), "#ffd43b", "orbit", (0, 0.62, 0), ang)
    for i in range(4):
        ang = i * math.pi * 0.5 + math.pi * 0.25
        rx, rz = math.cos(ang) * 0.21, math.sin(ang) * 0.21
        add_box_part(col, f"blaze_rod_lo_{i}", (rx, 0.28, rz), (0.055, 0.24, 0.055), "#ff6a00", "orbit_rev", (0, 0.28, 0), ang)
    creatures["blaze"] = export_collection(col)

    # 10. Ghast (ridged ghostly cube, weeping tear streaks, glowing red-rimmed eyes, 9 tapered tentacles)
    col = bpy.data.collections.new("ghast")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "ghast_body", (0, 0.68, 0), (0.76, 0.64, 0.76), "#efece7", "bob")
    add_box_part(col, "ghast_top", (0, 1.01, 0), (0.68, 0.04, 0.68), "#e0dcd6", "bob")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"ghast_tear_{sn}", (sx * 0.19, 0.62, -0.382), (0.06, 0.20, 0.015), "#c9c4be", "bob")
        add_box_part(col, f"ghast_eye_{sn}", (sx * 0.19, 0.73, -0.386), (0.14, 0.065, 0.02), "#2a262a", "bob")
        add_box_part(col, f"ghast_glow_{sn}", (sx * 0.19, 0.73, -0.394), (0.06, 0.03, 0.015), "#d93636", "bob")
    add_box_part(col, "ghast_mouth", (0, 0.54, -0.386), (0.16, 0.14, 0.02), "#8c2b32", "bob")
    add_box_part(col, "ghast_mouth_in", (0, 0.54, -0.394), (0.10, 0.08, 0.015), "#4a1218", "bob")
    for idx, (tx, tz) in enumerate([
        (-0.24, -0.22), (0.0, -0.24), (0.24, -0.22),
        (-0.26, 0.0), (0.0, 0.0), (0.26, 0.0),
        (-0.22, 0.24), (0.0, 0.22), (0.22, 0.24),
    ]):
        length = 0.34 + (idx % 3) * 0.05
        add_box_part(col, f"ghast_tent_{idx}", (tx, 0.36 - length * 0.5, tz), (0.075, length, 0.075), "#d7d2cc", "tentacle", (tx, 0.36, tz), idx * 0.7)
    creatures["ghast"] = export_collection(col)

    # 11. Zombified Piglin (tusks, skull exposure, loincloth, bracers, detailed golden broadsword)
    col = bpy.data.collections.new("zombified_piglin")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "zp_head", (0, 0.85, 0), (0.28, 0.26, 0.28), "#e39aa5")
    add_box_part(col, "zp_rot", (0.08, 0.87, -0.01), (0.14, 0.18, 0.29), "#6a994d")
    add_box_part(col, "zp_skull", (0.09, 0.90, -0.03), (0.10, 0.10, 0.295), "#dfd8c8")
    add_box_part(col, "zp_snout", (0, 0.80, -0.155), (0.14, 0.09, 0.04), "#cf7a89")
    add_box_part(col, "zp_tusk_l", (-0.06, 0.77, -0.175), (0.03, 0.05, 0.03), "#fff8e8")
    add_box_part(col, "zp_tusk_r", (0.06, 0.77, -0.175), (0.03, 0.05, 0.03), "#fff8e8")
    add_box_part(col, "zp_ear_l", (-0.17, 0.85, 0), (0.05, 0.12, 0.09), "#e39aa5", rot_deg=(0, 0, -18))
    add_box_part(col, "zp_ear_r", (0.17, 0.85, 0), (0.05, 0.12, 0.09), "#6a994d", rot_deg=(0, 0, 18))
    add_box_part(col, "zp_eye_l", (-0.07, 0.88, -0.146), (0.05, 0.04, 0.02), "#181613")
    add_box_part(col, "zp_eye_r", (0.07, 0.88, -0.146), (0.05, 0.04, 0.02), "#ff3333")
    add_box_part(col, "zp_torso", (0, 0.54, 0), (0.28, 0.36, 0.16), "#7c5840")
    add_box_part(col, "zp_belt", (0, 0.38, 0), (0.29, 0.06, 0.17), "#4a3325")
    add_box_part(col, "zp_arm_l", (-0.20, 0.58, -0.12), (0.11, 0.11, 0.36), "#e39aa5", "limb_l", (-0.20, 0.64, 0))
    add_box_part(col, "zp_arm_r", (0.20, 0.58, -0.12), (0.11, 0.11, 0.36), "#6a994d", "limb_r", (0.20, 0.64, 0))
    add_box_part(col, "zp_guard", (0.20, 0.60, -0.30), (0.13, 0.05, 0.04), "#c98f16", "limb_r", (0.20, 0.64, 0))
    add_box_part(col, "zp_sword", (0.20, 0.62, -0.48), (0.04, 0.065, 0.34), "#ffd43b", "limb_r", (0.20, 0.64, 0))
    add_box_part(col, "zp_leg_l", (-0.08, 0.18, 0), (0.11, 0.36, 0.11), "#5c4232", "limb_r", (-0.08, 0.36, 0))
    add_box_part(col, "zp_leg_r", (0.08, 0.18, 0), (0.11, 0.36, 0.11), "#5c4232", "limb_l", (0.08, 0.36, 0))
    creatures["zombified_piglin"] = export_collection(col)

    # 12. Enderman (tall dark figure, glowing layered violet eyes, ribbed chest, elongated limbs)
    col = bpy.data.collections.new("enderman")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "em_head", (0, 0.90, 0), (0.20, 0.19, 0.20), "#16141a")
    add_box_part(col, "em_jaw", (0, 0.815, -0.01), (0.19, 0.04, 0.19), "#100e14")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"em_eye_o_{sn}", (sx * 0.055, 0.90, -0.104), (0.06, 0.025, 0.015), "#f2b8ff")
        add_box_part(col, f"em_eye_i_{sn}", (sx * 0.055, 0.90, -0.108), (0.028, 0.025, 0.015), "#b400ff")
    add_box_part(col, "em_torso", (0, 0.66, 0), (0.20, 0.28, 0.11), "#1c1922")
    add_box_part(col, "em_chest_accent", (0, 0.70, -0.058), (0.14, 0.12, 0.015), "#2a2433")
    add_box_part(col, "em_arm_l", (-0.14, 0.48, 0), (0.055, 0.54, 0.055), "#16141a", "limb_l", (-0.14, 0.75, 0))
    add_box_part(col, "em_arm_r", (0.14, 0.48, 0), (0.055, 0.54, 0.055), "#16141a", "limb_r", (0.14, 0.75, 0))
    add_box_part(col, "em_leg_l", (-0.06, 0.26, 0), (0.055, 0.52, 0.055), "#16141a", "limb_r", (-0.06, 0.52, 0))
    add_box_part(col, "em_leg_r", (0.06, 0.26, 0), (0.055, 0.52, 0.055), "#16141a", "limb_l", (0.06, 0.52, 0))
    creatures["enderman"] = export_collection(col)

    # 13. Ender Dragon (boss model with sculpted snout, horns, spine crests, wing spars, segmented tail, claws)
    col = bpy.data.collections.new("ender_dragon")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "ed_torso", (0, 0.52, 0.05), (0.52, 0.40, 1.15), "#1a1721")
    add_box_part(col, "ed_belly", (0, 0.31, 0.05), (0.42, 0.04, 1.00), "#2d273b")
    for i, sz in enumerate([-0.34, 0.0, 0.34]):
        add_box_part(col, f"ed_spine_{i}", (0, 0.78, sz), (0.08, 0.16, 0.18), "#494059")
    add_box_part(col, "ed_neck_1", (0, 0.56, -0.72), (0.24, 0.24, 0.42), "#211d29")
    add_box_part(col, "ed_neck_2", (0, 0.62, -1.08), (0.22, 0.22, 0.36), "#211d29")
    add_box_part(col, "ed_neck_crest", (0, 0.77, -0.90), (0.06, 0.10, 0.50), "#494059")
    add_box_part(col, "ed_head", (0, 0.66, -1.44), (0.36, 0.30, 0.44), "#18151f")
    add_box_part(col, "ed_snout", (0, 0.65, -1.78), (0.24, 0.14, 0.32), "#252030")
    add_box_part(col, "ed_nostril_l", (-0.07, 0.73, -1.89), (0.04, 0.04, 0.05), "#3e364d")
    add_box_part(col, "ed_nostril_r", (0.07, 0.73, -1.89), (0.04, 0.04, 0.05), "#3e364d")
    add_box_part(col, "ed_jaw", (0, 0.52, -1.72), (0.22, 0.08, 0.30), "#18151f")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"ed_eye_{sn}", (sx * 0.185, 0.70, -1.52), (0.03, 0.07, 0.11), "#e040fb")
        add_box_part(col, f"ed_horn_{sn}", (sx * 0.12, 0.87, -1.30), (0.06, 0.16, 0.18), "#4f4661", rot_deg=(-20, 0, 0))
        add_box_part(col, f"ed_spar_{sn}", (sx * 1.15, 0.69, -0.34), (1.95, 0.08, 0.09), "#494059", f"wing_{sn}", (sx * 0.26, 0.66, -0.05))
        add_box_part(col, f"ed_wing_{sn}_in", (sx * 0.85, 0.66, -0.02), (1.15, 0.04, 0.72), "#272233", f"wing_{sn}", (sx * 0.26, 0.66, -0.05))
        add_box_part(col, f"ed_wing_{sn}_out", (sx * 1.85, 0.66, 0.04), (0.95, 0.035, 0.58), "#332c42", f"wing_{sn}", (sx * 0.26, 0.66, -0.05))
        add_box_part(col, f"ed_leg_f_{sn}", (sx * 0.22, 0.24, -0.32), (0.14, 0.30, 0.14), "#1d1924")
        add_box_part(col, f"ed_leg_b_{sn}", (sx * 0.22, 0.22, 0.38), (0.16, 0.34, 0.16), "#1d1924")
    for i in range(4):
        tz = 0.82 + i * 0.36
        tw = 0.24 - i * 0.035
        add_box_part(col, f"ed_tail_{i}", (0, 0.52 - i * 0.03, tz), (tw, tw, 0.34), "#1f1b28", "tail", (0, 0.52, 0.65), i * 0.5)
        add_box_part(col, f"ed_tail_fin_{i}", (0, 0.52 - i * 0.03 + tw * 0.65, tz), (0.05, 0.09, 0.16), "#494059", "tail", (0, 0.52, 0.65), i * 0.5)
    creatures["ender_dragon"] = export_collection(col)

    return creatures


def build_tools():
    """Build sculpted 3D held tool, weapon, bow, flint-and-steel, and bucket models.
    Local space matches renderer.js hand space: +Y is up along the handle, -Z is forward
    (striking edge facing forward along -Z), grip centered near (0.07, 0.06, 0.05).
    """
    tools = {}
    tiers = {
        "WOOD": ("#b88248", "#8f6132", "#cfa068"),
        "STONE": ("#8c9096", "#6b6e73", "#adb2b8"),
        "IRON": ("#d5e0e6", "#9da9b0", "#f2f8fc"),
        "GOLD": ("#f7c52d", "#c79414", "#ffe478"),
        "DIAMOND": ("#2de0d2", "#179e96", "#8ffcf4"),
    }
    wood_handle = "#7d4f28"
    wood_grip = "#573519"

    for tier, (main, dark, hi) in tiers.items():
        # Pickaxe
        col = bpy.data.collections.new(f"{tier}_PICKAXE")
        bpy.context.scene.collection.children.link(col)
        add_box_part(col, "handle", (0.06, 0.12, 0.04), (0.05, 0.56, 0.05), wood_handle)
        add_box_part(col, "grip", (0.06, -0.04, 0.04), (0.06, 0.14, 0.06), wood_grip)
        add_box_part(col, "collar", (0.06, 0.37, 0.04), (0.08, 0.08, 0.09), dark)
        add_box_part(col, "head_c", (0.06, 0.41, 0.04), (0.065, 0.085, 0.16), main)
        add_box_part(col, "head_f1", (0.06, 0.38, -0.10), (0.055, 0.075, 0.16), main, rot_deg=(-20, 0, 0))
        add_box_part(col, "head_f2", (0.06, 0.31, -0.23), (0.042, 0.055, 0.14), hi, rot_deg=(-38, 0, 0))
        add_box_part(col, "head_b1", (0.06, 0.38, 0.18), (0.055, 0.075, 0.16), dark, rot_deg=(20, 0, 0))
        add_box_part(col, "head_b2", (0.06, 0.31, 0.31), (0.042, 0.055, 0.14), main, rot_deg=(38, 0, 0))
        tools[f"{tier}_PICKAXE"] = export_collection(col)

        # Axe
        col = bpy.data.collections.new(f"{tier}_AXE")
        bpy.context.scene.collection.children.link(col)
        add_box_part(col, "handle", (0.06, 0.12, 0.04), (0.05, 0.56, 0.05), wood_handle)
        add_box_part(col, "grip", (0.06, -0.04, 0.04), (0.06, 0.14, 0.06), wood_grip)
        add_box_part(col, "collar", (0.06, 0.36, 0.04), (0.075, 0.12, 0.09), dark)
        add_box_part(col, "blade_in", (0.06, 0.35, -0.07), (0.06, 0.18, 0.14), main)
        add_box_part(col, "blade_edge", (0.06, 0.33, -0.17), (0.035, 0.24, 0.09), hi)
        add_box_part(col, "butt", (0.06, 0.37, 0.11), (0.065, 0.09, 0.06), dark)
        tools[f"{tier}_AXE"] = export_collection(col)

        # Shovel
        col = bpy.data.collections.new(f"{tier}_SHOVEL")
        bpy.context.scene.collection.children.link(col)
        add_box_part(col, "handle", (0.06, 0.10, 0.04), (0.048, 0.54, 0.048), wood_handle)
        add_box_part(col, "grip", (0.06, -0.06, 0.04), (0.06, 0.12, 0.06), wood_grip)
        add_box_part(col, "collar", (0.06, 0.36, 0.04), (0.07, 0.06, 0.07), dark)
        add_box_part(col, "spade_base", (0.06, 0.45, 0.04), (0.14, 0.14, 0.045), main)
        add_box_part(col, "spade_tip", (0.06, 0.54, 0.035), (0.10, 0.08, 0.035), hi)
        tools[f"{tier}_SHOVEL"] = export_collection(col)

        # Sword
        col = bpy.data.collections.new(f"{tier}_SWORD")
        bpy.context.scene.collection.children.link(col)
        add_box_part(col, "pommel", (0.06, -0.14, 0.04), (0.075, 0.065, 0.075), dark)
        add_box_part(col, "grip", (0.06, -0.03, 0.04), (0.052, 0.18, 0.058), wood_grip)
        add_box_part(col, "guard", (0.06, 0.07, 0.04), (0.08, 0.055, 0.22), dark)
        add_box_part(col, "blade_lo", (0.06, 0.25, 0.04), (0.045, 0.32, 0.10), main)
        add_box_part(col, "blade_hi", (0.06, 0.47, 0.04), (0.038, 0.16, 0.08), hi)
        add_box_part(col, "blade_tip", (0.06, 0.57, 0.04), (0.03, 0.08, 0.045), hi)
        add_box_part(col, "fuller", (0.06, 0.28, 0.04), (0.052, 0.28, 0.03), dark)
        tools[f"{tier}_SWORD"] = export_collection(col)

    # Bow (seamless point-to-point C-curved stave, tip-to-tip 2-segment string, slim nocked arrow)
    col = bpy.data.collections.new("BOW")
    bpy.context.scene.collection.children.link(col)

    def add_bow_seg(name, y0, z0, y1, z1, width, depth, color):
        dy, dz = y1 - y0, z1 - z0
        length = math.hypot(dy, dz) + 0.016
        # Right-handed X rotation: (0, +1, 0) -> (0, cos(rx), sin(rx)) => rx = atan2(dz, dy)
        rx_deg = math.degrees(math.atan2(dz, dy))
        add_box_part(col, name, (0.06, (y0 + y1) * 0.5, (z0 + z1) * 0.5),
                     (width, length, depth), color, rot_deg=(rx_deg, 0, 0))

    # Grip (vertical center)
    add_box_part(col, "bow_grip", (0.06, 0.14, -0.08), (0.044, 0.13, 0.048), "#4f3118")
    # Seamless upper limb arc: (0.20, -0.08) -> (0.30, -0.055) -> (0.39, 0.005) -> (0.45, 0.105)
    add_bow_seg("bow_up1", 0.20, -0.08, 0.30, -0.055, 0.038, 0.042, "#8c562b")
    add_bow_seg("bow_up2", 0.30, -0.055, 0.39, 0.005, 0.034, 0.038, "#a66a38")
    add_bow_seg("bow_up3", 0.39, 0.005, 0.45, 0.105, 0.030, 0.034, "#c2844c")
    add_box_part(col, "bow_tip_u", (0.06, 0.45, 0.105), (0.034, 0.034, 0.038), "#dfd8c8")
    # Seamless lower limb arc: (0.08, -0.08) -> (-0.02, -0.055) -> (-0.11, 0.005) -> (-0.17, 0.105)
    add_bow_seg("bow_dn1", 0.08, -0.08, -0.02, -0.055, 0.038, 0.042, "#8c562b")
    add_bow_seg("bow_dn2", -0.02, -0.055, -0.11, 0.005, 0.034, 0.038, "#a66a38")
    add_bow_seg("bow_dn3", -0.11, 0.005, -0.17, 0.105, 0.030, 0.034, "#c2844c")
    add_box_part(col, "bow_tip_d", (0.06, -0.17, 0.105), (0.034, 0.034, 0.038), "#dfd8c8")
    # Two-segment bowstring meeting at nock point (0.06, 0.14, 0.105) so draw forms a V
    add_box_part(col, "bow_string_u", (0.06, 0.295, 0.105), (0.010, 0.31, 0.010), "#ebe7df")
    add_box_part(col, "bow_string_d", (0.06, -0.015, 0.105), (0.010, 0.31, 0.010), "#ebe7df")
    # Slim nocked arrow resting on grip and string nock
    add_box_part(col, "arrow_shaft", (0.06, 0.14, -0.075), (0.016, 0.016, 0.36), "#b5854b")
    add_box_part(col, "arrow_tip", (0.06, 0.14, -0.275), (0.036, 0.036, 0.06), "#cfd8de")
    add_box_part(col, "arrow_fletch", (0.06, 0.14, 0.095), (0.044, 0.044, 0.05), "#f5f2eb")
    tools["BOW"] = export_collection(col)

    # Flint and Steel
    col = bpy.data.collections.new("FLINT_AND_STEEL")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "steel_base", (0.06, 0.08, 0.04), (0.05, 0.22, 0.06), "#cfd8de")
    add_box_part(col, "steel_top", (0.06, 0.20, -0.02), (0.05, 0.06, 0.16), "#e8f0f5")
    add_box_part(col, "steel_tip", (0.06, 0.14, -0.09), (0.045, 0.12, 0.05), "#9aa5ad")
    add_box_part(col, "flint", (0.06, 0.07, -0.09), (0.06, 0.11, 0.09), "#2c2a30", rot_deg=(15, 0, 0))
    add_box_part(col, "spark", (0.06, 0.14, -0.05), (0.04, 0.04, 0.04), "#ff9922")
    tools["FLINT_AND_STEEL"] = export_collection(col)

    # Buckets (empty, water, lava)
    for bkey, fill_hex in [("BUCKET", None), ("WATER_BUCKET", "#3a78e8"), ("LAVA_BUCKET", "#ff6a00")]:
        col = bpy.data.collections.new(bkey)
        bpy.context.scene.collection.children.link(col)
        add_box_part(col, "b_base", (0.0, -0.10, 0.0), (0.20, 0.04, 0.20), "#9da6ad")
        add_box_part(col, "b_wall_f", (0.0, 0.02, -0.11), (0.24, 0.24, 0.035), "#c7d0d6")
        add_box_part(col, "b_wall_b", (0.0, 0.02, 0.11), (0.24, 0.24, 0.035), "#b2bcc2")
        add_box_part(col, "b_wall_l", (-0.11, 0.02, 0.0), (0.035, 0.24, 0.22), "#bac4ca")
        add_box_part(col, "b_wall_r", (0.11, 0.02, 0.0), (0.035, 0.24, 0.22), "#d6dfe6")
        add_box_part(col, "b_rim", (0.0, 0.15, 0.0), (0.26, 0.035, 0.26), "#e1eaf0")
        add_box_part(col, "b_handle", (0.0, 0.22, 0.06), (0.26, 0.03, 0.03), "#808991")
        if fill_hex:
            add_box_part(col, "b_fill", (0.0, 0.11, 0.0), (0.19, 0.04, 0.19), fill_hex)
        tools[bkey] = export_collection(col)

    return tools


def main():
    creatures = build_creatures()
    tools = build_tools()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    payload = {
        "generator": f"Blender {bpy.app.version_string}",
        "creatures": creatures,
        "tools": tools,
    }
    with open(JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    with open(JS_DATA_PATH, "w", encoding="utf-8") as f:
        f.write("(() => {\n  (window.VoxelCraft ??= {}).BLENDER_CREATURES = ")
        json.dump(payload, f, separators=(",", ":"))
        f.write(";\n})();\n")
    print("EXPORTED_CREATURES:", json.dumps({k: len(v) for k, v in creatures.items()}))
    print("EXPORTED_TOOLS:", json.dumps({k: len(v) for k, v in tools.items()}))


if __name__ == "__main__":
    main()
