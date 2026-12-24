# Style frames for the new reel. Run: Blender -b -P frames.py -- <scene> [samples]
import math
import os
import random
import sys
import time

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from settings import FONT, kit, out  # noqa: E402

SPC = 1.0
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
U = 0.01


def lin(h):
    v = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in v)


O, V, B, P, SL, RED, GRN = '#ff9e64', '#bb9af7', '#7aa2f7', '#f7768e', '#2f3247', '#ff3b4e', '#9ece6a'


def picture(name):
    """Return the path of a texture: `page/<name>` is a photo of the studio page, else a kit texture."""
    return out(name + '.png') if name.startswith('page/') else kit('tex', name + '.png')


def mat(n, h=None, rough=0.35, metal=0, emit=0, coat=0, img=None, alpha=1):
    m = bpy.data.materials.new(n)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    c = (*lin(h), 1) if h else (0, 0, 0, 1)
    b.inputs['Base Color'].default_value = c
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs['Coat Weight'].default_value = coat
    if emit:
        b.inputs['Emission Color'].default_value = c
        b.inputs['Emission Strength'].default_value = emit
    if img:
        t = m.node_tree.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(picture(img), check_existing=True)
        t.extension = 'EXTEND'
        m.node_tree.links.new(t.outputs[0], b.inputs['Emission Color'])
        b.inputs['Emission Strength'].default_value = emit or 1
        b.inputs['Base Color'].default_value = (0, 0, 0, 1)
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
    return m


def glass(n, h, rough=0.05):
    m = mat(n, h, rough)
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Transmission Weight'].default_value = 1
    b.inputs['IOR'].default_value = 1.33
    return m


def arc(cx, cy, r, a, b, n=40):
    return [
        (
            cx + r * math.cos(math.radians(a + (b - a) * i / n)),
            cy + r * math.sin(math.radians(a + (b - a) * i / n)),
        )
        for i in range(n + 1)
    ]


def solid(
    name, outs, m, depth, bevel=0.03, origin=(256, 256), scale=U, loc=(0, 0, 0), rot=(math.pi / 2, 0, 0)
):
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions = '2D'
    c.fill_mode = 'BOTH'
    c.extrude = depth / 2 - bevel
    c.bevel_depth = bevel
    c.bevel_resolution = 5
    c.offset = -bevel
    for o in outs:
        s = c.splines.new('POLY')
        s.points.add(len(o) - 1)
        for p, (x, y) in zip(s.points, o):
            p.co = ((x - origin[0]) * scale, (origin[1] - y) * scale, 0, 1)
        s.use_cyclic_u = True
    c.materials.append(m)
    ob = bpy.data.objects.new(name, c)
    ob.location = loc
    ob.rotation_euler = rot
    sc.collection.objects.link(ob)
    return ob


def tri(cx, cy, size, r):
    t = [(cx - size * 0.45, cy - size * 0.6), (cx + size * 0.55, cy), (cx - size * 0.45, cy + size * 0.6)]
    out = []
    for i, (x, y) in enumerate(t):
        a = t[i - 1]
        b = t[(i + 1) % 3]
        s = math.degrees(math.atan2(-(x - a[0]), y - a[1]))
        e = math.degrees(math.atan2(-(b[0] - x), b[1] - y))
        while e < s:
            e += 360
        out += arc(x, y, r, s, e, 10)
    return out


L = {
    'm': [
        [(40, 220)]
        + arc(84, 84, 44, 180, 360)
        + arc(172, 84, 44, 180, 360)[1:]
        + [(216, 220), (132, 220), (132, 92), (124, 92), (124, 220)]
    ],
    'y': [
        [(294, 40), (374, 40)] + arc(374, 40, 80, 90, 180)[:-1],
        [(382, 40), (462, 40)] + arc(342, 100, 120, 0, 90) + arc(342, 100, 40, 90, 0),
    ],
    'c': [arc(132.42, 380, 91, 45.25, 314.75, 80) + arc(132.42, 380, 47, 314.75, 45.25, 80)],
    'cp': [tri(138, 380, 40, 4.5)],
    's': [
        [(456, 290)] + arc(354, 335, 45, 270, 90) + [(456, 380)],
        [(296, 380)] + arc(398, 425, 45, -90, 90) + [(296, 470)],
    ],
}
CEN = {'m': (128, 220), 'y': (378, 220), 'c': (132.42, 471), 'cp': (132.42, 471), 's': (376, 470)}


