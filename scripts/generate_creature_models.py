"""Generate fancy, high-detail sculpted low-poly articulated creature AND 3D tool meshes
in Blender 5.3+ (beveled forms, tapered horns/claws/blades, cylindrical handles/buckets,
faceted gems, smooth 3D directional shading, and glowing emissive accents).

Exports:
  - assets/models/creatures.blend
  - assets/models/creatures.json
  - js/creatures-data.js (synchronous load on both file:// and http://)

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

bpy.ops.wm.read_factory_settings(use_empty=True)

SUN_DIR = Vector((0.36, 0.82, -0.45)).normalized()


def face_shade(normal):
    """Smooth 3D directional shading so beveled facets, cylinders, and tapered blades pop."""
    dot = normal.dot(SUN_DIR)
    # Map [-1, 1] -> [0.54, 1.0] with gentle ambient lift
    return max(0.52, min(1.0, 0.74 + 0.26 * dot))


def _transform_bm(bm, center, rot_deg):
    cx, cy, cz = center
    rx, ry, rz = [math.radians(a) for a in rot_deg]
    cx_r, sx_r = math.cos(rx), math.sin(rx)
    cy_r, sy_r = math.cos(ry), math.sin(ry)
    cz_r, sz_r = math.cos(rz), math.sin(rz)
    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        if rx:
            y, z = y * cx_r - z * sx_r, y * sx_r + z * cx_r
        if ry:
            x, z = x * cy_r + z * sy_r, -x * sy_r + z * cy_r
        if rz:
            x, y = x * cz_r - y * sz_r, x * sz_r + y * cz_r
        v.co.x = cx + x
        v.co.y = cy + y
        v.co.z = cz + z


def _finish_part(collection, name, bm, center, color_hex, anim="none", pivot=None, phase=0.0, emissive=False):
    bm.faces.ensure_lookup_table()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj["color"] = color_hex
    obj["anim"] = anim
    obj["pivot"] = list(pivot) if pivot else list(center)
    obj["phase"] = float(phase)
    obj["emissive"] = bool(emissive)
    return obj


def add_box_part(collection, name, center, size, color_hex, anim="none", pivot=None, phase=0.0,
                 rot_deg=(0, 0, 0), emissive=False, taper=(1.0, 1.0), bevel=0.0):
    """Create a sculpted/tapered/beveled box mesh in Blender."""
    sx, sy, sz = size
    tx, tz = taper
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        top_t = 1.0 if v.co.y > 0 else 0.0
        fx = 1.0 + (tx - 1.0) * top_t
        fz = 1.0 + (tz - 1.0) * top_t
        v.co.x *= sx * fx
        v.co.y *= sy
        v.co.z *= sz * fz
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(sx, sy, sz) * 0.28),
                        segments=1, affect='EDGES', clamp_overlap=True)
    _transform_bm(bm, center, rot_deg)
    return _finish_part(collection, name, bm, center, color_hex, anim, pivot, phase, emissive)


def add_cyl_part(collection, name, center, radius_bot, radius_top, height, color_hex,
                 segments=8, anim="none", pivot=None, phase=0.0, rot_deg=(0, 0, 0), emissive=False):
    """Create a Y-aligned sculpted cylinder/cone/octagonal shaft in Blender."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments,
                          radius1=radius_bot, radius2=radius_top, depth=height)
    # Blender cones are Z-aligned; rotate +90 around X to align with game Y-up
    for v in bm.verts:
        v.co.y, v.co.z = v.co.z, -v.co.y
    _transform_bm(bm, center, rot_deg)
    return _finish_part(collection, name, bm, center, color_hex, anim, pivot, phase, emissive)


def add_gem_part(collection, name, center, size, color_hex, anim="none", pivot=None, phase=0.0,
                 rot_deg=(0, 0, 0), emissive=False):
    """Create a faceted octahedral crystal/gem/blade-tip in Blender."""
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.5)
    for v in bm.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    _transform_bm(bm, center, rot_deg)
    return _finish_part(collection, name, bm, center, color_hex, anim, pivot, phase, emissive)


def export_collection(collection):
    parts = []
    for obj in collection.objects:
        mesh = obj.data
        quads = []
        for poly in mesh.polygons:
            verts = [mesh.vertices[i].co for i in poly.vertices]
            if len(verts) < 3:
                continue
            e1 = verts[1] - verts[0]
            e2 = verts[2] - verts[0]
            n = e1.cross(e2)
            if n.length > 1e-6:
                n.normalize()
            shade = round(face_shade(n), 3)
            if len(verts) == 4:
                quads.append({
                    "v": [[round(v.x, 4), round(v.y, 4), round(v.z, 4)] for v in verts],
                    "s": shade,
                })
            elif len(verts) == 3:
                # Fan-compatible degenerate quad for triangles (bevel corners, faceted gems, cone caps)
                q = [verts[0], verts[1], verts[2], verts[2]]
                quads.append({
                    "v": [[round(v.x, 4), round(v.y, 4), round(v.z, 4)] for v in q],
                    "s": shade,
                })
            else:
                # Split ngons (e.g., 8-sided cylinder caps) into quads/triangles around vertex 0
                i = 1
                while i + 1 < len(verts):
                    v3 = verts[i + 2] if i + 2 < len(verts) else verts[i + 1]
                    q = [verts[0], verts[i], verts[i + 1], v3]
                    quads.append({
                        "v": [[round(v.x, 4), round(v.y, 4), round(v.z, 4)] for v in q],
                        "s": shade,
                    })
                    i += 2
        part = {
            "name": obj.name,
            "color": obj["color"],
            "anim": obj["anim"],
            "pivot": [round(float(x), 4) for x in obj["pivot"]],
            "phase": round(float(obj["phase"]), 4),
            "quads": quads,
        }
        if obj.get("emissive"):
            part["emissive"] = True
        parts.append(part)
    return parts


