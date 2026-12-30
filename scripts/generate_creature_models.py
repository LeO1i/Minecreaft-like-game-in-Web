"""Generate low-poly articulated voxel creature meshes in Blender 5.3+ and export
them to assets/models/creatures.json (plus assets/models/creatures.blend).

Run with a single headless Blender process:
  blender --background --python scripts/generate_creature_models.py
"""
import json
import math
import os
import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)
JSON_PATH = os.path.join(OUT_DIR, "creatures.json")
BLEND_PATH = os.path.join(OUT_DIR, "creatures.blend")
JS_DATA_PATH = os.path.join(ROOT, "js", "creatures-data.js")

# Clear default scene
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


def add_box_part(collection, name, center, size, color_hex, anim="none", pivot=None, phase=0.0):
    """Create a box mesh in Blender (Y-up in game coords -> Z-up in Blender, converted on export)."""
    cx, cy, cz = center
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        # Game coords: X=right, Y=up, Z=forward/back; store directly in Blender X,Y,Z for exact 1:1 export
        v.co.x = cx + v.co.x * sx
        v.co.y = cy + v.co.y * sy
        v.co.z = cz + v.co.z * sz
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
            # Compute outward normal in game coordinates (X, Y, Z)
            e1 = verts[1] - verts[0]
            e2 = verts[2] - verts[0]
            n = e1.cross(e2)
            if n.length > 1e-6:
                n.normalize()
            shade = round(face_shade(n), 3)
            quads.append({
                "v": [[round(v.x, 4), round(v.y, 4), round(v.z, 4)] for v in verts],
                "s": shade,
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

    # --- Existing Overworld Creatures (8) ---

    # 1. Cow (species.height = 1.45)
    col = bpy.data.collections.new("cow")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "cow_body", (0, 0.53, 0), (0.56, 0.48, 0.88), "#693d29", "none")
    add_box_part(col, "cow_spot_l", (-0.285, 0.58, 0.08), (0.02, 0.26, 0.36), "#fffaf0", "none")
    add_box_part(col, "cow_spot_r", (0.285, 0.52, -0.10), (0.02, 0.22, 0.30), "#fffaf0", "none")
    add_box_part(col, "cow_head", (0, 0.78, -0.48), (0.42, 0.40, 0.40), "#693d29", "none")
    add_box_part(col, "cow_snout", (0, 0.68, -0.70), (0.28, 0.16, 0.10), "#d7b4a0", "none")
    add_box_part(col, "cow_horn_l", (-0.23, 0.96, -0.46), (0.06, 0.12, 0.06), "#d8d1c5", "none")
    add_box_part(col, "cow_horn_r", (0.23, 0.96, -0.46), (0.06, 0.12, 0.06), "#d8d1c5", "none")
    add_box_part(col, "cow_eye_l", (-0.13, 0.83, -0.685), (0.055, 0.055, 0.02), "#181613", "none")
    add_box_part(col, "cow_eye_r", (0.13, 0.83, -0.685), (0.055, 0.055, 0.02), "#181613", "none")
    for sx, sname in [(-0.17, "l"), (0.17, "r")]:
        for sz, ename, anim in [(-0.29, "f", "limb_l" if sx < 0 else "limb_r"), (0.29, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"cow_leg_{ename}_{sname}", (sx, 0.16, sz), (0.14, 0.32, 0.14), "#53453f", anim, (sx, 0.32, sz))
    creatures["cow"] = export_collection(col)

    # 2. Pig (species.height = 1.0)
    col = bpy.data.collections.new("pig")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "pig_body", (0, 0.50, 0), (0.56, 0.44, 0.86), "#ef929e", "none")
    add_box_part(col, "pig_head", (0, 0.68, -0.46), (0.42, 0.40, 0.40), "#ef929e", "none")
    add_box_part(col, "pig_snout", (0, 0.60, -0.69), (0.24, 0.15, 0.10), "#d97585", "none")
    add_box_part(col, "pig_eye_l", (-0.14, 0.74, -0.665), (0.06, 0.055, 0.02), "#181613", "none")
    add_box_part(col, "pig_eye_r", (0.14, 0.74, -0.665), (0.06, 0.055, 0.02), "#181613", "none")
    for sx, sname in [(-0.17, "l"), (0.17, "r")]:
        for sz, ename, anim in [(-0.28, "f", "limb_l" if sx < 0 else "limb_r"), (0.28, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"pig_leg_{ename}_{sname}", (sx, 0.15, sz), (0.14, 0.30, 0.14), "#e5818f", anim, (sx, 0.30, sz))
    creatures["pig"] = export_collection(col)

    # 3. Chicken (species.height = 0.85)
    col = bpy.data.collections.new("chicken")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "chk_body", (0, 0.48, 0.02), (0.46, 0.38, 0.64), "#fffaf0", "none")
    add_box_part(col, "chk_wing_l", (-0.26, 0.49, 0.02), (0.08, 0.26, 0.48), "#eadfc4", "wing_l", (-0.22, 0.60, 0.02))
    add_box_part(col, "chk_wing_r", (0.26, 0.49, 0.02), (0.08, 0.26, 0.48), "#eadfc4", "wing_r", (0.22, 0.60, 0.02))
    add_box_part(col, "chk_head", (0, 0.76, -0.30), (0.30, 0.32, 0.30), "#fffaf0", "none")
    add_box_part(col, "chk_beak", (0, 0.74, -0.50), (0.18, 0.10, 0.16), "#f7b82d", "none")
    add_box_part(col, "chk_wattle", (0, 0.64, -0.47), (0.10, 0.12, 0.08), "#de3333", "none")
    add_box_part(col, "chk_eye_l", (-0.09, 0.82, -0.455), (0.05, 0.05, 0.02), "#181613", "none")
    add_box_part(col, "chk_eye_r", (0.09, 0.82, -0.455), (0.05, 0.05, 0.02), "#181613", "none")
    add_box_part(col, "chk_leg_l", (-0.11, 0.15, 0), (0.06, 0.30, 0.06), "#f7b82d", "limb_l", (-0.11, 0.30, 0))
    add_box_part(col, "chk_leg_r", (0.11, 0.15, 0), (0.06, 0.30, 0.06), "#f7b82d", "limb_r", (0.11, 0.30, 0))
    creatures["chicken"] = export_collection(col)

    # 4. Sheep (species.height = 1.25)
    col = bpy.data.collections.new("sheep")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "shp_wool", (0, 0.54, 0), (0.62, 0.52, 0.92), "#f2ece1", "none")
    add_box_part(col, "shp_head", (0, 0.76, -0.48), (0.36, 0.36, 0.38), "#53453f", "none")
    add_box_part(col, "shp_crown", (0, 0.92, -0.44), (0.38, 0.12, 0.34), "#f2ece1", "none")
    add_box_part(col, "shp_eye_l", (-0.11, 0.80, -0.675), (0.055, 0.05, 0.02), "#181613", "none")
    add_box_part(col, "shp_eye_r", (0.11, 0.80, -0.675), (0.055, 0.05, 0.02), "#181613", "none")
    for sx, sname in [(-0.17, "l"), (0.17, "r")]:
        for sz, ename, anim in [(-0.28, "f", "limb_l" if sx < 0 else "limb_r"), (0.28, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"shp_leg_{ename}_{sname}", (sx, 0.16, sz), (0.13, 0.32, 0.13), "#695850", anim, (sx, 0.32, sz))
    creatures["sheep"] = export_collection(col)

    # 5. Zombie (species.height = 1.85)
    col = bpy.data.collections.new("zombie")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "zmb_head", (0, 0.855, 0), (0.30, 0.29, 0.30), "#6a994d", "none")
    add_box_part(col, "zmb_eye_l", (-0.075, 0.87, -0.155), (0.055, 0.04, 0.02), "#181613", "none")
    add_box_part(col, "zmb_eye_r", (0.075, 0.87, -0.155), (0.055, 0.04, 0.02), "#181613", "none")
    add_box_part(col, "zmb_torso", (0, 0.535, 0), (0.29, 0.35, 0.16), "#228d90", "none")
    add_box_part(col, "zmb_arm_l", (-0.20, 0.62, -0.16), (0.11, 0.11, 0.42), "#6a994d", "limb_l", (-0.20, 0.64, 0))
    add_box_part(col, "zmb_arm_r", (0.20, 0.62, -0.16), (0.11, 0.11, 0.42), "#6a994d", "limb_r", (0.20, 0.64, 0))
    add_box_part(col, "zmb_leg_l", (-0.08, 0.18, 0), (0.12, 0.36, 0.12), "#374d94", "limb_r", (-0.08, 0.36, 0))
    add_box_part(col, "zmb_leg_r", (0.08, 0.18, 0), (0.12, 0.36, 0.12), "#374d94", "limb_l", (0.08, 0.36, 0))
    creatures["zombie"] = export_collection(col)

    # 6. Skeleton (species.height = 1.85)
    col = bpy.data.collections.new("skeleton")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "skl_head", (0, 0.855, 0), (0.29, 0.28, 0.29), "#eee8d7", "none")
    add_box_part(col, "skl_eye_l", (-0.07, 0.87, -0.15), (0.06, 0.045, 0.02), "#181613", "none")
    add_box_part(col, "skl_eye_r", (0.07, 0.87, -0.15), (0.06, 0.045, 0.02), "#181613", "none")
    add_box_part(col, "skl_ribs", (0, 0.54, 0), (0.26, 0.34, 0.14), "#dcd5c4", "none")
    add_box_part(col, "skl_arm_l", (-0.18, 0.63, -0.15), (0.065, 0.065, 0.42), "#eee8d7", "limb_l", (-0.18, 0.64, 0))
    add_box_part(col, "skl_arm_r", (0.18, 0.63, -0.15), (0.065, 0.065, 0.42), "#eee8d7", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_bow", (0.18, 0.63, -0.37), (0.04, 0.28, 0.06), "#99552b", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_leg_l", (-0.08, 0.18, 0), (0.065, 0.36, 0.065), "#eee8d7", "limb_r", (-0.08, 0.36, 0))
    add_box_part(col, "skl_leg_r", (0.08, 0.18, 0), (0.065, 0.36, 0.065), "#eee8d7", "limb_l", (0.08, 0.36, 0))
    creatures["skeleton"] = export_collection(col)

    # 7. Spider (species.height = 0.9)
    col = bpy.data.collections.new("spider")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "spd_abdomen", (0, 0.50, 0.26), (0.82, 0.54, 0.84), "#292431", "none")
    add_box_part(col, "spd_head", (0, 0.44, -0.38), (0.62, 0.44, 0.54), "#1f1b26", "none")
    for sx in (-0.18, 0.18):
        add_box_part(col, f"spd_eye_{'l' if sx < 0 else 'r'}", (sx, 0.52, -0.66), (0.11, 0.09, 0.03), "#ff1936", "none")
        for i in range(4):
            lz = i * 0.30 - 0.48
            anim = "limb_l" if (i % 2 == 0) == (sx < 0) else "limb_r"
            add_box_part(col, f"spd_leg_up_{'l' if sx < 0 else 'r'}_{i}", (sx * 2.9, 0.38, lz), (0.50, 0.10, 0.10), "#292431", anim, (sx * 1.4, 0.38, lz))
            add_box_part(col, f"spd_leg_dn_{'l' if sx < 0 else 'r'}_{i}", (sx * 4.2, 0.20, lz), (0.10, 0.40, 0.10), "#292431", anim, (sx * 1.4, 0.38, lz))
    creatures["spider"] = export_collection(col)

    # 8. Creeper (species.height = 1.7)
    col = bpy.data.collections.new("creeper")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "crp_torso", (0, 0.44, 0), (0.46, 0.46, 0.36), "#3a9c3e", "none")
    add_box_part(col, "crp_head", (0, 0.82, 0), (0.42, 0.34, 0.40), "#48b54c", "none")
    add_box_part(col, "crp_eye_l", (-0.09, 0.86, -0.205), (0.09, 0.08, 0.02), "#181613", "none")
    add_box_part(col, "crp_eye_r", (0.09, 0.86, -0.205), (0.09, 0.08, 0.02), "#181613", "none")
    add_box_part(col, "crp_mouth", (0, 0.74, -0.205), (0.14, 0.10, 0.02), "#181613", "none")
    for sx, sname in [(-0.14, "l"), (0.14, "r")]:
        for sz, ename, anim in [(-0.16, "f", "limb_l" if sx < 0 else "limb_r"), (0.16, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"crp_leg_{ename}_{sname}", (sx, 0.12, sz), (0.15, 0.24, 0.15), "#3a9c3e", anim, (sx, 0.24, sz))
    creatures["creeper"] = export_collection(col)

    # --- Hell (Nether) & End Creatures (5) ---

    # 9. Blaze (normalized height ~1.0, scaled by species.height = 1.8)
    col = bpy.data.collections.new("blaze")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "blaze_head", (0, 0.78, 0), (0.28, 0.28, 0.28), "#f5b82e", "bob")
    add_box_part(col, "blaze_eye_l", (-0.07, 0.80, -0.145), (0.06, 0.05, 0.02), "#fff8c8", "bob")
    add_box_part(col, "blaze_eye_r", (0.07, 0.80, -0.145), (0.06, 0.05, 0.02), "#fff8c8", "bob")
    add_box_part(col, "blaze_core", (0, 0.45, 0), (0.14, 0.36, 0.14), "#d95b16", "bob")
    for i in range(4):
        ang = i * math.pi * 0.5
        rx, rz = math.cos(ang) * 0.28, math.sin(ang) * 0.28
        add_box_part(col, f"blaze_rod_hi_{i}", (rx, 0.62, rz), (0.06, 0.26, 0.06), "#ffd43b", "orbit", (0, 0.62, 0), ang)
    for i in range(4):
        ang = i * math.pi * 0.5 + math.pi * 0.25
        rx, rz = math.cos(ang) * 0.20, math.sin(ang) * 0.20
        add_box_part(col, f"blaze_rod_lo_{i}", (rx, 0.28, rz), (0.055, 0.22, 0.055), "#ff6a00", "orbit_rev", (0, 0.28, 0), ang)
    creatures["blaze"] = export_collection(col)

    # 2. Ghast (large floating cube + 9 dangling tentacles, species.height = 3.2)
    col = bpy.data.collections.new("ghast")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "ghast_body", (0, 0.68, 0), (0.76, 0.64, 0.76), "#ece9e4", "bob")
    add_box_part(col, "ghast_eye_l", (-0.18, 0.72, -0.385), (0.14, 0.07, 0.02), "#2a262a", "bob")
    add_box_part(col, "ghast_eye_r", (0.18, 0.72, -0.385), (0.14, 0.07, 0.02), "#2a262a", "bob")
    add_box_part(col, "ghast_mouth", (0, 0.54, -0.385), (0.16, 0.14, 0.02), "#8c2b32", "bob")
    for idx, (tx, tz) in enumerate([
        (-0.24, -0.22), (0.0, -0.24), (0.24, -0.22),
        (-0.26, 0.0), (0.0, 0.0), (0.26, 0.0),
        (-0.22, 0.24), (0.0, 0.22), (0.22, 0.24),
    ]):
        length = 0.34 + (idx % 3) * 0.05
        add_box_part(col, f"ghast_tent_{idx}", (tx, 0.36 - length * 0.5, tz), (0.08, length, 0.08), "#d7d2cc", "tentacle", (tx, 0.36, tz), idx * 0.7)
    creatures["ghast"] = export_collection(col)

    # 3. Zombified Piglin (humanoid with snout, ears, golden sword, species.height = 1.9)
    col = bpy.data.collections.new("zombified_piglin")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "zp_head", (0, 0.85, 0), (0.28, 0.26, 0.28), "#e39aa5", "none")
    add_box_part(col, "zp_rot", (0.08, 0.87, -0.02), (0.14, 0.16, 0.29), "#6a994d", "none")
    add_box_part(col, "zp_snout", (0, 0.80, -0.155), (0.14, 0.09, 0.04), "#cf7a89", "none")
    add_box_part(col, "zp_ear_l", (-0.16, 0.86, 0), (0.05, 0.12, 0.09), "#e39aa5", "none")
    add_box_part(col, "zp_ear_r", (0.16, 0.86, 0), (0.05, 0.12, 0.09), "#6a994d", "none")
    add_box_part(col, "zp_eye_l", (-0.07, 0.88, -0.145), (0.05, 0.04, 0.02), "#181613", "none")
    add_box_part(col, "zp_eye_r", (0.07, 0.88, -0.145), (0.05, 0.04, 0.02), "#ff3333", "none")
    add_box_part(col, "zp_torso", (0, 0.54, 0), (0.28, 0.36, 0.16), "#7c5840", "none")
    add_box_part(col, "zp_arm_l", (-0.20, 0.58, -0.12), (0.11, 0.11, 0.36), "#e39aa5", "limb_l", (-0.20, 0.64, 0))
    add_box_part(col, "zp_arm_r", (0.20, 0.58, -0.12), (0.11, 0.11, 0.36), "#6a994d", "limb_r", (0.20, 0.64, 0))
    add_box_part(col, "zp_sword", (0.20, 0.62, -0.36), (0.04, 0.06, 0.34), "#efb525", "limb_r", (0.20, 0.64, 0))
    add_box_part(col, "zp_leg_l", (-0.08, 0.18, 0), (0.11, 0.36, 0.11), "#5c4232", "limb_r", (-0.08, 0.36, 0))
    add_box_part(col, "zp_leg_r", (0.08, 0.18, 0), (0.11, 0.36, 0.11), "#5c4232", "limb_l", (0.08, 0.36, 0))
    creatures["zombified_piglin"] = export_collection(col)

    # 4. Enderman (tall 2.9-block dark figure with long limbs and glowing purple eyes)
    col = bpy.data.collections.new("enderman")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "em_head", (0, 0.90, 0), (0.20, 0.19, 0.20), "#16141a", "none")
    add_box_part(col, "em_eye_l", (-0.055, 0.90, -0.105), (0.055, 0.025, 0.015), "#d955ff", "none")
    add_box_part(col, "em_eye_r", (0.055, 0.90, -0.105), (0.055, 0.025, 0.015), "#d955ff", "none")
    add_box_part(col, "em_torso", (0, 0.66, 0), (0.20, 0.28, 0.11), "#1c1922", "none")
    add_box_part(col, "em_arm_l", (-0.14, 0.48, 0), (0.055, 0.54, 0.055), "#16141a", "limb_l", (-0.14, 0.75, 0))
    add_box_part(col, "em_arm_r", (0.14, 0.48, 0), (0.055, 0.54, 0.055), "#16141a", "limb_r", (0.14, 0.75, 0))
    add_box_part(col, "em_leg_l", (-0.06, 0.26, 0), (0.055, 0.52, 0.055), "#16141a", "limb_r", (-0.06, 0.52, 0))
    add_box_part(col, "em_leg_r", (0.06, 0.26, 0), (0.055, 0.52, 0.055), "#16141a", "limb_l", (0.06, 0.52, 0))
    creatures["enderman"] = export_collection(col)

    # 5. Ender Dragon (boss model, scaled by species.height = 3.8)
    col = bpy.data.collections.new("ender_dragon")
    bpy.context.scene.collection.children.link(col)
    # Torso & spine plates
    add_box_part(col, "ed_torso", (0, 0.52, 0.05), (0.52, 0.40, 1.15), "#1a1721", "none")
    for i, sz in enumerate([-0.32, 0.0, 0.32]):
        add_box_part(col, f"ed_spine_{i}", (0, 0.77, sz), (0.08, 0.14, 0.18), "#3a3347", "none")
    # Neck & head
    add_box_part(col, "ed_neck_1", (0, 0.56, -0.72), (0.24, 0.24, 0.42), "#211d29", "none")
    add_box_part(col, "ed_neck_2", (0, 0.62, -1.08), (0.22, 0.22, 0.36), "#211d29", "none")
    add_box_part(col, "ed_head", (0, 0.66, -1.44), (0.36, 0.30, 0.44), "#18151f", "none")
    add_box_part(col, "ed_snout", (0, 0.64, -1.78), (0.24, 0.14, 0.30), "#252030", "none")
    add_box_part(col, "ed_jaw", (0, 0.52, -1.72), (0.22, 0.08, 0.30), "#18151f", "none")
    add_box_part(col, "ed_eye_l", (-0.185, 0.70, -1.52), (0.03, 0.07, 0.10), "#e040fb", "none")
    add_box_part(col, "ed_eye_r", (0.185, 0.70, -1.52), (0.03, 0.07, 0.10), "#e040fb", "none")
    add_box_part(col, "ed_horn_l", (-0.12, 0.85, -1.32), (0.06, 0.14, 0.14), "#463e54", "none")
    add_box_part(col, "ed_horn_r", (0.12, 0.85, -1.32), (0.06, 0.14, 0.14), "#463e54", "none")
    # Wings (left & right articulated flapping)
    add_box_part(col, "ed_wing_l_in", (-0.85, 0.66, -0.05), (1.15, 0.06, 0.72), "#272233", "wing_l", (-0.26, 0.66, -0.05))
    add_box_part(col, "ed_wing_l_out", (-1.85, 0.66, 0.02), (0.95, 0.04, 0.58), "#332c42", "wing_l", (-0.26, 0.66, -0.05))
    add_box_part(col, "ed_wing_r_in", (0.85, 0.66, -0.05), (1.15, 0.06, 0.72), "#272233", "wing_r", (0.26, 0.66, -0.05))
    add_box_part(col, "ed_wing_r_out", (1.85, 0.66, 0.02), (0.95, 0.04, 0.58), "#332c42", "wing_r", (0.26, 0.66, -0.05))
    # Segmented tail
    for i in range(4):
        tz = 0.82 + i * 0.36
        tw = 0.24 - i * 0.035
        add_box_part(col, f"ed_tail_{i}", (0, 0.52 - i * 0.03, tz), (tw, tw, 0.34), "#1f1b28", "tail", (0, 0.52, 0.65), i * 0.5)
    # Legs
    for sx in (-0.22, 0.22):
        add_box_part(col, f"ed_leg_f_{'l' if sx < 0 else 'r'}", (sx, 0.24, -0.32), (0.14, 0.30, 0.14), "#1d1924", "none")
        add_box_part(col, f"ed_leg_b_{'l' if sx < 0 else 'r'}", (sx, 0.22, 0.38), (0.16, 0.34, 0.16), "#1d1924", "none")
    creatures["ender_dragon"] = export_collection(col)

    return creatures


def main():
    creatures = build_creatures()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    payload = {
        "generator": f"Blender {bpy.app.version_string}",
        "creatures": creatures,
    }
    with open(JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    with open(JS_DATA_PATH, "w", encoding="utf-8") as f:
        f.write("(() => {\n  (window.VoxelCraft ??= {}).BLENDER_CREATURES = ")
        json.dump(payload, f, separators=(",", ":"))
        f.write(";\n})();\n")
    summary = {k: len(v) for k, v in creatures.items()}
    print("EXPORTED_MODELS:", json.dumps(summary))


if __name__ == "__main__":
    main()
