---
id: techniques/blender-scenes
kind: technique
title: Blender scenes from a script
verified: 2026-12-05
sources:
  - https://docs.blender.org/api/current/info_quickstart.html
  - https://docs.blender.org/manual/en/latest/addons/import_export/scene_gltf2.html
  - https://docs.blender.org/manual/en/latest/render/eevee/index.html
  - mycs data/tools/scene3d.build.json
  - mycs data/tools/scene3d.render.json
---

# Blender scenes from a script

You write a Blender Python script; the studio runs it headless and keeps what it makes.

| Step                       | How                                                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Build the scene, get a GLB | `mycs run scene3d.build --script work/scene3d/<name>/scene.py` (the .blend is saved next to the script)                      |
| Show the model to the user | The GLB asset shows in a 3D view on the studio page: they can turn it before any render                                      |
| A turntable or camera move | `mycs run scene3d.render --scene <glb asset> --frames 120 --fps 30` (Eevee; `--mode camera` plays the scene's own keyframes) |
| One still                  | `mycs run scene3d.still --scene <glb asset> --width 1920 --height 1080`                                                      |
| Change the scene           | Edit the script and build again; render the new asset. A render refuses a .blend that changed since its build                |

Blender is the user's install (`mycs doctor` shows it). When it is missing, give the user the install line from `mycs doctor`; never install it yourself.

## The script

- It starts from an **empty scene**: no cube, camera, light or world. Make everything you need.
- It runs with factory settings: no add-ons but the built-in ones, no user preferences.
- Its folder is the working folder: load a texture next to it with `bpy.data.images.load("label.png")`.
- **Rights.** A GLB with no image is the run's own work: its record has the licence `own` and the script as its source, and its renders and stills take that licence, so the rights log passes. An image texture in the GLB has no licence record: the model keeps the licence `unknown`, `scene3d.build` prints a notice, and the rights log of a delivery made from it fails. For a scene that ships, make the look from colours and material settings.
- Plain `bpy.data` calls are faster and safer headless than `bpy.ops` (which depend on the active object and the context). Use `bpy.ops.mesh.primitive_*_add` only to make primitives.
- Sizes are metres. A product of 10 to 30 cm keeps Eevee's shadows and the default camera clip right; scale a large object down rather than moving the camera far away.
- A Python error stops the build with the traceback on stderr; nothing is recorded.

```python
import bpy
from mathutils import Vector

scene = bpy.context.scene
target = Vector((0, 0, 0.1))


def aim(obj, at):
    # Cameras and lights look down their -Z axis.
    obj.rotation_euler = (at - obj.location).to_track_quat("-Z", "Y").to_euler()

def material(name, colour, roughness):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True  # always on in Blender 5 (a deprecation warning there); needed in 3.6 and 4
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*colour, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


# The subject: a bevelled carton, not a cube, so each side of the turn looks different.
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.1))
box = bpy.context.active_object
box.scale = (0.12, 0.07, 0.2)
bpy.ops.object.transform_apply(scale=True)  # before the bevel, so its edges stay round
bevel = box.modifiers.new("bevel", "BEVEL")
bevel.width, bevel.segments = 0.006, 4
box.data.materials.append(material("paint", (0.7, 0.18, 0.08), 0.35))

# A floor in the world colour, so the horizon line stays soft (lit floor still reads lighter).
FLOOR = (0.045, 0.045, 0.05)
bpy.ops.mesh.primitive_plane_add(size=6)
floor = bpy.context.active_object
floor.data.materials.append(material("floor", FLOOR, 0.6))
floor["backdrop"] = True  # stays still in a turntable, stays out of the GLB
world = bpy.data.worlds.new("studio")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (*FLOOR, 1)
scene.world = world


def light(name, kind, energy, location, size=0.5):
    data = bpy.data.lights.new(name, kind)
    data.energy = energy
    if kind == "AREA":
        data.size = size
    obj = bpy.data.objects.new(name, data)
    obj.location = location
    aim(obj, target)
    scene.collection.objects.link(obj)


light("key", "AREA", 20, (0.6, -0.6, 0.6))
light("fill", "AREA", 5, (-0.7, -0.4, 0.3), size=1.0)
light("rim", "AREA", 15, (0, 0.7, 0.5))

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
camera.data.lens = 85
camera.location = (0.55, -0.75, 0.35)
aim(camera, target)
scene.collection.objects.link(camera)
scene.camera = camera
```

## Materials

- Use the Principled BSDF and set only `Base Color`, `Roughness`, `Metallic` and, for glass, `Transmission Weight` (Blender 4) or `Transmission` (3.6). The glTF export keeps these; it drops procedural textures and most node tricks.
- Roughness 0.3 to 0.5 reads as plastic or paint; under 0.15 it mirrors the world, which is dark in an empty scene.
- A texture must be packed or next to the script. A missing image fails the `textures` check; the GLB would show it pink or blank.
- Pure black (0) and pure white (1) base colours look fake; use 0.02 to 0.9.

## Lighting

- **Three-point**: a key light 45° to the side and above (the brightest), a fill on the other side at a quarter of the key, a rim behind to cut the outline from the background. Area lights, not points: their size gives soft shadows.
- Watts scale with distance squared: at 0.8 m, 15 to 25 W for the key of a small product; 60 W there blows a red carton out to pale pink and a grey floor to white. Double the distance, four times the power. Render one still first and look.
- The GLB keeps point, spot and sun lights only: area lights light the render, not the 3D view on the page (the export warns `Unsupported light source AREA`). The page view has its own neutral studio light.
- Eevee has no light bounce by default; a dark fill side looks black. Raise the fill, or a light world colour, before you add more lights.
- The world colour lights the scene too. A very dark world with a dark floor fails nothing but reads as a void; a mid grey (0.05 to 0.2) gives a studio look.

## Camera

- No camera in the scene: the render adds a 50 mm three-quarter view framed on the objects. Set your own for a product shot: 70 to 100 mm, a little above the subject, looking slightly down.
- **Turntable** turns the objects, not the camera, so the light stays still and the highlights move across the surface. Mark the set (a floor, a wall) with `obj["backdrop"] = True`: it stays still, the framing ignores it, and the GLB leaves it out, so the page's 3D view shows the product and not a large plane around it. Frame for the widest side of the object: a long box seen end-on is thinner than side-on.
- **Camera path**: keyframe the camera in the script (`camera.keyframe_insert("location", frame=1)`), set `scene.frame_start` and `scene.frame_end`, and render with `--mode camera`. Ease in and out; a linear move starts and stops with a jolt.
- One turn in 4 s (120 frames at 30 fps) is a calm product spin; under 3 s looks hurried, over 8 s looks stuck.

## Size and speed

- The web view loads the whole GLB: stay under 100,000 triangles for a page and keep textures at 2048 px or less. `--max-triangles` (default 500,000) fails the `polygons` check above it. Bevel and subdivision modifiers multiply triangles; the export applies them.
- Eevee renders a 1080×1080 frame of a simple product scene at 64 samples in about a second on an Apple-silicon GPU (a 4 s turntable: about 2 minutes), several on a CPU. Try `scene3d.still` or 24 frames at 540×540 first, look, then render the full length.
- A cube turns into itself every 90°: give a turntable subject sides that differ, or the spin looks frozen.
- Cycles (`--engine cycles`) gives true reflections and soft bounce at 10 to 50 times the time. Use it for a hero still, not a first turntable.
- Renders run on the GPU: Eevee on Metal on macOS, else on Blender's GPU backend; Cycles takes Metal, OptiX, CUDA, HIP or oneAPI before the CPU. The render records the `device` it used: a CPU or a software renderer (llvmpipe) there means a slow render; tell the user before a long one.

## Checks

| Tool             | Check          | Fails when                                                       |
| ---------------- | -------------- | ---------------------------------------------------------------- |
| `scene3d.build`  | `glb`          | the export is not a valid GLB 2.0                                |
| `scene3d.build`  | `polygons`     | no triangles, or more than `--max-triangles`                     |
| `scene3d.build`  | `textures`     | an image the scene uses is missing, or the GLB points outside    |
| `scene3d.render` | `frames`       | the video has another number of frames than `--frames`           |
| `scene3d.render` | `black_frames` | a black stretch: no light, the camera inside an object, no world |
| `scene3d.still`  | `black`        | 98% or more of the picture is black                              |

A black render is almost always one of: no light, a camera inside or behind an object, or the camera clip end shorter than the distance to the subject.