def build_creatures():
    creatures = {}

    # 1. Cow (beveled body, curved 2-segment horns, leather collar + gold bell, tufted tail, hooves)
    col = bpy.data.collections.new("cow")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "cow_body", (0, 0.54, 0), (0.56, 0.46, 0.88), "#6b3e28", bevel=0.045)
    add_box_part(col, "cow_back_patch", (0.04, 0.772, 0.08), (0.34, 0.02, 0.42), "#f7f3eb")
    add_box_part(col, "cow_spot_l", (-0.282, 0.58, 0.08), (0.02, 0.28, 0.38), "#f7f3eb")
    add_box_part(col, "cow_spot_r", (0.282, 0.52, -0.10), (0.02, 0.24, 0.32), "#f7f3eb")
    add_box_part(col, "cow_collar", (0, 0.65, -0.37), (0.38, 0.08, 0.10), "#b82d2d", bevel=0.015)
    add_cyl_part(col, "cow_bell", (0, 0.54, -0.42), 0.048, 0.028, 0.09, "#f2c138", segments=6)
    add_box_part(col, "cow_udder", (0, 0.29, 0.16), (0.24, 0.09, 0.22), "#ebb3bd", bevel=0.02)
    add_box_part(col, "cow_tail", (0, 0.52, 0.47), (0.045, 0.26, 0.045), "#4a2c1d", "tail", (0, 0.64, 0.44))
    add_box_part(col, "cow_tail_tuft", (0, 0.36, 0.48), (0.075, 0.09, 0.075), "#2e1b12", "tail", (0, 0.64, 0.44), taper=(0.5, 0.5))
    add_box_part(col, "cow_head", (0, 0.78, -0.49), (0.40, 0.38, 0.38), "#6b3e28", bevel=0.04)
    add_box_part(col, "cow_blaze", (0, 0.82, -0.682), (0.14, 0.20, 0.02), "#f7f3eb")
    add_box_part(col, "cow_snout", (0, 0.67, -0.71), (0.30, 0.16, 0.12), "#d7b4a0", bevel=0.025)
    add_box_part(col, "cow_nostril_l", (-0.08, 0.68, -0.772), (0.04, 0.04, 0.015), "#4d362c")
    add_box_part(col, "cow_nostril_r", (0.08, 0.68, -0.772), (0.04, 0.04, 0.015), "#4d362c")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"cow_ear_{sn}", (sx * 0.24, 0.86, -0.44), (0.13, 0.07, 0.09), "#583220", rot_deg=(0, 0, sx * -15), taper=(0.7, 0.7))
        add_box_part(col, f"cow_horn_a_{sn}", (sx * 0.22, 0.96, -0.46), (0.065, 0.09, 0.065), "#cfc7b8", rot_deg=(0, 0, sx * -26), taper=(0.75, 0.75))
        add_box_part(col, f"cow_horn_b_{sn}", (sx * 0.26, 1.05, -0.49), (0.048, 0.09, 0.048), "#ebe5d8", rot_deg=(12, 0, sx * -8), taper=(0.25, 0.25))
        add_box_part(col, f"cow_eye_w_{sn}", (sx * 0.13, 0.83, -0.682), (0.07, 0.055, 0.015), "#ffffff")
        add_box_part(col, f"cow_eye_{sn}", (sx * 0.12, 0.83, -0.690), (0.04, 0.045, 0.015), "#181613")
        for sz, en, anim in [(-0.29, "f", "limb_l" if sx < 0 else "limb_r"), (0.29, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"cow_leg_{en}_{sn}", (sx * 0.17, 0.18, sz), (0.13, 0.28, 0.13), "#5c3624", anim, (sx * 0.17, 0.32, sz), bevel=0.015)
            add_box_part(col, f"cow_hoof_{en}_{sn}", (sx * 0.17, 0.03, sz), (0.135, 0.065, 0.14), "#2e2520", anim, (sx * 0.17, 0.32, sz))
    creatures["cow"] = export_collection(col)

    # 2. Pig (beveled plump body, curly tail, sculpted snout, floppy ears, rosy cheeks, hooves)
    col = bpy.data.collections.new("pig")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "pig_body", (0, 0.50, 0), (0.56, 0.44, 0.84), "#f096a2", bevel=0.05)
    add_box_part(col, "pig_belly", (0, 0.285, 0), (0.46, 0.05, 0.70), "#e28290", bevel=0.015)
    add_box_part(col, "pig_tail_a", (0, 0.56, 0.44), (0.055, 0.06, 0.07), "#df7988", "tail", (0, 0.56, 0.42), rot_deg=(25, 0, 0))
    add_box_part(col, "pig_tail_b", (0.03, 0.61, 0.47), (0.05, 0.055, 0.05), "#d46c7b", "tail", (0, 0.56, 0.42))
    add_box_part(col, "pig_head", (0, 0.68, -0.46), (0.42, 0.40, 0.40), "#f096a2", bevel=0.045)
    add_box_part(col, "pig_snout", (0, 0.59, -0.69), (0.24, 0.15, 0.11), "#de7b8b", bevel=0.025)
    add_box_part(col, "pig_nostril_l", (-0.06, 0.59, -0.748), (0.04, 0.05, 0.015), "#8c3d4b")
    add_box_part(col, "pig_nostril_r", (0.06, 0.59, -0.748), (0.04, 0.05, 0.015), "#8c3d4b")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"pig_ear_{sn}", (sx * 0.22, 0.84, -0.42), (0.09, 0.11, 0.10), "#e5818f", rot_deg=(12, 0, sx * -24), taper=(0.65, 0.7))
        add_box_part(col, f"pig_cheek_{sn}", (sx * 0.16, 0.63, -0.655), (0.07, 0.05, 0.02), "#f5aeb8")
        add_box_part(col, f"pig_eye_w_{sn}", (sx * 0.14, 0.74, -0.662), (0.075, 0.055, 0.015), "#ffffff")
        add_box_part(col, f"pig_eye_{sn}", (sx * 0.15, 0.74, -0.670), (0.04, 0.045, 0.015), "#181613")
        for sz, en, anim in [(-0.27, "f", "limb_l" if sx < 0 else "limb_r"), (0.27, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"pig_leg_{en}_{sn}", (sx * 0.17, 0.16, sz), (0.14, 0.26, 0.14), "#ea8896", anim, (sx * 0.17, 0.30, sz), bevel=0.015)
            add_box_part(col, f"pig_hoof_{en}_{sn}", (sx * 0.17, 0.03, sz), (0.145, 0.06, 0.145), "#b5606e", anim, (sx * 0.17, 0.30, sz))
    creatures["pig"] = export_collection(col)

    # 3. Chicken (beveled feathered body, layered fanned tail, serrated comb, sculpted beak, webbed feet)
    col = bpy.data.collections.new("chicken")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "chk_body", (0, 0.48, 0.02), (0.44, 0.36, 0.62), "#fffaf0", bevel=0.05)
    add_box_part(col, "chk_tail_c", (0, 0.62, 0.37), (0.12, 0.20, 0.14), "#f0e6d2", rot_deg=(-28, 0, 0), taper=(0.5, 0.5))
    add_box_part(col, "chk_tail_l", (-0.11, 0.59, 0.36), (0.10, 0.16, 0.12), "#e6dac2", rot_deg=(-22, 16, 0), taper=(0.5, 0.5))
    add_box_part(col, "chk_tail_r", (0.11, 0.59, 0.36), (0.10, 0.16, 0.12), "#e6dac2", rot_deg=(-22, -16, 0), taper=(0.5, 0.5))
    add_box_part(col, "chk_wing_l", (-0.25, 0.49, 0.02), (0.08, 0.25, 0.48), "#eadfc4", "wing_l", (-0.22, 0.60, 0.02), bevel=0.015)
    add_box_part(col, "chk_wing_r", (0.25, 0.49, 0.02), (0.08, 0.25, 0.48), "#eadfc4", "wing_r", (0.22, 0.60, 0.02), bevel=0.015)
    add_box_part(col, "chk_head", (0, 0.76, -0.30), (0.28, 0.30, 0.28), "#fffaf0", bevel=0.035)
    add_box_part(col, "chk_comb_1", (0, 0.94, -0.34), (0.05, 0.10, 0.07), "#de3333", taper=(0.5, 0.5))
    add_box_part(col, "chk_comb_2", (0, 0.96, -0.27), (0.05, 0.12, 0.07), "#eb4040", taper=(0.5, 0.5))
    add_box_part(col, "chk_comb_3", (0, 0.92, -0.20), (0.045, 0.08, 0.06), "#c92a2a", taper=(0.5, 0.5))
    add_box_part(col, "chk_beak_top", (0, 0.75, -0.49), (0.15, 0.06, 0.17), "#f7b82d", taper=(0.4, 0.5))
    add_box_part(col, "chk_beak_bot", (0, 0.70, -0.46), (0.12, 0.04, 0.12), "#e09c1e", taper=(0.5, 0.5))
    add_box_part(col, "chk_wattle", (0, 0.63, -0.45), (0.085, 0.11, 0.07), "#de3333", bevel=0.015)
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"chk_eye_{sn}", (sx * 0.09, 0.81, -0.442), (0.05, 0.05, 0.02), "#181613")
        add_box_part(col, f"chk_leg_{sn}", (sx * 0.11, 0.16, 0), (0.055, 0.28, 0.055), "#f7b82d", f"limb_{sn}", (sx * 0.11, 0.30, 0))
        add_box_part(col, f"chk_foot_{sn}", (sx * 0.11, 0.02, -0.04), (0.13, 0.04, 0.16), "#e09c1e", f"limb_{sn}", (sx * 0.11, 0.30, 0))
    creatures["chicken"] = export_collection(col)

    # 4. Sheep (beveled fluffy wool puffs, drooping ears, pink nose, wool leg cuffs)
    col = bpy.data.collections.new("sheep")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "shp_wool", (0, 0.54, 0), (0.64, 0.52, 0.90), "#f5f0e6", bevel=0.06)
    add_box_part(col, "shp_puff_top", (0, 0.81, -0.05), (0.50, 0.09, 0.66), "#fffaf2", bevel=0.03)
    add_box_part(col, "shp_puff_l", (-0.33, 0.56, 0.04), (0.06, 0.36, 0.68), "#f0e9dc", bevel=0.02)
    add_box_part(col, "shp_puff_r", (0.33, 0.56, 0.04), (0.06, 0.36, 0.68), "#f0e9dc", bevel=0.02)
    add_box_part(col, "shp_tail", (0, 0.56, 0.48), (0.17, 0.17, 0.11), "#ebe3d5", bevel=0.03)
    add_box_part(col, "shp_head", (0, 0.75, -0.49), (0.34, 0.34, 0.36), "#63534b", bevel=0.035)
    add_box_part(col, "shp_crown", (0, 0.92, -0.45), (0.39, 0.13, 0.37), "#f5f0e6", bevel=0.03)
    add_box_part(col, "shp_nose", (0, 0.65, -0.672), (0.16, 0.09, 0.035), "#e2a2ab", bevel=0.01)
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"shp_ear_{sn}", (sx * 0.20, 0.80, -0.46), (0.11, 0.07, 0.08), "#53453f", rot_deg=(0, 0, sx * -24), taper=(0.65, 0.7))
        add_box_part(col, f"shp_eye_w_{sn}", (sx * 0.11, 0.79, -0.672), (0.07, 0.05, 0.015), "#ffffff")
        add_box_part(col, f"shp_eye_{sn}", (sx * 0.11, 0.79, -0.680), (0.04, 0.045, 0.015), "#181613")
        for sz, en, anim in [(-0.27, "f", "limb_l" if sx < 0 else "limb_r"), (0.27, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"shp_cuff_{en}_{sn}", (sx * 0.17, 0.27, sz), (0.16, 0.13, 0.16), "#f5f0e6", anim, (sx * 0.17, 0.32, sz), bevel=0.02)
            add_box_part(col, f"shp_leg_{en}_{sn}", (sx * 0.17, 0.12, sz), (0.12, 0.24, 0.12), "#695850", anim, (sx * 0.17, 0.32, sz), bevel=0.012)
    creatures["sheep"] = export_collection(col)

    # 5. Zombie (beveled sculpted head/torso, hair tufts, torn tunic, bronze belt buckle, cuffed boots)
    col = bpy.data.collections.new("zombie")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "zmb_head", (0, 0.855, 0), (0.30, 0.29, 0.30), "#6a994d", bevel=0.025)
    add_box_part(col, "zmb_hair", (0, 0.995, 0.02), (0.315, 0.055, 0.315), "#426330", bevel=0.012)
    add_box_part(col, "zmb_brow", (0, 0.91, -0.153), (0.24, 0.045, 0.025), "#547c3c")
    add_box_part(col, "zmb_eye_l", (-0.075, 0.86, -0.155), (0.06, 0.04, 0.02), "#141814")
    add_box_part(col, "zmb_eye_r", (0.075, 0.86, -0.155), (0.06, 0.04, 0.02), "#141814")
    add_box_part(col, "zmb_mouth", (0, 0.77, -0.155), (0.13, 0.045, 0.02), "#3b592b")
    add_box_part(col, "zmb_torso", (0, 0.54, 0), (0.29, 0.34, 0.16), "#228d90", bevel=0.02)
    add_box_part(col, "zmb_tear", (0.05, 0.46, -0.083), (0.10, 0.10, 0.015), "#6a994d")
    add_box_part(col, "zmb_belt", (0, 0.37, 0), (0.305, 0.055, 0.175), "#3b2c22")
    add_box_part(col, "zmb_buckle", (0, 0.37, -0.092), (0.07, 0.05, 0.018), "#c99b42")
    for sx, sn, anim_a, anim_l in [(-1, "l", "limb_l", "limb_r"), (1, "r", "limb_r", "limb_l")]:
        add_box_part(col, f"zmb_sleeve_{sn}", (sx * 0.20, 0.62, -0.04), (0.125, 0.125, 0.16), "#228d90", anim_a, (sx * 0.20, 0.64, 0), bevel=0.015)
        add_box_part(col, f"zmb_arm_{sn}", (sx * 0.20, 0.62, -0.22), (0.105, 0.105, 0.28), "#6a994d", anim_a, (sx * 0.20, 0.64, 0), bevel=0.012)
        add_box_part(col, f"zmb_leg_{sn}", (sx * 0.08, 0.20, 0), (0.12, 0.30, 0.12), "#374d94", anim_l, (sx * 0.08, 0.36, 0), bevel=0.012)
        add_box_part(col, f"zmb_boot_{sn}", (sx * 0.08, 0.04, -0.01), (0.13, 0.085, 0.15), "#303038", anim_l, (sx * 0.08, 0.36, 0), bevel=0.012)
    creatures["zombie"] = export_collection(col)

    # 6. Skeleton (beveled skull, jaw, 4-rib cage, collarbones, arrow-filled quiver, recurve bow)
    col = bpy.data.collections.new("skeleton")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "skl_head", (0, 0.86, 0), (0.28, 0.27, 0.28), "#eee8d7", bevel=0.03)
    add_box_part(col, "skl_eye_l", (-0.07, 0.87, -0.143), (0.065, 0.055, 0.02), "#181613")
    add_box_part(col, "skl_eye_r", (0.07, 0.87, -0.143), (0.065, 0.055, 0.02), "#181613")
    add_box_part(col, "skl_nose", (0, 0.81, -0.143), (0.04, 0.045, 0.02), "#2a2622")
    add_box_part(col, "skl_jaw", (0, 0.75, -0.143), (0.18, 0.035, 0.02), "#545049")
    add_box_part(col, "skl_spine", (0, 0.54, 0.02), (0.06, 0.36, 0.06), "#d8d1c0")
    for i, ry in enumerate([0.67, 0.60, 0.53, 0.46]):
        add_box_part(col, f"skl_rib_{i}", (0, ry, -0.01), (0.26 - i * 0.01, 0.04, 0.13), "#eee8d7", bevel=0.008)
    add_box_part(col, "skl_pelvis", (0, 0.38, 0), (0.25, 0.065, 0.115), "#d8d1c0", bevel=0.012)
    add_cyl_part(col, "skl_quiver", (-0.06, 0.58, 0.11), 0.048, 0.056, 0.25, "#7a4d2b", segments=6, rot_deg=(0, 0, 18))
    add_box_part(col, "skl_qv_fletch", (-0.09, 0.73, 0.11), (0.07, 0.06, 0.05), "#f2eee6", rot_deg=(0, 0, 18))
    add_box_part(col, "skl_arm_l", (-0.18, 0.63, -0.16), (0.06, 0.06, 0.42), "#eee8d7", "limb_l", (-0.18, 0.64, 0))
    add_box_part(col, "skl_arm_r", (0.18, 0.63, -0.16), (0.06, 0.06, 0.42), "#eee8d7", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_bow_mid", (0.18, 0.63, -0.39), (0.036, 0.15, 0.045), "#8c4d24", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_bow_top", (0.18, 0.75, -0.34), (0.032, 0.14, 0.04), "#a86234", "limb_r", (0.18, 0.64, 0), rot_deg=(30, 0, 0))
    add_box_part(col, "skl_bow_bot", (0.18, 0.51, -0.34), (0.032, 0.14, 0.04), "#a86234", "limb_r", (0.18, 0.64, 0), rot_deg=(-30, 0, 0))
    add_box_part(col, "skl_bow_str", (0.18, 0.63, -0.29), (0.012, 0.36, 0.012), "#e6e2da", "limb_r", (0.18, 0.64, 0))
    add_box_part(col, "skl_leg_l", (-0.08, 0.18, 0), (0.06, 0.36, 0.06), "#eee8d7", "limb_r", (-0.08, 0.36, 0))
    add_box_part(col, "skl_leg_r", (0.08, 0.18, 0), (0.06, 0.36, 0.06), "#eee8d7", "limb_l", (0.08, 0.36, 0))
    creatures["skeleton"] = export_collection(col)

    # 7. Spider (beveled striped abdomen, thorax, curved fangs, 8 glowing emissive red eyes, spiny legs)
    col = bpy.data.collections.new("spider")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "spd_abdomen", (0, 0.50, 0.28), (0.82, 0.54, 0.84), "#26212e", bevel=0.09)
    add_box_part(col, "spd_stripe_1", (0, 0.772, 0.16), (0.58, 0.02, 0.12), "#5c2b3e")
    add_box_part(col, "spd_stripe_2", (0, 0.772, 0.40), (0.48, 0.02, 0.12), "#5c2b3e")
    add_box_part(col, "spd_thorax", (0, 0.45, -0.14), (0.48, 0.34, 0.26), "#1d1824", bevel=0.05)
    add_box_part(col, "spd_head", (0, 0.44, -0.42), (0.58, 0.42, 0.46), "#211c29", bevel=0.06)
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"spd_fang_{sn}", (sx * 0.11, 0.28, -0.68), (0.09, 0.15, 0.10), "#141019", taper=(0.3, 0.3), rot_deg=(180, 0, sx * 10))
        add_box_part(col, f"spd_eye_m_{sn}", (sx * 0.11, 0.51, -0.652), (0.10, 0.08, 0.025), "#ff1936", emissive=True)
        add_box_part(col, f"spd_eye_s_{sn}", (sx * 0.23, 0.54, -0.635), (0.06, 0.06, 0.025), "#e0162f", emissive=True)
        add_box_part(col, f"spd_eye_b_{sn}", (sx * 0.18, 0.42, -0.648), (0.055, 0.05, 0.025), "#ff3b52", emissive=True)
        add_box_part(col, f"spd_eye_t_{sn}", (sx * 0.06, 0.59, -0.640), (0.045, 0.045, 0.02), "#ff3b52", emissive=True)
        for i in range(4):
            lz = i * 0.29 - 0.46
            anim = "limb_l" if (i % 2 == 0) == (sx < 0) else "limb_r"
            add_box_part(col, f"spd_leg_up_{sn}_{i}", (sx * 0.52, 0.42, lz), (0.52, 0.09, 0.09), "#2c2636", anim, (sx * 0.24, 0.38, lz), rot_deg=(0, 0, sx * 22))
            add_box_part(col, f"spd_leg_dn_{sn}_{i}", (sx * 0.80, 0.20, lz), (0.085, 0.42, 0.085), "#1b1721", anim, (sx * 0.24, 0.38, lz), rot_deg=(0, 0, sx * -10), taper=(0.55, 0.55))
    creatures["spider"] = export_collection(col)

    # 8. Creeper (beveled organic mottled camo torso/head, recessed face, clawed feet)
    col = bpy.data.collections.new("creeper")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "crp_torso", (0, 0.45, 0), (0.42, 0.46, 0.30), "#3ea642", bevel=0.03)
    add_box_part(col, "crp_patch_1", (-0.11, 0.53, -0.152), (0.14, 0.14, 0.015), "#2d8231")
    add_box_part(col, "crp_patch_2", (0.10, 0.36, -0.152), (0.16, 0.14, 0.015), "#54bd58")
    add_box_part(col, "crp_patch_3", (0.06, 0.56, 0.152), (0.16, 0.16, 0.015), "#2d8231")
    add_box_part(col, "crp_head", (0, 0.83, 0), (0.42, 0.34, 0.40), "#48b54c", bevel=0.035)
    add_box_part(col, "crp_crown", (0.08, 1.002, 0.04), (0.20, 0.015, 0.20), "#318a35")
    add_box_part(col, "crp_eye_l", (-0.095, 0.87, -0.202), (0.09, 0.085, 0.02), "#141614")
    add_box_part(col, "crp_eye_r", (0.095, 0.87, -0.202), (0.09, 0.085, 0.02), "#141614")
    add_box_part(col, "crp_nose", (0, 0.80, -0.202), (0.09, 0.07, 0.02), "#141614")
    add_box_part(col, "crp_frown_l", (-0.07, 0.74, -0.202), (0.06, 0.09, 0.02), "#141614")
    add_box_part(col, "crp_frown_r", (0.07, 0.74, -0.202), (0.06, 0.09, 0.02), "#141614")
    for sx, sn in [(-1, "l"), (1, "r")]:
        for sz, en, anim in [(-0.17, "f", "limb_l" if sx < 0 else "limb_r"), (0.17, "b", "limb_r" if sx < 0 else "limb_l")]:
            add_box_part(col, f"crp_leg_{en}_{sn}", (sx * 0.13, 0.12, sz), (0.15, 0.24, 0.15), "#39963d", anim, (sx * 0.13, 0.24, sz), bevel=0.018)
            add_box_part(col, f"crp_claw_{en}_{sn}", (sx * 0.13, 0.02, sz), (0.155, 0.045, 0.155), "#266e29", anim, (sx * 0.13, 0.24, sz))
    creatures["creeper"] = export_collection(col)

    # 9. Blaze (beveled glowing fiery head, spiked molten crown, faceted plasma core, 8 tapered orbiting rods)
    col = bpy.data.collections.new("blaze")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "blaze_head", (0, 0.78, 0), (0.28, 0.28, 0.28), "#f5b82e", "bob", emissive=True, bevel=0.03)
    add_box_part(col, "blaze_crown", (0, 0.94, 0), (0.23, 0.07, 0.23), "#ff6a00", "bob", emissive=True, taper=(0.65, 0.65))
    add_box_part(col, "blaze_visor", (0, 0.79, -0.142), (0.24, 0.08, 0.018), "#80300a", "bob")
    add_box_part(col, "blaze_eye_l", (-0.07, 0.79, -0.152), (0.06, 0.05, 0.016), "#fff8c8", "bob", emissive=True)
    add_box_part(col, "blaze_eye_r", (0.07, 0.79, -0.152), (0.06, 0.05, 0.016), "#fff8c8", "bob", emissive=True)
    add_gem_part(col, "blaze_core", (0, 0.45, 0), (0.20, 0.36, 0.20), "#ff6a00", "bob", emissive=True)
    add_cyl_part(col, "blaze_smoke", (0, 0.30, 0), 0.12, 0.07, 0.16, "#473b35", segments=6, anim="bob")
    for i in range(4):
        ang = i * math.pi * 0.5
        rx, rz = math.cos(ang) * 0.30, math.sin(ang) * 0.30
        add_box_part(col, f"blaze_rod_hi_{i}", (rx, 0.62, rz), (0.06, 0.29, 0.06), "#ffd43b", "orbit", (0, 0.62, 0), ang, emissive=True, taper=(0.65, 0.65))
    for i in range(4):
        ang = i * math.pi * 0.5 + math.pi * 0.25
        rx, rz = math.cos(ang) * 0.22, math.sin(ang) * 0.22
        add_box_part(col, f"blaze_rod_lo_{i}", (rx, 0.28, rz), (0.055, 0.24, 0.055), "#ff6a00", "orbit_rev", (0, 0.28, 0), ang, emissive=True, taper=(0.65, 0.65))
    creatures["blaze"] = export_collection(col)

    # 10. Ghast (beveled billowing ghostly body, weeping tear streaks, glowing crimson eyes, 9 tapered tentacles)
    col = bpy.data.collections.new("ghast")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "ghast_body", (0, 0.68, 0), (0.76, 0.64, 0.76), "#efece7", "bob", bevel=0.07)
    add_box_part(col, "ghast_top", (0, 1.005, 0), (0.64, 0.045, 0.64), "#e0dcd6", "bob", bevel=0.02)
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"ghast_tear_{sn}", (sx * 0.19, 0.62, -0.382), (0.06, 0.20, 0.015), "#c9c4be", "bob")
        add_box_part(col, f"ghast_eye_{sn}", (sx * 0.19, 0.73, -0.386), (0.14, 0.065, 0.02), "#2a262a", "bob")
        add_box_part(col, f"ghast_glow_{sn}", (sx * 0.19, 0.73, -0.394), (0.065, 0.032, 0.016), "#ff3333", "bob", emissive=True)
    add_box_part(col, "ghast_mouth", (0, 0.54, -0.386), (0.16, 0.14, 0.02), "#8c2b32", "bob")
    add_box_part(col, "ghast_mouth_in", (0, 0.54, -0.394), (0.10, 0.08, 0.016), "#ff5522", "bob", emissive=True)
    for idx, (tx, tz) in enumerate([
        (-0.24, -0.22), (0.0, -0.24), (0.24, -0.22),
        (-0.26, 0.0), (0.0, 0.0), (0.26, 0.0),
        (-0.22, 0.24), (0.0, 0.22), (0.22, 0.24),
    ]):
        length = 0.35 + (idx % 3) * 0.05
        add_box_part(col, f"ghast_tent_{idx}", (tx, 0.36 - length * 0.5, tz), (0.075, length, 0.075), "#d7d2cc", "tentacle", (tx, 0.36, tz), idx * 0.7, taper=(0.55, 0.55))
    creatures["ghast"] = export_collection(col)

    # 11. Zombified Piglin (beveled skull/snout, curved tusks, gold ear-ring, leather pauldrons, ornate golden sword)
    col = bpy.data.collections.new("zombified_piglin")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "zp_head", (0, 0.85, 0), (0.28, 0.26, 0.28), "#e39aa5", bevel=0.025)
    add_box_part(col, "zp_rot", (0.08, 0.87, -0.01), (0.14, 0.18, 0.29), "#6a994d")
    add_box_part(col, "zp_skull", (0.09, 0.90, -0.03), (0.10, 0.10, 0.295), "#dfd8c8")
    add_box_part(col, "zp_snout", (0, 0.80, -0.155), (0.14, 0.09, 0.05), "#cf7a89", bevel=0.012)
    add_box_part(col, "zp_tusk_l", (-0.06, 0.77, -0.18), (0.03, 0.06, 0.03), "#fff8e8", taper=(0.35, 0.35))
    add_box_part(col, "zp_tusk_r", (0.06, 0.77, -0.18), (0.03, 0.06, 0.03), "#fff8e8", taper=(0.35, 0.35))
    add_box_part(col, "zp_ear_l", (-0.17, 0.85, 0), (0.05, 0.12, 0.09), "#e39aa5", rot_deg=(0, 0, -18))
    add_box_part(col, "zp_earring", (-0.19, 0.79, -0.01), (0.03, 0.03, 0.03), "#ffd43b")
    add_box_part(col, "zp_ear_r", (0.17, 0.85, 0), (0.05, 0.12, 0.09), "#6a994d", rot_deg=(0, 0, 18))
    add_box_part(col, "zp_eye_l", (-0.07, 0.88, -0.146), (0.05, 0.04, 0.02), "#181613")
    add_box_part(col, "zp_eye_r", (0.07, 0.88, -0.146), (0.05, 0.04, 0.02), "#ff3333", emissive=True)
    add_box_part(col, "zp_torso", (0, 0.54, 0), (0.28, 0.36, 0.16), "#7c5840", bevel=0.02)
    add_box_part(col, "zp_belt", (0, 0.38, 0), (0.295, 0.06, 0.175), "#4a3325")
    add_box_part(col, "zp_buckle", (0, 0.38, -0.092), (0.065, 0.055, 0.018), "#f7c52d")
    add_box_part(col, "zp_arm_l", (-0.20, 0.58, -0.12), (0.11, 0.11, 0.36), "#e39aa5", "limb_l", (-0.20, 0.64, 0), bevel=0.015)
    add_box_part(col, "zp_arm_r", (0.20, 0.58, -0.12), (0.11, 0.11, 0.36), "#6a994d", "limb_r", (0.20, 0.64, 0), bevel=0.015)
    add_box_part(col, "zp_guard", (0.20, 0.60, -0.30), (0.15, 0.055, 0.045), "#c98f16", "limb_r", (0.20, 0.64, 0), bevel=0.01)
    add_box_part(col, "zp_sword", (0.20, 0.62, -0.50), (0.036, 0.065, 0.36), "#ffd43b", "limb_r", (0.20, 0.64, 0), bevel=0.01)
    add_box_part(col, "zp_leg_l", (-0.08, 0.18, 0), (0.11, 0.36, 0.11), "#5c4232", "limb_r", (-0.08, 0.36, 0), bevel=0.012)
    add_box_part(col, "zp_leg_r", (0.08, 0.18, 0), (0.11, 0.36, 0.11), "#5c4232", "limb_l", (0.08, 0.36, 0), bevel=0.012)
    creatures["zombified_piglin"] = export_collection(col)

    # 12. Enderman (sleek beveled tall dark figure, glowing layered violet eyes, glowing rune chest, tapered limbs)
    col = bpy.data.collections.new("enderman")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "em_head", (0, 0.90, 0), (0.20, 0.19, 0.20), "#16141a", bevel=0.02)
    add_box_part(col, "em_jaw", (0, 0.815, -0.01), (0.19, 0.04, 0.19), "#100e14")
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"em_eye_o_{sn}", (sx * 0.055, 0.90, -0.104), (0.062, 0.026, 0.015), "#f2b8ff", emissive=True)
        add_box_part(col, f"em_eye_i_{sn}", (sx * 0.055, 0.90, -0.108), (0.028, 0.026, 0.015), "#d933ff", emissive=True)
    add_box_part(col, "em_torso", (0, 0.66, 0), (0.20, 0.28, 0.11), "#1c1922", bevel=0.018)
    add_box_part(col, "em_rune", (0, 0.70, -0.058), (0.08, 0.09, 0.014), "#a020f0", emissive=True)
    add_box_part(col, "em_arm_l", (-0.14, 0.48, 0), (0.055, 0.54, 0.055), "#16141a", "limb_l", (-0.14, 0.75, 0), taper=(0.7, 0.7))
    add_box_part(col, "em_arm_r", (0.14, 0.48, 0), (0.055, 0.54, 0.055), "#16141a", "limb_r", (0.14, 0.75, 0), taper=(0.7, 0.7))
    add_box_part(col, "em_leg_l", (-0.06, 0.26, 0), (0.055, 0.52, 0.055), "#16141a", "limb_r", (-0.06, 0.52, 0), taper=(0.75, 0.75))
    add_box_part(col, "em_leg_r", (0.06, 0.26, 0), (0.055, 0.52, 0.055), "#16141a", "limb_l", (0.06, 0.52, 0), taper=(0.75, 0.75))
    creatures["enderman"] = export_collection(col)

    # 13. Ender Dragon (sculpted mythic boss: beveled armored body, glowing violet chest core, fangs,
    #     articulated jaw, sweeping horns, beveled wing spars + claws, spiked tail + spade fin)
    col = bpy.data.collections.new("ender_dragon")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "ed_torso", (0, 0.52, 0.05), (0.54, 0.42, 1.18), "#1a1721", bevel=0.06)
    add_box_part(col, "ed_belly", (0, 0.30, 0.05), (0.42, 0.05, 1.02), "#2d273b", bevel=0.02)
    add_gem_part(col, "ed_core", (0, 0.36, -0.38), (0.20, 0.16, 0.20), "#d933ff", emissive=True)
    for i, sz in enumerate([-0.34, 0.0, 0.34]):
        add_box_part(col, f"ed_spine_{i}", (0, 0.79, sz), (0.08, 0.18, 0.18), "#534866", taper=(0.25, 0.4))
    add_box_part(col, "ed_neck_1", (0, 0.56, -0.72), (0.25, 0.25, 0.42), "#211d29", bevel=0.035)
    add_box_part(col, "ed_neck_2", (0, 0.62, -1.08), (0.22, 0.22, 0.36), "#211d29", bevel=0.03)
    add_box_part(col, "ed_neck_crest", (0, 0.78, -0.90), (0.06, 0.12, 0.50), "#534866", taper=(0.3, 0.7))
    add_box_part(col, "ed_head", (0, 0.66, -1.44), (0.38, 0.32, 0.46), "#18151f", bevel=0.045)
    add_box_part(col, "ed_snout", (0, 0.65, -1.80), (0.24, 0.15, 0.34), "#252030", bevel=0.025)
    add_box_part(col, "ed_nostril_l", (-0.07, 0.73, -1.91), (0.04, 0.045, 0.05), "#494059")
    add_box_part(col, "ed_nostril_r", (0.07, 0.73, -1.91), (0.04, 0.045, 0.05), "#494059")
    add_box_part(col, "ed_fang_l", (-0.08, 0.55, -1.90), (0.035, 0.08, 0.035), "#ebe5f5", taper=(0.2, 0.2), rot_deg=(180, 0, 0))
    add_box_part(col, "ed_fang_r", (0.08, 0.55, -1.90), (0.035, 0.08, 0.035), "#ebe5f5", taper=(0.2, 0.2), rot_deg=(180, 0, 0))
    add_box_part(col, "ed_jaw", (0, 0.52, -1.74), (0.22, 0.08, 0.32), "#18151f", bevel=0.015)
    for sx, sn in [(-1, "l"), (1, "r")]:
        add_box_part(col, f"ed_eye_{sn}", (sx * 0.192, 0.70, -1.52), (0.03, 0.075, 0.12), "#ff4dff", emissive=True)
        add_box_part(col, f"ed_horn_{sn}", (sx * 0.13, 0.89, -1.28), (0.07, 0.22, 0.18), "#5a506e", rot_deg=(-28, 0, sx * -12), taper=(0.22, 0.25))
        add_box_part(col, f"ed_spar_{sn}", (sx * 1.15, 0.69, -0.34), (2.00, 0.085, 0.095), "#4f4661", f"wing_{sn}", (sx * 0.26, 0.66, -0.05), bevel=0.015)
        add_box_part(col, f"ed_wclaw_{sn}", (sx * 1.40, 0.72, -0.45), (0.06, 0.06, 0.18), "#cfc8dc", f"wing_{sn}", (sx * 0.26, 0.66, -0.05), taper=(0.3, 0.3))
        add_box_part(col, f"ed_wing_{sn}_in", (sx * 0.85, 0.66, -0.02), (1.18, 0.04, 0.74), "#272233", f"wing_{sn}", (sx * 0.26, 0.66, -0.05))
        add_box_part(col, f"ed_wing_{sn}_out", (sx * 1.88, 0.66, 0.04), (0.98, 0.035, 0.58), "#382f4a", f"wing_{sn}", (sx * 0.26, 0.66, -0.05))
        add_box_part(col, f"ed_leg_f_{sn}", (sx * 0.22, 0.24, -0.32), (0.14, 0.30, 0.14), "#1d1924", bevel=0.02)
        add_box_part(col, f"ed_leg_b_{sn}", (sx * 0.22, 0.22, 0.38), (0.16, 0.34, 0.16), "#1d1924", bevel=0.02)
    for i in range(4):
        tz = 0.82 + i * 0.36
        tw = 0.24 - i * 0.035
        add_box_part(col, f"ed_tail_{i}", (0, 0.52 - i * 0.03, tz), (tw, tw, 0.34), "#1f1b28", "tail", (0, 0.52, 0.65), i * 0.5, bevel=0.02)
        add_box_part(col, f"ed_tail_fin_{i}", (0, 0.52 - i * 0.03 + tw * 0.65, tz), (0.05, 0.11, 0.16), "#534866", "tail", (0, 0.52, 0.65), i * 0.5, taper=(0.3, 0.4))
    add_gem_part(col, "ed_tail_spade", (0, 0.40, 2.26), (0.28, 0.08, 0.34), "#494059", "tail", (0, 0.52, 0.65), 2.0)
    creatures["ender_dragon"] = export_collection(col)

    return creatures