def letter(k, m, depth=1, scale=0.03, loc=(0, 0, 0), rotz=0, bevel=0.05):
    return solid(k, L[k], m, depth, bevel, CEN[k], scale, loc, (math.pi / 2, 0, rotz))


def rrect(w, h, r):
    return (
        arc(w - r, r, r, 270, 360, 8)
        + arc(w - r, h - r, r, 0, 90, 8)
        + arc(r, h - r, r, 90, 180, 8)
        + arc(r, r, r, 180, 270, 8)
    )


def panel(img, w, h, loc, rot=(0, 0, 0), emit=1.0, frame='#15161e', crop=(0, 0, 1, 1), glow=None, thick=0.06):
    """A slab with a picture on its face; crop is x0,y0,x1,y1 of the image, y from the top."""
    e = bpy.data.objects.new('p', None)
    sc.collection.objects.link(e)
    s = solid(
        'slab',
        [rrect((w + 0.08) * 100, (h + 0.08) * 100, 8)],
        glow or mat('fr', frame, 0.3, 0.4),
        thick,
        0.015,
        ((w + 0.08) * 50, (h + 0.08) * 50),
        0.01,
    )
    s.parent = e
    me = bpy.data.meshes.new('f')
    y = -thick / 2 - 0.004
    me.from_pydata(
        [(-w / 2, y, -h / 2), (w / 2, y, -h / 2), (w / 2, y, h / 2), (-w / 2, y, h / 2)], [], [(0, 1, 2, 3)]
    )
    u = me.uv_layers.new()
    x0, y0, x1, y1 = crop
    for i, c in enumerate([(x0, 1 - y1), (x1, 1 - y1), (x1, 1 - y0), (x0, 1 - y0)]):
        u.data[i].uv = c
    me.materials.append(mat('im', None, 0.25, emit=emit, img=img))
    f = bpy.data.objects.new('f', me)
    sc.collection.objects.link(f)
    f.parent = e
    e.location = loc
    e.rotation_euler = rot
    return e


def text(s, size, loc, m, rot=(math.pi / 2, 0, 0), ext=0.02, align='LEFT'):
    c = bpy.data.curves.new('t', 'FONT')
    c.body = s
    c.font = bpy.data.fonts.load(FONT, check_existing=True)
    c.size = size
    c.extrude = ext
    c.bevel_depth = ext * 0.15
    c.align_x = align
    c.materials.append(m)
    c.space_character = SPC
    o = bpy.data.objects.new('t', c)
    o.location = loc
    o.rotation_euler = rot
    sc.collection.objects.link(o)
    return o


