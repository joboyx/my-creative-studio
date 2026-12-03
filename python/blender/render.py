# Adapted from OpenMontage tools/graphics/templates/blender-world-runtime.py (AGPL-3.0); modified:
# the render settings and look_at of that file, used on a saved .blend with a turntable, the
# scene's own camera path or one still, frame by frame into PNG files.
"""Renders a saved scene for `mycs run scene3d.render`. Blender runs it, not uv:

    blender --background --factory-startup --python-exit-code 1 --python render.py -- \
        --blend <scene.blend> --frames-dir <dir> --mode turntable|camera|still \
        --width 1080 --height 1080 --fps 30 --frames 120 --engine eevee --facts <facts.json>

turntable turns the scene's objects one full turn around the vertical axis through their
centre, with the camera and the lights still; camera renders the scene's own frames (a camera
path the scene script keyframed); still renders one frame. A scene with no camera gets one at a
three-quarter view framed on the objects. Frames go to <frames-dir>/frame_0001.png and on.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys

import bpy
from mathutils import Vector


def args_after_separator() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(prog="render.py")
    parser.add_argument("--blend", required=True)
    parser.add_argument("--frames-dir", required=True)
    parser.add_argument("--mode", choices=["turntable", "camera", "still"], required=True)
    parser.add_argument("--width", type=int, required=True)
    parser.add_argument("--height", type=int, required=True)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--frames", type=int, default=0)
    parser.add_argument("--frame", type=int, default=0)
    parser.add_argument("--engine", choices=["eevee", "cycles"], default="eevee")
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument("--facts", required=True)
    return parser.parse_args(argv)


def render_engine(name: str) -> str:
    """The engine id this Blender knows: Eevee is BLENDER_EEVEE_NEXT in 4.2 to 4.x."""
    known = bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items.keys()
    if name == "cycles":
        return "CYCLES"
    return "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in known else "BLENDER_EEVEE"


def cycles_device(scene) -> str:
    """Puts Cycles on the first GPU this machine has (Metal, OptiX, CUDA, HIP, oneAPI), else the
    CPU, and returns what it picked."""
    prefs = bpy.context.preferences.addons["cycles"].preferences
    order = ["METAL"] if sys.platform == "darwin" else ["OPTIX", "CUDA", "HIP", "ONEAPI"]
    for kind in order:
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.refresh_devices()
        gpus = [d for d in prefs.devices if d.type == kind]
        if gpus:
            for device in prefs.devices:
                device.use = device.type == kind
            scene.cycles.device = "GPU"
            return f"Cycles {kind} GPU: {', '.join(d.name for d in gpus)}"
    prefs.compute_device_type = "NONE"
    scene.cycles.device = "CPU"
    return "Cycles CPU (no GPU found)"


def eevee_device() -> str:
    """The GPU that Eevee rendered on, as Blender's GPU module names it, after a render."""
    try:
        import gpu

        backend = gpu.platform.backend_type_get()
        return f"Eevee {backend}: {gpu.platform.renderer_get()}"
    except Exception as error:  # the gpu module differs across versions; the render happened
        return f"Eevee GPU (not named: {error})"


def look_at(obj, target) -> None:
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def bounds(objects) -> tuple[Vector, float]:
    """The centre of the objects' world bounding boxes and the radius of a sphere around them."""
    corners = [obj.matrix_world @ Vector(corner) for obj in objects for corner in obj.bound_box]
    if not corners:
        return Vector((0, 0, 0)), 1.0
    low = Vector([min(c[i] for c in corners) for i in range(3)])
    high = Vector([max(c[i] for c in corners) for i in range(3)])
    centre = (low + high) / 2
    return centre, max((high - low).length / 2, 0.01)


def is_backdrop(obj) -> bool:
    """True for an object the scene script marked `obj["backdrop"] = True` (a floor, a wall):
    it stays still in a turntable and does not count for the framing."""
    return bool(obj.get("backdrop", False))


