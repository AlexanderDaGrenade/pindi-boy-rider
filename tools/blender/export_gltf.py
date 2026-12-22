"""
Export a Pindi Boy Rider .blend model to a phone-friendly .glb.

Usage (headless):
  /Applications/Blender.app/Contents/MacOS/Blender -b --disable-autoexec MODEL.blend \
      --python tools/blender/export_gltf.py -- --kind car --out public/assets/models/car_mehran.glb --tris 8000

What it does:
  * converts metaballs and applies modifiers (bevels etc.)
  * flattens RGB-node colours into plain base/emission colours (glTF can't carry node graphs)
  * merges parts into a few meshes so the game has few draw calls:
      - kind car/rickshaw/truck/bike: "body" + one "wheel_*" mesh per wheel empty,
        each wheel's origin at its axle so the game can spin it
      - kind cockpit: "steer" (handlebars, mirrors, lamp, speedo, garland) + "tank"
      - kind static: one "body"
      - --parts EMPTY,EMPTY: each named empty's meshes become a separate "part_<name>"
        mesh pivoted at that empty (legs, heads, a donkey pulling a cart …)
  * decimates the body toward --tris triangles (wheels get a small fixed budget)
  * exports Y-up .glb with embedded textures
"""
import sys
import argparse
import bpy
import mathutils

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--kind", required=True, choices=["car", "rickshaw", "truck", "bike", "cockpit", "static"])
ap.add_argument("--out", required=True)
ap.add_argument("--tris", type=int, default=8000, help="target triangles for the main mesh")
ap.add_argument("--wheel-tris", type=int, default=500)
ap.add_argument("--parts", default="", help="comma-separated empty names to keep as movable parts")
ap.add_argument("--part-tris", type=int, default=900)
ap.add_argument(
    "--mesh-part",
    action="append",
    default=[],
    help="NAME=glob,glob@PIVOT_OBJECT: loose meshes to group into part_NAME, pivoted at PIVOT_OBJECT",
)
args = ap.parse_args(argv)

# Empties whose children are wheels, by naming convention in the source files
WHEEL_PREFIXES = ("wh", "fw", "rw", "cd_fw", "cd_rw", "rwi", "rwo", "w-", "w1")
COCKPIT_FIXED_PREFIXES = ("tank", "tcap")


def log(*a):
    print("[export]", *a)


def select_only(objs, active=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)