def build_tools():
    """Build fancy sculpted 3D held tool, weapon, bow, flint-and-steel, and cylindrical bucket models."""
    tools = {}
    tiers = {
        "WOOD": ("#b88248", "#825529", "#d9aa73", "#5c3b1c"),
        "STONE": ("#8f949c", "#64686e", "#b8bec7", "#484b50"),
        "IRON": ("#d5e0e6", "#95a3ab", "#f5fbff", "#5c676e"),
        "GOLD": ("#f7c52d", "#c28c0e", "#ffe885", "#946408"),
        "DIAMOND": ("#2de0d2", "#14948c", "#9efff7", "#0c6963"),
    }
    wood_handle = "#7d4f28"
    wood_grip = "#4d2d14"

    for tier, (main, dark, hi, gem) in tiers.items():
        # Pickaxe (octagonal wrapped shaft, forged socket, 3-segment curved beveled prongs)
        col = bpy.data.collections.new(f"{tier}_PICKAXE")
        bpy.context.scene.collection.children.link(col)
        add_cyl_part(col, "handle", (0.06, 0.12, 0.04), 0.024, 0.024, 0.56, wood_handle, segments=6)
        add_cyl_part(col, "grip", (0.06, -0.05, 0.04), 0.031, 0.031, 0.15, wood_grip, segments=6)
        add_gem_part(col, "pommel", (0.06, -0.15, 0.04), (0.065, 0.055, 0.065), dark)
        add_box_part(col, "collar", (0.06, 0.37, 0.04), (0.082, 0.085, 0.095), dark, bevel=0.015)
        add_box_part(col, "head_c", (0.06, 0.41, 0.04), (0.065, 0.085, 0.16), main, bevel=0.012)
        add_box_part(col, "head_f1", (0.06, 0.38, -0.10), (0.055, 0.075, 0.16), main, rot_deg=(-20, 0, 0), bevel=0.01)
        add_box_part(col, "head_f2", (0.06, 0.30, -0.23), (0.040, 0.055, 0.15), hi, rot_deg=(-40, 0, 0), taper=(0.35, 0.35))
        add_box_part(col, "head_b1", (0.06, 0.38, 0.18), (0.055, 0.075, 0.16), dark, rot_deg=(20, 0, 0), bevel=0.01)
        add_box_part(col, "head_b2", (0.06, 0.30, 0.31), (0.040, 0.055, 0.15), main, rot_deg=(40, 0, 0), taper=(0.35, 0.35))
        tools[f"{tier}_PICKAXE"] = export_collection(col)

        # Axe (octagonal wrapped shaft, forged socket, crescent double-bevel battle-axe blade + rear poll)
        col = bpy.data.collections.new(f"{tier}_AXE")
        bpy.context.scene.collection.children.link(col)
        add_cyl_part(col, "handle", (0.06, 0.12, 0.04), 0.024, 0.024, 0.56, wood_handle, segments=6)
        add_cyl_part(col, "grip", (0.06, -0.05, 0.04), 0.031, 0.031, 0.15, wood_grip, segments=6)
        add_gem_part(col, "pommel", (0.06, -0.15, 0.04), (0.065, 0.055, 0.065), dark)
        add_box_part(col, "collar", (0.06, 0.36, 0.04), (0.078, 0.125, 0.095), dark, bevel=0.015)
        add_box_part(col, "blade_in", (0.06, 0.35, -0.07), (0.058, 0.19, 0.14), main, bevel=0.012)
        add_box_part(col, "blade_edge", (0.06, 0.33, -0.18), (0.028, 0.26, 0.09), hi, bevel=0.008)
        add_box_part(col, "butt", (0.06, 0.37, 0.12), (0.065, 0.09, 0.075), dark, taper=(0.6, 0.6))
        tools[f"{tier}_AXE"] = export_collection(col)

        # Shovel (octagonal shaft, forged collar, beveled sculpted spade with ridge)
        col = bpy.data.collections.new(f"{tier}_SHOVEL")
        bpy.context.scene.collection.children.link(col)
        add_cyl_part(col, "handle", (0.06, 0.10, 0.04), 0.023, 0.023, 0.54, wood_handle, segments=6)
        add_cyl_part(col, "grip", (0.06, -0.06, 0.04), 0.030, 0.030, 0.13, wood_grip, segments=6)
        add_box_part(col, "collar", (0.06, 0.36, 0.04), (0.072, 0.065, 0.072), dark, bevel=0.012)
        add_box_part(col, "spade_base", (0.06, 0.45, 0.04), (0.145, 0.145, 0.042), main, bevel=0.01)
        add_box_part(col, "spade_ridge", (0.06, 0.45, 0.04), (0.036, 0.14, 0.056), dark)
        add_box_part(col, "spade_tip", (0.06, 0.545, 0.038), (0.115, 0.085, 0.032), hi, taper=(0.3, 0.4))
        tools[f"{tier}_SHOVEL"] = export_collection(col)

        # Sword (faceted gem pommel, octagonal leather grip, swept beveled crossguard with jewel,
        #        beveled fuller blade + razor-tapered tip)
        col = bpy.data.collections.new(f"{tier}_SWORD")
        bpy.context.scene.collection.children.link(col)
        add_gem_part(col, "pommel", (0.06, -0.15, 0.04), (0.085, 0.075, 0.085), dark)
        add_cyl_part(col, "grip", (0.06, -0.03, 0.04), 0.026, 0.028, 0.19, wood_grip, segments=6)
        add_box_part(col, "guard_c", (0.06, 0.075, 0.04), (0.082, 0.058, 0.14), dark, bevel=0.012)
        add_box_part(col, "guard_f", (0.06, 0.095, -0.065), (0.065, 0.045, 0.09), dark, rot_deg=(-22, 0, 0), taper=(0.6, 0.6))
        add_box_part(col, "guard_b", (0.06, 0.095, 0.145), (0.065, 0.045, 0.09), dark, rot_deg=(22, 0, 0), taper=(0.6, 0.6))
        add_gem_part(col, "guard_gem", (0.06, 0.075, 0.04), (0.095, 0.048, 0.055), gem, emissive=(tier == "DIAMOND"))
        add_box_part(col, "blade_lo", (0.06, 0.25, 0.04), (0.042, 0.32, 0.105), main, bevel=0.012)
        add_box_part(col, "blade_hi", (0.06, 0.47, 0.04), (0.035, 0.16, 0.085), hi, bevel=0.01)
        add_box_part(col, "blade_tip", (0.06, 0.585, 0.04), (0.028, 0.10, 0.08), hi, taper=(0.15, 0.12))
        add_box_part(col, "fuller", (0.06, 0.29, 0.04), (0.048, 0.30, 0.028), dark)
        tools[f"{tier}_SWORD"] = export_collection(col)

    # Bow (seamless point-to-point C-curved stave with bronze bindings, bone tips, 2-segment string, slim arrow)
    col = bpy.data.collections.new("BOW")
    bpy.context.scene.collection.children.link(col)

    def add_bow_seg(name, y0, z0, y1, z1, width, depth, color):
        dy, dz = y1 - y0, z1 - z0
        length = math.hypot(dy, dz) + 0.016
        rx_deg = math.degrees(math.atan2(dz, dy))
        add_box_part(col, name, (0.06, (y0 + y1) * 0.5, (z0 + z1) * 0.5),
                     (width, length, depth), color, rot_deg=(rx_deg, 0, 0), bevel=0.006)

    add_box_part(col, "bow_grip", (0.06, 0.14, -0.08), (0.044, 0.13, 0.048), "#4f3118", bevel=0.008)
    add_box_part(col, "bow_band_u", (0.06, 0.205, -0.078), (0.048, 0.022, 0.052), "#c99b42")
    add_box_part(col, "bow_band_d", (0.06, 0.075, -0.078), (0.048, 0.022, 0.052), "#c99b42")
    add_bow_seg("bow_up1", 0.20, -0.08, 0.30, -0.055, 0.038, 0.042, "#8c562b")
    add_bow_seg("bow_up2", 0.30, -0.055, 0.39, 0.005, 0.034, 0.038, "#a66a38")
    add_bow_seg("bow_up3", 0.39, 0.005, 0.45, 0.105, 0.030, 0.034, "#c2844c")
    add_box_part(col, "bow_tip_u", (0.06, 0.45, 0.105), (0.034, 0.034, 0.038), "#ebe5d8", bevel=0.006)
    add_bow_seg("bow_dn1", 0.08, -0.08, -0.02, -0.055, 0.038, 0.042, "#8c562b")
    add_bow_seg("bow_dn2", -0.02, -0.055, -0.11, 0.005, 0.034, 0.038, "#a66a38")
    add_bow_seg("bow_dn3", -0.11, 0.005, -0.17, 0.105, 0.030, 0.034, "#c2844c")
    add_box_part(col, "bow_tip_d", (0.06, -0.17, 0.105), (0.034, 0.034, 0.038), "#ebe5d8", bevel=0.006)
    add_box_part(col, "bow_string_u", (0.06, 0.295, 0.105), (0.010, 0.31, 0.010), "#f0ece4")
    add_box_part(col, "bow_string_d", (0.06, -0.015, 0.105), (0.010, 0.31, 0.010), "#f0ece4")
    add_cyl_part(col, "arrow_shaft", (0.06, 0.14, -0.075), 0.008, 0.008, 0.36, "#b5854b", segments=6, rot_deg=(90, 0, 0))
    add_gem_part(col, "arrow_tip", (0.06, 0.14, -0.275), (0.038, 0.038, 0.07), "#d6e0e6")
    add_box_part(col, "arrow_fletch", (0.06, 0.14, 0.095), (0.046, 0.046, 0.055), "#f5f2eb", bevel=0.008)
    tools["BOW"] = export_collection(col)

    # Flint and Steel (forged beveled C-striker, faceted dark flint shard, glowing emissive spark)
    col = bpy.data.collections.new("FLINT_AND_STEEL")
    bpy.context.scene.collection.children.link(col)
    add_box_part(col, "steel_base", (0.06, 0.08, 0.04), (0.05, 0.22, 0.06), "#cfd8de", bevel=0.012)
    add_box_part(col, "steel_top", (0.06, 0.20, -0.02), (0.05, 0.06, 0.16), "#e8f0f5", bevel=0.012)
    add_box_part(col, "steel_tip", (0.06, 0.14, -0.09), (0.045, 0.12, 0.05), "#9aa5ad", bevel=0.01)
    add_gem_part(col, "flint", (0.06, 0.07, -0.09), (0.075, 0.12, 0.11), "#2c2a30", rot_deg=(15, 0, 0))
    add_gem_part(col, "spark", (0.06, 0.14, -0.05), (0.05, 0.05, 0.05), "#ffaa22", emissive=True)
    tools["FLINT_AND_STEEL"] = export_collection(col)

    # Buckets (8-sided cylindrical tapered iron pail with hoops, bail handle & recessed liquid)
    for bkey, fill_hex in [("BUCKET", None), ("WATER_BUCKET", "#3a78e8"), ("LAVA_BUCKET", "#ff6a00")]:
        col = bpy.data.collections.new(bkey)
        bpy.context.scene.collection.children.link(col)
        add_cyl_part(col, "b_body", (0.0, 0.02, 0.0), 0.105, 0.135, 0.24, "#c2ccd4", segments=8)
        add_cyl_part(col, "b_hoop_b", (0.0, -0.06, 0.0), 0.114, 0.119, 0.032, "#87929c", segments=8)
        add_cyl_part(col, "b_hoop_t", (0.0, 0.115, 0.0), 0.136, 0.142, 0.035, "#e1eaf0", segments=8)
        add_box_part(col, "b_bail_l", (-0.13, 0.17, 0.03), (0.022, 0.11, 0.022), "#808991", rot_deg=(20, 0, 0))
        add_box_part(col, "b_bail_r", (0.13, 0.17, 0.03), (0.022, 0.11, 0.022), "#808991", rot_deg=(20, 0, 0))
        add_box_part(col, "b_handle", (0.0, 0.22, 0.05), (0.27, 0.028, 0.028), "#7d4f28", bevel=0.006)
        if fill_hex:
            add_cyl_part(col, "b_fill", (0.0, 0.135, 0.0), 0.118, 0.122, 0.02, fill_hex, segments=8, emissive=(bkey == "LAVA_BUCKET"))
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