def light(kind, e, loc, at, h='#ffffff', size=1, spot=40, blend=0.4):
    d = bpy.data.lights.new('l', kind)
    d.energy = e
    d.color = lin(h)
    if kind == 'AREA':
        d.size = size
        d.volume_factor = 0
    if kind == 'SPOT':
        d.spot_size = math.radians(spot)
        d.spot_blend = blend
        d.shadow_soft_size = size
    o = bpy.data.objects.new('l', d)
    o.location = loc
    o.rotation_euler = (Vector(at) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    sc.collection.objects.link(o)
    return o


def cam(loc, at, lens=35, f=None, focus=None, roll=0):
    d = bpy.data.cameras.new('c')
    d.lens = lens
    o = bpy.data.objects.new('c', d)
    o.location = loc
    q = (Vector(at) - Vector(loc)).to_track_quat('-Z', 'Y')
    o.rotation_euler = (q.to_matrix() @ Matrix.Rotation(math.radians(roll), 3, 'Z')).to_euler()
    sc.collection.objects.link(o)
    sc.camera = o
    if f:
        d.dof.use_dof = True
        d.dof.aperture_fstop = f
        d.dof.focus_distance = (Vector(focus or at) - Vector(loc)).length


def floor(h='#0b0c14', rough=0.22, size=200):
    bpy.ops.mesh.primitive_plane_add(size=size)
    bpy.context.active_object.data.materials.append(mat('fl', h, rough, 0, coat=0.3))


def world(h='#07080f', s=1, fog=0, box=60):
    w = bpy.data.worlds.new('w')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (*lin(h), 1)
    w.node_tree.nodes['Background'].inputs[1].default_value = s
    sc.world = w
    if fog:
        bpy.ops.mesh.primitive_cube_add(size=box, location=(0, 0, box / 2 - 0.5))
        m = bpy.data.materials.new('fog')
        m.use_nodes = True
        n = m.node_tree.nodes
        n.clear()
        v = n.new('ShaderNodeVolumeScatter')
        v.inputs['Density'].default_value = fog
        v.inputs['Anisotropy'].default_value = 0.4
        o = n.new('ShaderNodeOutputMaterial')
        m.node_tree.links.new(v.outputs[0], o.inputs['Volume'])
        bpy.context.active_object.data.materials.append(m)


def ball(loc, r, m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=48, radius=r, location=loc)
    o = bpy.context.active_object
    bpy.ops.object.shade_smooth()
    o.data.materials.append(m)
    return o


def strip(pts, w, imgs, emit=1.0):
    """A film strip that runs along points (x,y,z): one picture per step, with sprocket holes."""
    for i, (a, b) in enumerate(zip(pts, pts[1:])):
        a, b = Vector(a), Vector(b)
        mid = (a + b) / 2
        d = b - a
        e = panel(imgs[i % len(imgs)], d.length * 0.93, w, mid, emit=emit, thick=0.03)
        x = d.normalized()
        z = Vector((0, 0, 1))
        y = z.cross(x).normalized()
        z = x.cross(y)
        e.rotation_euler = Matrix((x, y, z)).transposed().to_euler()


def screenmat(img, cx, cz, w, h, emit=1.2, crop=(0, 0, 1, 1)):
    # The picture sits on the letter's own face: object x and y are the letter's flat outline.
    m = mat('scr', None, 0.22, emit=emit, img=img, coat=0.4)
    nt = m.node_tree
    t = [n for n in nt.nodes if n.type == 'TEX_IMAGE'][0]
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    nt.links.new(mp.outputs[0], t.inputs[0])
    x0, y0, x1, y1 = crop
    sx, sy = (x1 - x0) / w, (y1 - y0) / h
    mp.inputs['Scale'].default_value = (sx, sy, 0)
    mp.inputs['Location'].default_value = (x0 - (cx - w / 2) * sx, (1 - y1) - (cz - h / 2) * sy, 0)
    return m


# ---- motion helpers: every move is a function of the frame, baked to one key per frame so motion blur is exact
clamp = lambda v, a=0, b=1: max(a, min(b, v))


def eo(t, p=3):
    t = clamp(t)
    return 1 - (1 - t) ** p


def ei(t, p=3):
    return clamp(t) ** p


def eio(t, p=3):
    t = clamp(t)
    return 0.5 * (2 * t) ** p if t < 0.5 else 1 - 0.5 * (2 - 2 * t) ** p


def back(t, k=1.7):
    t = clamp(t) - 1
    return t * t * ((k + 1) * t + k) + 1


def mix(a, b, t):
    return a + (b - a) * t if not hasattr(a, '__len__') else tuple(x + (y - x) * t for x, y in zip(a, b))


def bake(o, path, fn, a, b, step=1):
    for f in range(a, b + 1, step):
        setattr(o, path, fn(f))
        o.keyframe_insert(path, frame=f)


def bakes(sock, fn, a, b):
    for f in range(a, b + 1):
        sock.default_value = fn(f)
        sock.keyframe_insert('default_value', frame=f)


def bsdf(m):
    return m.node_tree.nodes['Principled BSDF']


def emi(m):
    return bsdf(m).inputs['Emission Strength']


def show(o, a, b=None):
    """Visible only from frame a (to b)."""
    for x in [o] + list(o.children_recursive):
        x.hide_render = True
        x.keyframe_insert('hide_render', frame=a - 1)
        x.hide_render = False
        x.keyframe_insert('hide_render', frame=a)
        if b is not None:
            x.hide_render = True
            x.keyframe_insert('hide_render', frame=b)


def movcam(poses, a, b, shake=None, f=None, focus=None):
    """poses: (frame, loc, at, lens, roll, ease). The ease shapes the way into that pose."""
    cam(poses[0][1], poses[0][2], poses[0][3], f, focus and focus(a))
    c = sc.camera
    c.rotation_mode = 'QUATERNION'
    pq = None
    import mathutils.noise as N

    for fr in range(a, b + 1):
        q = poses[0]
        for p, n in zip(poses, poses[1:]):
            if fr >= p[0]:
                t = n[5]((fr - p[0]) / (n[0] - p[0])) if len(n) > 5 else eio((fr - p[0]) / (n[0] - p[0]))
                q = (fr, mix(p[1], n[1], t), mix(p[2], n[2], t), mix(p[3], n[3], t), mix(p[4], n[4], t))
        L_, A_ = Vector(q[1]), Vector(q[2])
        r = math.radians(q[4])
        if shake:
            s = shake(fr)
            L_ = (
                L_
                + Vector((N.noise((fr * 1.7, 0, 1)), N.noise((fr * 1.7, 5, 2)), N.noise((fr * 1.7, 9, 3))))
                * s
            )
            r += N.noise((fr * 1.9, 3, 7)) * s * 0.06
        z = (A_ - L_).to_track_quat('-Z', 'Y')
        z = (z.to_matrix() @ Matrix.Rotation(r, 3, 'Z')).to_quaternion()
        if pq and pq.dot(z) < 0:
            z.negate()
        pq = z
        c.location = L_
        c.rotation_quaternion = z
        c.data.lens = q[3]
        c.keyframe_insert('location', frame=fr)
        c.keyframe_insert('rotation_quaternion', frame=fr)
        c.data.keyframe_insert('lens', frame=fr)
        if focus:
            c.data.dof.focus_distance = (Vector(focus(fr)) - L_).length
            c.data.dof.keyframe_insert('focus_distance', frame=fr)
    return c


def movie(m, file, start, offset=0, loop=False):
    """Plays foot/<file> on the picture of material m from frame start."""
    t = [n for n in m.node_tree.nodes if n.type == 'TEX_IMAGE'][0]
    im = bpy.data.images.load(kit('foot', file))
    im.source = 'MOVIE'
    t.image = im
    u = t.image_user
    u.frame_duration = 5000
    u.frame_start = start
    u.frame_offset = offset
    u.use_auto_refresh = True
    u.use_cyclic = loop
    return m


def ring(loc, h, f0, r=9, dur=16, power=9, flat=True):
    """A shock wave: a thin bright ring that grows and fades."""
    bpy.ops.mesh.primitive_torus_add(
        major_radius=1,
        minor_radius=0.022,
        major_segments=128,
        minor_segments=8,
        location=loc,
        rotation=(0, 0, 0) if flat else (math.pi / 2, 0, 0),
    )
    o = bpy.context.active_object
    m = mat('rg', h, 0.5, emit=1)
    m.surface_render_method = 'BLENDED'
    o.data.materials.append(m)
    b = bsdf(m)
    bake(
        o,
        'scale',
        lambda f: (lambda s: (s, s, 0.6 + s * 0.12))(0.4 + r * eo((f - f0) / dur, 2.6)),
        f0 - 1,
        f0 + dur,
    )
    bakes(b.inputs['Alpha'], lambda f: 0.9 * (1 - clamp((f - f0) / dur)) ** 1.6, f0 - 1, f0 + dur)
    bakes(emi(m), lambda f: power * (1 - clamp((f - f0) / dur)), f0 - 1, f0 + dur)
    show(o, f0, f0 + dur)
    return o


def burst(loc, h, f0, n=46, sp=0.52, dur=44, g=0.032, seed=1, up=1.0, emit=5, size=0.07, wide=1.0):
    """Shards that fly out, bounce once on the floor and burn out."""
    rnd = random.Random(seed)
    m = mat('sh', h, 0.4, emit=emit)
    hot = mat('sh2', '#fff3e0', 0.4, emit=emit * 2.2)
    mw = mat('sh3', h, 0.35, coat=0.5)
    for i in range(n):
        s = size * rnd.uniform(0.35, 1.5) * (1 if i % 3 else 1.7)
        me = bpy.data.meshes.new('t')
        v = [
            Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))).normalized() * s
            for _ in range(4)
        ]
        me.from_pydata(v, [], [(0, 1, 2), (0, 2, 3), (0, 3, 1), (1, 3, 2)])
        me.materials.append(hot if i % 5 == 0 else (m if i % 3 else mw))
        o = bpy.data.objects.new('t', me)
        sc.collection.objects.link(o)
        a = rnd.uniform(0, 6.283)
        r0 = rnd.uniform(0.2, 2.3) * wide
        p0 = Vector(loc) + Vector((math.cos(a) * r0, math.sin(a) * r0 * 0.5 - 0.7, 0.05))
        q = sp * rnd.uniform(0.25, 1.1)
        vel = Vector((math.cos(a) * q, math.sin(a) * q * 0.8 - 0.1, rnd.uniform(0.12, 0.62) * up))
        w = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))) * 0.5

        def pos(f, p0=p0, vel=vel):
            t = max(0, f - f0)
            z = p0.z + vel.z * t - g * t * t / 2
            x, y = p0.x + vel.x * (1 - 0.965**t) / 0.035, p0.y + vel.y * (1 - 0.965**t) / 0.035
            if g > 0 and z < 0.03:
                T = (vel.z + (vel.z**2 + 2 * g * p0.z) ** 0.5) / g
                tt = t - T
                vz = (vel.z - g * T) * -0.33
                z = max(0.03, 0.03 + vz * tt - g * tt * tt / 2)
            return (x, y, z)

        bake(o, 'location', pos, f0 - 1, f0 + dur)
        bake(o, 'rotation_euler', lambda f, w=w: tuple(w * (f - f0)), f0 - 1, f0 + dur, 2)
        bake(
            o,
            'scale',
            lambda f: (lambda k: (k, k, k))(1 - clamp((f - f0 - dur * 0.45) / (dur * 0.55))),
            f0 - 1,
            f0 + dur,
            2,
        )
        show(o, f0)