def subjects(scene):
    kinds = {"MESH", "CURVE", "FONT", "META", "SURFACE"}
    return [o for o in scene.objects if o.type in kinds and not is_backdrop(o)]


def ensure_camera(scene, centre: Vector, radius: float, aspect: float) -> bool:
    """Adds a 50 mm camera at a three-quarter view when the scene has none; True when it did."""
    if scene.camera is not None:
        return False
    data = bpy.data.cameras.new("mycs-camera")
    data.lens = 50
    camera = bpy.data.objects.new("mycs-camera", data)
    scene.collection.objects.link(camera)
    # The distance at which the sphere around the objects fills about 80% of the narrow side.
    fov = 2 * math.atan(data.sensor_width / (2 * data.lens))
    narrow = fov if aspect >= 1 else 2 * math.atan(math.tan(fov / 2) * aspect)
    distance = radius / math.sin(narrow / 2) / 0.8
    direction = Vector((1.0, -1.2, 0.7)).normalized()
    camera.location = centre + direction * distance
    look_at(camera, centre)
    data.clip_end = max(100.0, distance * 4)
    scene.camera = camera
    return True


def turntable_pivot(scene, centre: Vector):
    """An empty at the centre that every top-level object hangs from, but cameras, lights and
    backdrops."""
    pivot = bpy.data.objects.new("mycs-turntable", None)
    scene.collection.objects.link(pivot)
    pivot.location = (centre.x, centre.y, 0.0)
    bpy.context.view_layer.update()
    for obj in list(scene.objects):
        if obj is pivot or obj.parent is not None or obj.type in {"CAMERA", "LIGHT"}:
            continue
        if is_backdrop(obj):
            continue
        world = obj.matrix_world.copy()
        obj.parent = pivot
        obj.matrix_parent_inverse = pivot.matrix_world.inverted()
        obj.matrix_world = world
    return pivot


def main() -> None:
    args = args_after_separator()
    bpy.ops.wm.open_mainfile(filepath=args.blend)
    scene = bpy.context.scene
    render = scene.render
    render.engine = render_engine(args.engine)
    device = None
    if args.engine == "cycles":
        scene.cycles.samples = args.samples
        device = cycles_device(scene)
    else:
        scene.eevee.taa_render_samples = args.samples
    render.resolution_x = args.width
    render.resolution_y = args.height
    render.resolution_percentage = 100
    render.fps = args.fps
    render.fps_base = 1
    render.film_transparent = False
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGB"

    centre, radius = bounds(subjects(scene))
    added_camera = ensure_camera(scene, centre, radius, args.width / args.height)
    if scene.world is None:
        scene.world = bpy.data.worlds.new("mycs-world")

    if args.mode == "still":
        frames = [args.frame or scene.frame_start]
    elif args.mode == "camera":
        count = args.frames or scene.frame_end - scene.frame_start + 1
        frames = [scene.frame_start + i for i in range(count)]
    else:
        frames = list(range(1, args.frames + 1))
        pivot = turntable_pivot(scene, centre)

    os.makedirs(args.frames_dir, exist_ok=True)
    for index, frame in enumerate(frames, start=1):
        if args.mode == "turntable":
            pivot.rotation_euler = (0.0, 0.0, 2 * math.pi * (index - 1) / len(frames))
            scene.frame_set(scene.frame_start)
        else:
            scene.frame_set(frame)
        render.filepath = os.path.join(args.frames_dir, f"frame_{index:04d}.png")
        bpy.ops.render.render(write_still=True)
        print(f"scene3d.render: frame {index} of {len(frames)}", file=sys.stderr, flush=True)

    with open(args.facts, "w", encoding="utf-8") as handle:
        json.dump(
            {
                "blender": bpy.app.version_string,
                "engine": render.engine,
                "device": device or eevee_device(),
                "frames": len(frames),
                "camera": scene.camera.name,
                "added_camera": added_camera,
            },
            handle,
        )


main()