def tri_count(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


# ---------- materials: flatten RGB nodes into socket defaults ----------
def first_rgb_upstream(socket, depth=0):
    if depth > 6 or not socket.is_linked:
        return None
    node = socket.links[0].from_node
    if node.type == "RGB":
        return tuple(node.outputs[0].default_value)
    for inp in node.inputs:
        if inp.type in ("RGBA",):
            c = first_rgb_upstream(inp, depth + 1) if inp.is_linked else tuple(inp.default_value)
            if c:
                return c
    return None


for mat in bpy.data.materials:
    if not mat.use_nodes:
        continue
    for node in mat.node_tree.nodes:
        if node.type != "BSDF_PRINCIPLED":
            continue
        for name in ("Base Color", "Emission Color"):
            sock = node.inputs.get(name)
            if sock is None or not sock.is_linked:
                continue
            src = sock.links[0].from_node
            if src.type == "TEX_IMAGE":
                continue  # image textures export fine
            c = first_rgb_upstream(sock)
            if c:
                for l in list(sock.links):
                    mat.node_tree.links.remove(l)
                sock.default_value = c
        # Bump/normal from procedural nodes can't export; drop them
        nrm = node.inputs.get("Normal")
        if nrm is not None and nrm.is_linked:
            for l in list(nrm.links):
                mat.node_tree.links.remove(l)

# ---------- make everything real meshes ----------
scene = bpy.context.scene
for o in list(scene.objects):
    o.hide_set(False)
    o.hide_viewport = False

convertible = [o for o in scene.objects if o.type in ("MESH", "META", "CURVE", "SURFACE", "FONT")]
if convertible:
    select_only(convertible)
    bpy.ops.object.convert(target="MESH")
# Boolean cutters and other helpers are hidden from renders; their effect is
# already applied by the convert above, so drop them.
for o in list(scene.objects):
    if o.hide_render:
        bpy.data.objects.remove(o, do_unlink=True)

meshes = [o for o in scene.objects if o.type == "MESH"]
log("meshes after convert:", len(meshes), "tris:", sum(tri_count(o) for o in meshes))


# ---------- bake flat colours into vertex colours ----------
# Each material is a separate draw call on the phone. Plain-colour materials
# (most of them) become one shared "vc" material whose colour comes from the
# vertices. Textured, glowing and see-through materials stay separate.
def material_info(mat):
    """(keep_separate, linear_rgba) for a material."""
    if mat is None or not mat.use_nodes:
        return False, (0.8, 0.8, 0.8, 1.0)
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return True, (1, 1, 1, 1)
    base = bsdf.inputs["Base Color"]
    if base.is_linked:  # image texture (procedural colours were flattened above)
        return True, (1, 1, 1, 1)
    alpha = bsdf.inputs["Alpha"].default_value if "Alpha" in bsdf.inputs else 1.0
    strength = bsdf.inputs["Emission Strength"].default_value if "Emission Strength" in bsdf.inputs else 0.0
    ecol = bsdf.inputs["Emission Color"].default_value if "Emission Color" in bsdf.inputs else (0, 0, 0, 1)
    glowing = strength > 0 and max(ecol[0], ecol[1], ecol[2]) > 0.01
    if alpha < 0.99 or glowing:
        return True, tuple(base.default_value)
    return False, tuple(base.default_value)


vc_mat = bpy.data.materials.new("vc")
vc_mat.use_nodes = True
_bsdf = next(n for n in vc_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
_bsdf.inputs["Roughness"].default_value = 0.7
_vcol = vc_mat.node_tree.nodes.new("ShaderNodeVertexColor")
_vcol.layer_name = "Col"
vc_mat.node_tree.links.new(_vcol.outputs["Color"], _bsdf.inputs["Base Color"])

for o in meshes:
    me = o.data
    infos = [material_info(slot.material) for slot in o.material_slots] or [(False, (0.8, 0.8, 0.8, 1))]
    for a in list(me.color_attributes):
        me.color_attributes.remove(a)
    attr = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly in me.polygons:
        keep, col = infos[min(poly.material_index, len(infos) - 1)]
        c = (1, 1, 1, 1) if keep else col
        for li in poly.loop_indices:
            attr.data[li].color = c
    me.color_attributes.active_color = attr
    if not o.material_slots:
        o.data.materials.append(vc_mat)
    for slot, (keep, _) in zip(o.material_slots, infos):
        if not keep:
            slot.material = vc_mat


def root_child_of(o, root):
    """Top-level child of root (under the model's root empty) that o lives under."""
    while o.parent is not None and o.parent != root:
        o = o.parent
    return o


roots = [o for o in scene.objects if o.parent is None and o.type == "EMPTY"]
root = roots[0] if roots else None

groups = {}  # name -> (meshes, pivot world location or None)
if args.kind == "cockpit":
    fixed, steer = [], []
    for m in meshes:
        (fixed if m.name.startswith(COCKPIT_FIXED_PREFIXES) else steer).append(m)
    stem = scene.objects.get("stem")
    pivot = stem.matrix_world.translation.copy() if stem else None
    groups["steer"] = (steer, pivot)
    groups["tank"] = (fixed, None)
else:
    assigned = set()
    # Named parts first, deepest empties first so a head inside a donkey stays the head's
    part_names = [n.strip() for n in args.parts.split(",") if n.strip()]
    part_empties = [scene.objects[n] for n in part_names if n in scene.objects]

    def depth(o):
        d = 0
        while o.parent is not None:
            d += 1
            o = o.parent
        return d

    import fnmatch

    for spec in args.mesh_part:
        pname, rest = spec.split("=", 1)
        globs, _, pivot_name = rest.partition("@")
        pats = [g.strip() for g in globs.split(",") if g.strip()]
        kids = [m for m in meshes if m.name not in assigned and any(fnmatch.fnmatch(m.name, p) for p in pats)]
        if not kids:
            continue
        for k in kids:
            assigned.add(k.name)
        piv_obj = scene.objects.get(pivot_name) if pivot_name else None
        if piv_obj is not None and piv_obj.type == "MESH":
            ws = [piv_obj.matrix_world @ mathutils.Vector(c) for c in piv_obj.bound_box]
            piv = sum(ws, mathutils.Vector()) / 8
        elif piv_obj is not None:
            piv = piv_obj.matrix_world.translation.copy()
        else:
            piv = None
        groups[f"part_{pname}"] = (kids, piv)

    for e in sorted(part_empties, key=depth, reverse=True):
        kids = [m for m in meshes if m.name not in assigned and m in e.children_recursive]
        if not kids:
            continue
        for k in kids:
            assigned.add(k.name)
        safe = "".join(ch if ch.isalnum() else "_" for ch in e.name)
        groups[f"part_{safe}"] = (kids, e.matrix_world.translation.copy())

    wheel_empties = [] if args.kind == "static" else [
        o for o in scene.objects
        if o.type == "EMPTY" and o is not root and o.name.startswith(WHEEL_PREFIXES)
    ]
    for i, e in enumerate(sorted(wheel_empties, key=lambda e: e.name)):
        kids = [m for m in meshes if m.name not in assigned and m in e.children_recursive]
        if not kids:
            continue
        for k in kids:
            assigned.add(k.name)
        groups[f"wheel_{i}"] = (kids, e.matrix_world.translation.copy())
    body = [m for m in meshes if m.name not in assigned]
    groups["body"] = (body, None)

# ---------- join each group, set pivots ----------
final = []
for name, (objs, pivot) in groups.items():
    objs = [o for o in objs if o.type == "MESH" and len(o.data.polygons) > 0]
    if not objs:
        continue
    for o in objs:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    select_only(objs)
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    # Collapse duplicate slots (many now point at "vc") so each material is one draw call
    first_slot = {}
    remap = {}
    for i, slot in enumerate(obj.material_slots):
        key = slot.material.name if slot.material else None
        remap[i] = first_slot.setdefault(key, i)
    for poly in obj.data.polygons:
        poly.material_index = remap.get(poly.material_index, poly.material_index)
    select_only([obj])
    bpy.ops.object.material_slot_remove_unused()
    # Every vertex needs a colour once any part uses "vc"
    if obj.data.color_attributes.get("Col") is None and any(
        s.material and s.material.name == "vc" for s in obj.material_slots
    ):
        a = obj.data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        for d in a.data:
            d.color = (1, 1, 1, 1)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if pivot is not None:
        scene.cursor.location = pivot
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    else:
        scene.cursor.location = (0, 0, 0)
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")

    budget = (
        args.wheel_tris if name.startswith("wheel_")
        else args.part_tris if name.startswith("part_")
        else args.tris
    )
    before = tri_count(obj)
    if before > budget:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.02, budget / before)
        mod.use_collapse_triangulate = True
        select_only([obj])
        bpy.ops.object.modifier_apply(modifier=mod.name)
    log(f"{name}: {before} -> {tri_count(obj)} tris, pivot={tuple(round(v, 3) for v in obj.location)}")
    final.append(obj)

# ---------- drop everything else and export ----------
for o in list(scene.objects):
    if o not in final:
        bpy.data.objects.remove(o, do_unlink=True)

select_only(final)
bpy.ops.export_scene.gltf(
    filepath=args.out,
    export_format="GLB",
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_materials="EXPORT",
    export_image_format="AUTO",
    export_vertex_color="ACTIVE",
    export_cameras=False,
    export_lights=False,
    export_animations=False,
)
log("wrote", args.out, "total tris:", sum(tri_count(o) for o in final))