def setup(n, samples, res, folder, rng, blur):
    """Render the frames `rng` of scene `n` to `folder`; `blur(f)` gives the motion blur steps of a frame."""
    r = sc.render
    r.engine = 'BLENDER_EEVEE'
    r.resolution_x, r.resolution_y = res
    r.fps = 25
    r.use_motion_blur = True
    r.motion_blur_shutter = 0.5
    r.image_settings.file_format = 'PNG'
    r.image_settings.compression = 15
    r.use_persistent_data = True
    e = sc.eevee
    e.taa_render_samples = samples
    e.use_raytracing = True
    e.ray_tracing_options.resolution_scale = '1' if res[0] > 1000 else '2'
    e.use_volumetric_shadows = True
    e.volumetric_tile_size = '4' if res[0] > 1000 else '8'
    e.volumetric_samples = 96
    e.volumetric_end = 70
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Punchy'
    t0 = time.time()
    for f in rng:
        e.motion_blur_steps = blur(f)
        sc.frame_set(f)
        r.filepath = f'{folder}/{n:02d}-{f:04d}.png'
        bpy.ops.render.render(write_still=True)
    print('DONE', n, len(rng), round(time.time() - t0, 1), flush=True)


def mpanel(
    file,
    start,
    offset,
    w,
    h,
    loc,
    rot=(0, 0, 0),
    emit=1.1,
    crop=(0, 0, 1, 1),
    glow=None,
    thick=0.07,
    loop=True,
):
    e = panel('ball', w, h, loc, rot, emit, crop=crop, glow=glow, thick=thick)
    f = [c for c in e.children if c.type == 'MESH'][0]
    e['m'] = f.data.materials[0].name
    movie(f.data.materials[0], file, start, offset, loop)
    return e


def pm(e):
    return bpy.data.materials[e['m']]


def pointer(loc, s=0.012):
    return solid(
        'ptr',
        [[(0, 0), (0, 68), (17, 53), (28, 80), (41, 75), (30, 48), (53, 48)]],
        mat('pt', '#ffffff', 0.3, emit=1.6),
        0.12,
        0.008,
        (0, 0),
        s,
        loc,
    )
