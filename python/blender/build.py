# Adapted from OpenMontage tools/graphics/templates/blender-world-runtime.py (AGPL-3.0); modified:
# only the frame around an agent-written scene script (empty start scene, run the script, scene
# facts, save the .blend, export a GLB), with no world builder of its own.
"""Builds a scene for `mycs run scene3d.build`. Blender runs it, not uv:

    blender --background --factory-startup --python-exit-code 1 --python build.py -- \
        --script <scene.py> --blend <scene.blend> --glb <scene.glb> --facts <facts.json>

It starts from an empty scene, runs the agent's script (which builds objects, materials, lights
and cameras with bpy), then writes the facts of the scene to --facts, saves the .blend and
exports a binary glTF with modifiers applied, without the objects the script marked
`obj["backdrop"] = True`. An error in the script exits 1 with its traceback.
"""

from __future__ import annotations

import argparse
import json
import os
import runpy
import sys

import bpy


def args_after_separator() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(prog="build.py")
    parser.add_argument("--script", required=True)
    parser.add_argument("--blend", required=True)
    parser.add_argument("--glb", required=True)
    parser.add_argument("--facts", required=True)
    return parser.parse_args(argv)


def missing_images() -> list[str]:
    """Image files the scene uses that are neither packed nor on disk."""
    missing = []
    for image in bpy.data.images:
        if image.source != "FILE" or image.packed_file is not None or image.users == 0:
            continue
        if not os.path.exists(bpy.path.abspath(image.filepath)):
            missing.append(f"{image.name} ({image.filepath})")
    return missing


def scene_facts() -> dict:
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    triangles = 0
    low = [float("inf")] * 3
    high = [float("-inf")] * 3
    meshes = 0
    for obj in scene.objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        meshes += 1
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        triangles += len(mesh.loop_triangles)
        for vertex in mesh.vertices:
            world = evaluated.matrix_world @ vertex.co
            for axis in range(3):
                low[axis] = min(low[axis], world[axis])
                high[axis] = max(high[axis], world[axis])
        evaluated.to_mesh_clear()
    size = [round(high[i] - low[i], 4) for i in range(3)] if meshes else [0, 0, 0]
    return {
        "blender": bpy.app.version_string,
        "objects": len(scene.objects),
        "meshes": meshes,
        "triangles": triangles,
        "materials": len([m for m in bpy.data.materials if m.users > 0]),
        "lights": len([o for o in scene.objects if o.type == "LIGHT"]),
        "cameras": len([o for o in scene.objects if o.type == "CAMERA"]),
        "active_camera": scene.camera.name if scene.camera else None,
        "size_m": size,
        "missing_images": missing_images(),
        "frame_range": [scene.frame_start, scene.frame_end],
    }


def main() -> None:
    args = args_after_separator()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # The script's own folder is where it finds the files next to it (textures, a model).
    os.chdir(os.path.dirname(os.path.abspath(args.script)))
    runpy.run_path(args.script, run_name="__main__")
    facts = scene_facts()
    bpy.ops.wm.save_as_mainfile(filepath=args.blend)
    # The GLB holds the product, not the set: a backdrop (`obj["backdrop"] = True`, such as a
    # floor) would make the page's 3D view frame a large plane around a small product.
    for obj in bpy.context.view_layer.objects:
        obj.select_set(not obj.get("backdrop", False))
    bpy.ops.export_scene.gltf(
        filepath=args.glb,
        export_format="GLB",
        export_apply=True,
        export_cameras=True,
        export_lights=True,
        use_selection=True,
    )
    with open(args.facts, "w", encoding="utf-8") as handle:
        json.dump(facts, handle)


main()
