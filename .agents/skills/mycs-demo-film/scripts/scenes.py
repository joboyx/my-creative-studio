# ruff: noqa: F403, F405
"""The film, one function per scene. Blender -b -P scenes.py -- <scene> <draft|final> [first last step]"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from blender_lib import *  # noqa: E402

A = sys.argv[sys.argv.index('--') + 1 :]
with open(out('page/shots.json')) as f_:
    # name -> size on the page of each photo that page.mjs made
    shots = {one['name']: one for one in json.load(f_)}


def s1():  # 0-96: the prompt is typed, then the cursor shoots up
    world('#05060b')
    floor('#0a0b12', 0.14)
    random.seed(4)
    from bpy import context

    probe = text('cut this talk', 1.15, (0, 0, 0), mat('x', '#ffffff'))
    context.view_layer.update()

    def adv(s):
        t = text(s + '|', 1.15, (0, 0, 0), mat('x', '#ffffff'))
        u = text('|', 1.15, (0, 0, 0), mat('x', '#ffffff'))
        context.view_layer.update()
        d = t.dimensions.x - u.dimensions.x
        bpy.data.objects.remove(t)
        bpy.data.objects.remove(u)
        return d

    bpy.data.objects.remove(probe)
    keys = json.load(open(kit('typing.json')))
    X = []
    k = 0
    lines = (('cut this talk', 1.28), ('into 3 clips', 0.1))
    for s, z in lines:
        for i, ch in enumerate(s):
            x = adv(s[:i]) if i else 0
            f = keys[k]
            k += 1
            X.append((f, x + (adv(s[: i + 1]) - x), z))
            if ch == ' ':
                continue
            m = mat('w', '#e9e9ff', 0.35, emit=0.5)
            o = text(ch, 1.15, (x, 0, z), m, ext=0.035)
            show(o, f)
            bakes(emi(m), lambda q, f=f: 0.5 + 9 * math.exp(-(q - f) / 2.2) if q >= f else 0.5, f - 1, f + 14)
            bake(o, 'scale', lambda q, f=f: (lambda s: (1, s, 1))(back((q - f + 1) / 4, 2.6)), f - 1, f + 5)
    go = 84

    def cp(f):
        c = (0, 1.28)
        for q, x, z in X:
            if f >= q:
                c = (x, z)
        if X[12][0] + 2 <= f < X[13][0]:
            c = (0, 0.1)
        return c

    sm = lambda f: tuple(sum(cp(f - i)[j] * w for i, w in ((0, 0.55), (1, 0.3), (2, 0.15))) for j in (0, 1))
    cm = mat('ca', O, 0.3, emit=7)
    c = solid('caret', [rrect(13, 96, 3)], cm, 0.14, 0.01, (0, 96), 0.01)
    up = lambda f: 1 + ei((f - go) / 9, 2.4) * 46
    bake(c, 'location', lambda f: (sm(f)[0] + 0.2, 0, sm(f)[1] - 0.05), -2, 99)
    bake(c, 'scale', lambda f: (1 + ei((f - go) / 10) * 1.5, up(f), 1), -2, 99)
    bakes(
        emi(cm),
        lambda f: (7 if f > 64 or (f // 6) % 2 == 0 or f > 8 else 0.2) + 60 * ei((f - go) / 9),
        -2,
        99,
    )
    l = light('AREA', 130, (0, -1.6, 1.4), (0, 0, 1), O, 0.5)
    bake(l, 'location', lambda f: (sm(f)[0] + 0.5, -1.5, sm(f)[1] + 0.45), -2, 99)
    l.rotation_euler = (math.pi / 2, 0, 0)
    bake(l.data, 'energy', lambda f: 110 + 2600 * ei((f - go) / 9), -2, 99)
    light('AREA', 150, (-3, -5, 4.5), (2, 0, 0.6), B, 3)
    light('AREA', 160, (2, 4, 4), (3, 0, 1), V, 2)
    s = lambda f: sum(cp(f - i)[0] for i in range(9)) / 9
    z = lambda f: sum(cp(f - i)[1] for i in range(7)) / 7
    poses = [(-3, (1.7, -2.6, 1.75), (0.3, 0, 1.72), 30, -7)]
    for f in range(0, 66, 2):
        poses.append(
            (
                f,
                (s(f) + 1.55, -2.7 - 0.012 * f, z(f) + 0.42),
                (s(f) - 0.25, 0, z(f) + 0.44),
                30,
                -7 + 0.05 * f,
                lambda t: t,
            )
        )
    poses += [
        (80, (5.3, -6.9, 0.95), (2.75, 0, 1.15), 36, -3, lambda t: eio(t, 2.4)),
        (99, (4.9, -6.2, 0.7), (3.6, 0, 2.4), 34, 0, lambda t: ei(t, 2)),
    ]
    movcam(
        poses,
        -3,
        99,
        shake=lambda f: 0.5 * ei((f - go) / 10),
        f=1.3,
        focus=lambda f: (sm(f)[0] - 0.1, 0, sm(f)[1] + 0.4),
    )
    return 96


def s2():  # 96-192: four letters land, one per beat; the play button ignites; dive into the m
    world('#06070d', fog=0.012)
    floor('#0c0d16', 0.15)
    LAND = (0, 12, 24, 36)
    spec = (('m', O, -8.6, 1.2), ('y', V, -2.6, -0.4), ('c', B, 3.4, 0.9), ('s', P, 9.1, -0.5))
    for (k, h, x, y), f0 in zip(spec, LAND):
        objs = [letter(k, mat(k, h, 0.3, coat=0.6), 1.6, 0.03, (x, y, 0.02))]
        if k == 'c':
            pm = mat('cp', B, 0.3, emit=0.25)
            objs.append(letter('cp', pm, 1.6, 0.03, (x, y, 0.02)))

        def z(f, f0=f0):
            t = f - f0
            if t < 0:
                return 0.02 + 17 * (clamp(-t / 7)) ** 1.25 * 1.0
            return 0.02 + 0.55 * abs(math.sin(math.pi * min(1, t / 7))) * (t < 7)

        sg = 1 if k in 'mc' else -1
        for o in objs:
            r = o.rotation_euler.copy()
            bake(o, 'location', lambda f: (x, y, z(f)), -4, 100)
            bake(
                o,
                'rotation_euler',
                lambda f: (
                    r.x
                    + (
                        0.10 * sg * clamp(-(f - f0) / 7)
                        if f < f0
                        else 0.035 * math.sin((f - f0) * 0.9) * math.exp(-(f - f0) / 4)
                    ),
                    r.y
                    + 0.22 * sg * clamp(-(f - f0) / 7)
                    + (0 if f < f0 else 0.03 * sg * math.sin((f - f0) * 0.9) * math.exp(-(f - f0) / 5)),
                    0,
                ),
                -4,
                100,
            )
            show(o, f0 - 7)
        hit = lambda f, f0=f0: (
            0
            if f < f0
            else 1 + 3.2 * math.exp(-(f - f0) / 3.5) + 1.4 * (math.exp(-(f - 48) / 5) if f >= 48 else 0)
        )
        a = light('SPOT', 5200, (x - 1, y + 9, 11), (x, y, 2), h, 0.25, 34)
        bake(a.data, 'energy', lambda f: 5200 * hit(f), -4, 100)
        b = light('AREA', 420, (x, y - 5, 0.8), (x, y, 2.4), '#f3efff', 2)
        bake(b.data, 'energy', lambda f: 400 * min(2.4, hit(f)), -4, 100)
        (
            ring((x, y - 0.2, 0.05), h, f0, 11, 15, 12),
            ring((x, y - 0.2, 0.04), '#ffffff', f0, 7, 9, 16),
        ) if f0 == 0 else None
        burst((x, y, 0), h, f0, 54, seed=f0 + 3, up=1.05)
    bakes(emi(pm), lambda f: 0.25 if f < 48 else 2.6 + 26 * math.exp(-(f - 48) / 4), -4, 100)
    pl = light('POINT', 0, (3.4, -1.2, 2.5), (3.4, 0, 2.5), B, 0.3)
    bake(pl.data, 'energy', lambda f: 0 if f < 48 else 160 + 5000 * math.exp(-(f - 48) / 4), -4, 100)
    k = light('AREA', 500, (0, -14, 7), (0, 0, 2), '#cfd2ff', 5)
    bake(k.data, 'energy', lambda f: 60 + 440 * eo((f - 44) / 10), -4, 100)
    q = lambda t: eo(t, 3.2)
    P_ = [
        (-4, (-12.6, -6.4, 0.55), (-8.7, 1.2, 3.4), 20, -9),
        (9, (-11.9, -7.2, 0.6), (-8.4, 1.2, 2.6), 21, -7, lambda t: t),
        (15, (-4.6, -7.6, 0.6), (-2.6, -0.4, 2.7), 21, 5, q),
        (21, (-4.2, -7.9, 0.62), (-2.5, -0.4, 2.6), 21, 4, lambda t: t),
        (27, (5.6, -6.9, 0.6), (3.4, 0.9, 2.6), 21, -6, q),
        (33, (5.3, -7.2, 0.62), (3.4, 0.9, 2.6), 21, -5, lambda t: t),
        (39, (7.4, -8.0, 0.6), (8.9, -0.5, 2.5), 21, 6, q),
        (46, (7.1, -8.4, 0.62), (8.8, -0.5, 2.5), 21, 5, lambda t: t),
        (54, (-0.6, -17.6, 0.8), (0.45, 0, 3.1), 24, -3, lambda t: eo(t, 4)),
        (78, (-1.6, -16.2, 0.75), (0.35, 0, 3.0), 24, -3.5, lambda t: t),
        (97, (-9.9, -1.1, 1.9), (-9.9, 1.2, 2.2), 20, 8, lambda t: ei(t, 3.4)),
    ]
    movcam(P_, -4, 100, shake=lambda f: 0.62 * sum(math.exp(-(f - q) / 3.2) for q in LAND + (48,) if f >= q))
    return 96


lin1 = lambda t: t


def s3t():  # 192-240 the whole talk as a wall; the agent reads it and lights the three cuts
    world('#0d0912', fog=0.008)
    floor('#0e0b13', 0.12)
    SEL = (range(14, 17), range(18, 21), range(40, 45))
    HIT = (12, 24, 36)
    rd = lambda f: (
        [mix(a[1], b[1], (f - a[0]) / (b[0] - a[0])) for a, b in zip(RP, RP[1:]) if a[0] <= f <= b[0]]
        or [-9 if f < 4 else 99]
    )[0]
    RP = ((4, -1), (12, 15), (24, 19), (36, 42), (44, 61))
    for i in range(60):
        c, w = i % 12, i // 12
        x, z = (c - 5.5) * 1.72, 2.45 + (4 - w) * 1.02
        h = [HIT[n] for n, s in enumerate(SEL) if i in s]
        h = h[0] if h else None
        gm = mat('g', '#3a3d52', 0.3, emit=0.01)
        bsdf(gm).inputs['Emission Color'].default_value = (*lin(O), 1)
        e = panel(
            'talk',
            1.6,
            0.9,
            (x, 0, z),
            (0, 0, 0),
            1,
            crop=(c / 12 + 0.0004, w / 5 + 0.001, (c + 1) / 12 - 0.0004, (w + 1) / 5 - 0.001),
            glow=gm,
            thick=0.08,
        )
        im = [q for q in e.children if q.type == 'MESH'][0].data.materials[0]
        d = abs(c - 4) * 0.55 + abs(w - 2) * 0.5

        def em(f, i=i, h=h):
            v = 0.85 * eo((f - d) / 6) + 2.2 * math.exp(-(((i - rd(f)) / 1.3) ** 2))
            if h and f >= h:
                return 1.7 + 4 * math.exp(-(f - h) / 3)
            return v * (1 - 0.6 * clamp((f - 34) / 6))

        bakes(emi(im), em, -4, 52)
        if h:
            bakes(emi(gm), lambda f: 0.01 if f < h else 4 + 24 * math.exp(-(f - h) / 3), -4, 52)
            bake(e, 'location', lambda f: (x, -0.9 * back((f - h + 1) / 8, 2.4) * (f >= h), z), -4, 52)
        bake(
            e,
            'scale',
            lambda f: (lambda k: (k, k, k))(
                max(0.001, back((f - d + 3) / 8, 1.3)) * (1 + 0.06 * eo((f - (h or 999)) / 5))
            ),
            -4,
            14,
        )
    k = light('SPOT', 5000, (0, 13, 12), (0, 0, 3), O, 0.5, 70)
    bake(
        k.data,
        'energy',
        lambda f: 2600 + 15000 * max([math.exp(-(f - q) / 4) for q in HIT if f >= q] or [0]),
        -4,
        52,
    )
    light('AREA', 500, (-8, -12, 9), (0, 0, 4), '#ffe6d2', 4)
    movcam(
        [
            (-4, (-3.6, -3.2, 4.6), (-3.0, 0, 4.6), 24, 12),
            (15, (-1.5, -19.8, 2.3), (0, 0, 2.75), 28, -1.5, lambda t: eo(t, 3)),
            (40, (1.1, -18.9, 2.4), (0.05, 0, 2.8), 28, 0.8, lin1),
            (50, (4.3, -2.4, 3.6), (4.3, 0, 3.47), 26, -5, lambda t: ei(t, 2.6)),
        ],
        -4,
        52,
        shake=lambda f: 0.2 * sum(math.exp(-(f - q) / 3) for q in HIT if f >= q),
    )
    return 48


def s3a():  # 192-288 Make: the towers of the m are two screens; a new take on every beat
    world('#120a08', fog=0.01)
    floor('#140c0a', 0.1)
    S = 0.045
    body = mat('m', O, 0.33, emit=0.1, coat=0.5)
    solid('m', L['m'], body, 2.6, 0.06, CEN['m'], S, (0, 0, 0))
    lt = [[(46, 216)] + arc(84, 84, 38, 180, 360)[:-1] + [(122, 216)]]
    rt = [[(134, 216)] + arc(172, 84, 38, 180, 360)[:-1] + [(210, 216)]]
    hh, ww = 176 * S, 76 * S
    V9 = (0.116, 0, 0.884, 1)
    FL = (0.474, 0.25, 0.596, 0.75)
    BL = (0.36, 0, 0.603, 1)
    TU = (0.38, 0, 0.623, 1)
    left = [
        ('flameW.mp4', 200, FL, 1.7),
        ('earthV.mp4', 0, V9, 1.2),
        ('turnW.mp4', 20, TU, 1.5),
        ('v12.mp4', 45, V9, 1),
        ('ballW.mp4', 215, BL, 1),
        ('marsV.mp4', 30, V9, 1.2),
        ('turnW.mp4', 110, TU, 1.5),
        ('flameW.mp4', 215, FL, 1.7),
    ]
    right = [
        ('ballW.mp4', 215, BL, 1),
        ('ballW.mp4', 215, BL, 1),
        ('flameV.mp4', 160, V9, 1.5),
        ('flameV.mp4', 160, V9, 1.5),
        ('marsV.mp4', 30, V9, 1.2),
        ('turnW.mp4', 60, TU, 1.5),
        ('ballV.mp4', 55, V9, 1),
        ('ballW.mp4', 240, BL, 1),
    ]
    for sh, cx, seq in ((lt, 84, left), (rt, 172, right)):
        for i, (file, off, cr, em) in enumerate(seq):
            m = screenmat('ball2', (cx - 128) * S, 88 * S, ww, hh, em, cr)
            movie(m, file, i * 12, off)
            bakes(
                emi(m),
                lambda f, i=i, em=em: em * (1 + 1.6 * math.exp(-(f - i * 12) / 2.5)) if f >= i * 12 else em,
                i * 12 - 1,
                i * 12 + 12,
            )
            o = solid('scr', sh, m, 0.06, 0.012, CEN['m'], S, (0, -1.33, 0))
            show(o, i * 12 if i else -6, i * 12 + 12 if i < 7 else 200)
    a = light('SPOT', 8000, (0, 14, 10), (0, 0, 4), O, 0.5, 60)
    light('AREA', 2000, (-9, -7, 7), (0, 0, 4), '#ffe6d2', 3)
    vl = light('AREA', 300, (9, -7, 3), (0, 0, 3), V, 3)
    vl.data.specular_factor = 0
    vl.visible_glossy = False
    bake(a.data, 'energy', lambda f: 7000 + 9000 * math.exp(-(f % 24) / 5), -4, 100)
    movcam(
        [
            (-4, (-1.2, -4.6, 5.6), (-1.8, 0, 5.4), 20, 14),
            (9, (-6.9, -12.6, 0.9), (3.5, 0, 4.0), 24, -5, lambda t: eo(t, 3.4)),
            (47, (-4.6, -12.0, 0.7), (3.4, 0, 4.0), 24, -2.5, lin1),
            (56, (5.6, -11.2, 1.0), (2.7, 0, 4.0), 24, 5, lambda t: eio(t, 3)),
            (82, (4.2, -10.6, 1.2), (2.5, 0, 4.1), 24, 3, lin1),
            (97, (-1.95, -2.35, 4.35), (-1.98, 0, 4.35), 24, 0, lambda t: ei(t, 3)),
        ],
        -4,
        100,
        shake=lambda f: 0.16 * math.exp(-(f % 24) / 3),
    )
    return 96


def s3c():  # 384-480 the flight: words you pass through, real output on both sides
    world('#0b0a12', fog=0.008)
    floor('#0b0b14', 0.1, 400)
    D = 15
    for i, (w, h) in enumerate((('Clips', O), ('Captions', V), ('Motion', B), ('3D', P))):
        y = 10 + i * D
        m = mat('w%d' % i, h, 0.35, emit=1.5, coat=0.4)
        t = text(w, 2.5 if i != 1 else 2.0, (0, y, 1.55), m, ext=0.22, align='CENTER')
        show(t, max(-4, i * 24 - 3))
        light('SPOT', 5200, (0, y + 7, 9), (0, y, 2), h, 0.4, 60)
        light('POINT', 260, (0, y - 3, 1), (0, y, 1), h, 0.6)

    def P2(file, off, x, y, w, h, z=2.7, r=0.55, em=1.1, g=None):
        mpanel(
            file,
            0,
            off,
            w,
            h,
            (x, y, z),
            (0, 0, -r if x > 0 else r),
            em,
            glow=mat('g', g or '#3a3d52', 0.3, emit=2.2 if g else 0),
            thick=0.1,
        )

    P2('earthV.mp4', 0, -4.6, 7, 2.5, 4.44, g=O)
    P2('flameV.mp4', 130, 4.6, 8, 2.5, 4.44, em=1.5, g=O)
    P2('ballV.mp4', 20, -6.2, 12, 2.5, 4.44, g=O)
    P2('marsV.mp4', 20, 6.4, 13.5, 2.5, 4.44, g=O)
    P2('v12.mp4', 45, -5.0, 22.5, 3.2, 5.7, 3.1, g=V)
    P2('flameV.mp4', 20, 5.0, 23.5, 3.2, 5.7, 3.1, em=1.5, g=V)
    P2('ballV.mp4', 60, 7.6, 28, 3.2, 5.7, 3.1, g=V)
    P2('motionW.mp4', 48, -5.6, 37, 6.2, 3.49, 2.7, em=1.5, g=B)
    P2('motionW.mp4', 60, 5.9, 39, 6.2, 3.49, 2.7, em=1.5, g=B)
    P2('turnW.mp4', 0, -5.4, 52, 6.2, 3.49, 2.7, em=1.7, g=P)
    P2('turnW.mp4', 90, 5.4, 53, 6.2, 3.49, 2.7, em=1.7, g=P)
    for i in range(16):
        panel(
            ('page/wide-now', 'page/wide-results', 'page/wide-plan', 'page/wide-hood')[i % 4],
            5,
            2.81,
            ((-1) ** i * 11, 4 + i * 4.2, 3.4),
            (0, 0, (-1) ** i * -0.9),
            0.7,
        )

    def y(f):
        k = clamp(f / 24, 0, 3.999)
        i = int(k)
        t = k - i
        return -4.2 + D * (i + (0.24 * t / 0.62 if t < 0.62 else 0.24 + 0.76 * eio((t - 0.62) / 0.38, 2.2)))

    movcam(
        [
            (
                f,
                (0.5 * math.sin(f / 15), y(f), 1.9 + 0.35 * math.sin(f / 11)),
                (0.25 * math.sin(f / 15 + 0.6), y(f) + 9, 2.25),
                21,
                5 * math.sin(f / 13),
                lin1,
            )
            for f in range(-4, 101)
        ],
        -4,
        100,
    )
    return 96


def shot(name, width, loc, rot=(0, 0, 0), em=1.25, glow=None, top=False, thick=0.1, words=False):
    """A photo of the studio page as a slab, `width` wide; with `top`, loc is the top left corner.

    With `words`, only the light words of the photo show: no slab, no dark background.
    """
    im = bpy.data.images.load(picture('page/' + name), check_existing=True)
    h = width * im.size[1] / im.size[0]
    if top:
        loc = (loc[0] + width / 2, loc[1], loc[2] - h / 2)
    e = panel('page/' + name, width, h, loc, rot, em * 1.2, glow=glow, thick=thick)
    material = next(c for c in e.children if c.name.startswith('f')).data.materials[0]
    face = bsdf(material)
    face.inputs['Specular IOR Level'].default_value = 0  # no glare over the text
    face.inputs['Roughness'].default_value = 1
    if words:
        bpy.data.objects.remove(next(c for c in e.children if c.name.startswith('slab')))
        nodes, links = material.node_tree.nodes, material.node_tree.links
        grey, ramp = nodes.new('ShaderNodeRGBToBW'), nodes.new('ShaderNodeMapRange')
        ramp.inputs['From Min'].default_value, ramp.inputs['From Max'].default_value = 0.02, 0.5
        links.new(next(n for n in nodes if n.type == 'TEX_IMAGE').outputs['Color'], grey.inputs[0])
        links.new(grey.outputs[0], ramp.inputs['Value'])
        links.new(ramp.outputs['Result'], face.inputs['Alpha'])
        material.surface_render_method = 'BLENDED'
    return e


def s4():
    """480-672. You watch: the page fills up as the job moves. You decide: one note, sent."""
    world('#0c0915', fog=0.012)
    floor('#0e0b18', 0.13)
    SWAP, CLICK, GO = 92, 156, 168
    letter('y', mat('y', V, 0.35, coat=0.5), 2.2, 0.045, (0.3, 4.2, 0))

    def fly(e, a0, go, side, delay=0):
        """Drop in at a0 with a small bounce; leave to one side at go."""
        base = e.location.copy()
        rz = e.rotation_euler.z
        out_ = lambda f: ei((f - go - delay) / 12, 2.4)
        bake(
            e,
            'location',
            lambda f: (
                base.x + side * 30 * out_(f),
                base.y - 1.5 * out_(f),
                base.z + 9 * (1 - back((f - a0 + 8) / 9, 1.1)),
            ),
            -4,
            196,
        )
        bake(
            e,
            'rotation_euler',
            lambda f: (0, 0.05 * math.sin((f - a0) / 5) * math.exp(-max(0, f - a0) / 12), rz),
            -4,
            196,
        )

    # Part 1, left: the headline and the steps, as the page showed them at five moments of the job.
    states = [('source', 0), ('plan', 24), ('first', 36), ('drafts', 48), ('review', 60)]
    until = [a for _, a in states[1:]] + [SWAP + 14]
    LEFT, TOP, WIDE, YAW = -7.9, 6.2, 6.9, 0.10
    row = lambda k: TOP - 1.02 - k * 1.235
    for (state, a), b in zip(states, until):
        # 1.35: the headline is larger than on the page, so it reads at the size of a README
        width = WIDE * shots[state + '-title']['width'] / 396 * 1.35
        e = shot(state + '-title', width, (LEFT, -1.2, TOP), (0, 0, YAW), 2.4, top=True, words=True)
        fly(e, 4 if a == 0 else -40, SWAP, -1)
        show(e, a, b)
        for k, step in enumerate(('sources', 'plan', 'files', 'review')):
            name = f'{state}-step-{step}'
            if name not in shots:
                continue
            g = mat('sg', V, 0.3, emit=0.3)
            e = shot(name, WIDE, (LEFT, -1.2, row(k)), (0, 0, YAW), 1.35, g, top=True)
            lands = {'sources': 8, 'plan': 12, 'files': 24, 'review': 28}[step]
            fly(e, lands if a <= lands < b else -40, SWAP, -1, k)
            show(e, a, b)
            lit = {'sources': 12, 'plan': 24, 'files': 48, 'review': 60}[step]
            bakes(emi(g), lambda f, q=lit: 0.3 + (16 * math.exp(-(f - q) / 4) if f >= q else 0), -4, 110)
    # Part 1, right: the clips themselves, landing as they are made.
    for i in range(3):
        x = 0.05 + i * 2.42
        for state, a, b in (('drafts', 36 if i == 0 else 48, 60), ('review', 60, SWAP + 14)):
            name = f'{"first" if i == 0 and a == 36 else state}-clip-{i + 1}'
            g = mat('cg', V, 0.3, emit=0.3)
            e = shot(name, 2.2, (x, -1.2, 5.15), (0, 0, -0.08), 1.3, g, top=True)
            fly(
                e,
                a + (i - 1) * 3 if state == 'drafts' and i else a if state == 'drafts' else -40,
                SWAP,
                1,
                2 - i,
            )
            show(e, max(0, a - 9) if state == 'drafts' else a, b)
            q = a if state == 'drafts' else 60 + i * 6
            bakes(emi(g), lambda f, q=q: 0.3 + (16 * math.exp(-(f - q) / 4) if f >= q else 0), -4, 110)

    # Part 2: the player stopped on the moment, and the note, letter by letter.
    pg = mat('pg', B, 0.3, emit=0.8)
    pl = shot('player', 4.0, (-5.1, -1.2, 3.2), (0, 0, 0.12), 1.35, pg)
    fly(pl, 100, GO, -1)
    show(pl, 90)
    FW, FX, FY, FZ = 8.8, 2.55, -2.2, 3.15
    fh = FW * shots['form-00']['height'] / shots['form-00']['width']
    letters = sum(n.startswith('form-') for n in shots)
    typed = [102 + round(i * 48 / (letters - 1)) for i in range(letters)] + [CLICK + 2]
    fg = mat('fg', B, 0.3, emit=0.8)
    bakes(emi(fg), lambda f: 0.8 + (18 * math.exp(-(f - CLICK) / 4) if f >= CLICK else 0), 90, 196)
    for i in range(letters):
        e = shot(f'form-{i:02d}', FW, (FX, FY, FZ), (0, 0, -0.06), 1.45, fg)
        fly(e, 102 if i == 0 else -40, GO, 1)
        show(e, 90 if i == 0 else typed[i], typed[i + 1])
    ng = mat('ng', V, 0.3, emit=1)
    sent = shot('note-note', FW, (FX, FY, FZ), (0, 0, -0.06), 1.5, ng)
    bakes(emi(ng), lambda f: 1 + 20 * math.exp(-max(0, f - CLICK - 2) / 4), 150, 196)
    fly(sent, -40, GO, 1)
    show(sent, CLICK + 2)
    btn = shots['send-button']
    px = FX + (btn['x'] + btn['width'] * 0.62 - 0.5) * FW
    pz = FZ + (0.5 - btn['y'] - btn['height'] * 0.45) * fh
    p = pointer((0, 0, 0))
    bake(
        p,
        'location',
        lambda f: (
            mix(7.5, px, eio((f - 128) / 24)),
            FY - 0.55,
            mix(1.0, pz, eio((f - 128) / 24, 2.4)) - 0.05 * (0 <= f - CLICK + 2 < 5),
        ),
        -4,
        196,
    )
    bake(p, 'scale', lambda f: (lambda k: (k, k, k))(1 - 0.22 * (0 <= f - CLICK + 3 < 6)), -4, 196)
    show(p, 126, GO - 2)
    ring((px, FY - 0.5, 0.06), B, CLICK, 14, 20, 16)
    burst((px, FY - 0.4, pz), B, CLICK, 60, sp=0.34, seed=5, up=0.8, size=0.055)

    # The way out: through the gap of the y into the blue of the next letter.
    gw = mat('gw', B, 1, emit=0.01)
    bsdf(gw).inputs['Base Color'].default_value = (0, 0, 0, 1)
    glow_ = solid('glow', [rrect(9000, 6000, 30)], gw, 0.05, 0.01, (4500, 3000), 0.01, (0.3, 18, 6))
    show(glow_, GO)
    bakes(emi(gw), lambda f: 0.01 + 3.2 * ei((f - GO) / 23, 4), -4, 196)
    beat = lambda f: math.exp(-(f % 12) / 5) if 8 <= f < 72 else 0
    k = light('SPOT', 6000, (0, 14, 10), (0, 0, 3), V, 0.4, 50)
    bake(
        k.data,
        'energy',
        lambda f: 3000 + 2600 * beat(f) + (14000 * math.exp(-(f - CLICK) / 5) if f >= CLICK else 0),
        -4,
        196,
    )
    key = light('AREA', 420, (-3, -9, 9), (0.4, 3, 4), '#ece2ff', 3)
    key.data.specular_factor = 0.06  # its reflection on the y would sit behind the headline
    bake(key.data, 'energy', lambda f: 380 + 700 * (1 - eo((f - 6) / 34, 2)), -4, 196)
    movcam(
        [
            (-4, (-3.8, -15.5, 1.9), (-0.4, 0, 3.4), 27, -2),
            (12, (-1.6, -15.2, 1.9), (-0.2, 0, 3.35), 27, -1, lambda t: eo(t, 2.5)),
            (84, (0.9, -14.2, 2.1), (0.0, 0, 3.35), 27, 1, lin1),
            (100, (-0.9, -14.6, 1.8), (-0.1, 0, 3.3), 27, -1, lambda t: eio(t, 2.4)),
            (CLICK, (0.6, -13.5, 2.0), (0.2, 0, 3.3), 27, 1, lin1),
            (GO, (0.2, -13.4, 1.8), (0, 0, 3.4), 27, -1, lambda t: eo(t, 3)),
            (192, (0.29, 5.5, 5.62), (0.29, 16, 6.1), 21, 0, lambda t: 0.1 * t + 0.9 * ei(t, 2.1)),
            (196, (0.30, 9.0, 6.2), (0.30, 18, 6.3), 21, 0, lin1),
        ],
        -4,
        196,
        shake=lambda f: 0.25 * math.exp(-(f - CLICK) / 4) if f >= CLICK else 0,
        f=8,
        focus=lambda f: (0, -1.6, 2.8),
    )
    return 192


def s5():  # 672-864 Check: version 9 is refused, version 12 gets through
    world('#0a0710', fog=0.014)
    floor('#0b0a14', 0.11)
    X, Z = 0, 3.28
    FA, PA = 48, 144
    cm = mat('c', B, 0.33, coat=0.5)
    letter('c', cm, 1.7, 0.036, (0, 0, 0), bevel=0.06)
    sm = mat('sc', B, 0.4, emit=0.9, alpha=0.12)
    sm.surface_render_method = 'BLENDED'
    solid('scan', [arc(132.42, 380, 46, 0, 359, 90)], sm, 0.02, 0.001, CEN['c'], 0.036, (0, 0.3, 0))
    red, grn, blu = [(*lin(q), 1) for q in (RED, '#6fe06a', B)]
    st = lambda f: red if FA <= f < 92 else grn if f >= PA else blu
    hit = lambda f: max([math.exp(-(f - q) / 5) for q in (FA, 96, 120, PA) if f >= q] or [0])
    for n in ('Base Color', 'Emission Color'):
        bakes(bsdf(sm).inputs[n], st, -4, 196)
    bakes(emi(sm), lambda f: 0.6 + 7 * hit(f), -4, 196)
    bakes(bsdf(sm).inputs['Alpha'], lambda f: 0.10 + 0.3 * hit(f), -4, 196)

    def card(file, s, off, a, z, gm):
        return mpanel(
            file, s, off, 1.42, 2.524, (X, -0.45, Z), (0, 0, 0), 1.05, glow=gm, thick=0.09, loop=False
        )

    g9 = mat('g9', B, 0.3, emit=3)
    c9 = card('v9.mp4', 20, 25, 0, 0, g9)
    bakes(bsdf(g9).inputs['Emission Color'], lambda f: blu if f < FA else red, -4, 196)
    bakes(emi(g9), lambda f: 3 if f < FA else 5 + 30 * math.exp(-(f - FA) / 4), -4, 196)

    def p9(f):
        if f < 14:
            t = eo((f + 4) / 18, 3)
            return (mix(-13, 0, t), mix(-3, -0.45, t), Z + 0.5 * math.sin(math.pi * t))
        t = max(0, f - FA - 24)
        return (
            -0.62 * t if t else 0.06 * math.sin(f * 2.6) * math.exp(-(f - FA) / 4) * (f >= FA),
            -0.45 - 0.16 * t,
            Z + 0.22 * t - 0.028 * t * t,
        )

    bake(c9, 'location', p9, -4, 96)
    bake(
        c9,
        'rotation_euler',
        lambda f: (-0.09 * max(0, f - FA - 24), -0.12 * max(0, f - FA - 24), -0.5 * (1 - eo((f + 4) / 18))),
        -4,
        96,
    )
    show(c9, -4, 94)
    ln = solid(
        'line',
        [[(0, 0), (296, 0), (296, 4), (0, 4)]],
        mat('ln', '#dfe8ff', 0.4, emit=16),
        0.02,
        0.001,
        (148, 2),
        0.01,
    )

    def lz(f):
        for a, b in ((16, 46), (126 + 8, PA)):
            if a <= f <= b:
                return Z + 1.55 * math.cos((f - a) / (b - a) * math.pi * (3 if a == 16 else 1))
        return -5

    bake(ln, 'location', lambda f: (0, -0.62, lz(f)), -4, 196)
    for v, f0 in ((10, 96), (11, 120)):
        gm = mat('gx', B, 0.3, emit=5)
        q = card(f'v{v}.mp4', f0 - 6, 2 if v == 10 else 25, 0, 0, gm)
        bake(
            q,
            'location',
            lambda f, f0=f0: (
                mix(-12, 0, eo((f - f0 + 7) / 7)) if f < f0 + 9 else 14 * ei((f - f0 - 9) / 9, 2),
                -0.45,
                Z,
            ),
            f0 - 8,
            f0 + 20,
        )
        show(q, f0 - 7, f0 + 18)
    g12 = mat('g12', B, 0.3, emit=3)
    c12 = card('v12.mp4', 138, 43, 0, 0, g12)
    bakes(bsdf(g12).inputs['Emission Color'], lambda f: blu if f < PA else grn, -4, 196)
    bakes(emi(g12), lambda f: 3 if f < PA else 4.5 + 30 * math.exp(-(f - PA) / 4), -4, 196)
    bake(
        c12,
        'location',
        lambda f: (mix(-12, 0, eo((f - 127) / 8)), -0.45 - 1.5 * back((f - PA) / 10, 2) * (f > PA), Z),
        120,
        196,
    )
    show(c12, 127)

    def lab(s, x, z, size, h, em, a, b):
        m = mat('lb', h, 0.4, emit=em)
        t = text(s, size, (x, -1.9, z), m, ext=0.03 if size > 1 else 0.004)
        show(t, a, b)
        bakes(emi(m), lambda f: em + 14 * math.exp(-(f - a) / 3) if f >= a else em, a - 1, a + 20)
        bake(t, 'location', lambda f: (x + 1.6 * (1 - eo((f - a + 1) / 5)), -1.9, z), a - 1, a + 8)

    lab('v9', 2.55, 3.55, 1.35, '#e9e9ff', 1, 8, 92)
    lab('fail', 2.55, 2.3, 1.35, RED, 3.2, FA, 92)
    lab('"leaves the ball half out"', 2.6, 1.45, 0.6, '#f4f3ff', 1.3, FA + 3, 92)
    lab('v10', 2.55, 3.55, 1.35, '#e9e9ff', 1, 96, 118)
    lab('new crop', 2.58, 2.55, 0.8, B, 1.8, 96, 118)
    lab('new crop', 2.58, 2.55, 0.8, B, 1.8, 120, 136)
    lab('v11', 2.55, 3.55, 1.35, '#e9e9ff', 1, 120, 136)
    lab('v12', 2.55, 3.55, 1.35, '#e9e9ff', 1, 137, 300)
    lab('pass', 2.55, 2.3, 1.35, '#6fe06a', 3, PA, 300)
    # The answer to the note, as the page shows it: addressed in the version that passed.
    ag = mat('ag', '#6fe06a', 0.3, emit=2.5)
    answer = shot('fixed-note', 5.4, (5.3, -1.9, 0.98), (0, 0, -0.1), 1.5, ag)
    bakes(emi(ag), lambda f: 2.5 + 18 * math.exp(-max(0, f - PA - 12) / 4), 150, 196)
    bake(answer, 'location', lambda f: (5.3 + 9 * (1 - eo((f - PA - 7) / 8)), -1.9, 0.98), 148, 170)
    show(answer, PA + 6)
    ring((0, -1.2, 0.06), '#6fe06a', PA, 18, 22, 18)
    burst((0, -1, 1.6), RED, FA, 60, sp=0.42, seed=2, up=1)
    burst((0, -1, 1.6), '#6fe06a', PA, 80, sp=0.42, seed=8, up=1.1)
    k = light('SPOT', 5200, (0, 9, 8), (0, 0, 3), '#ffffff', 0.3, 60)
    bake(k.data, 'color', lambda f: st(f)[:3], -4, 196)
    bake(k.data, 'energy', lambda f: 4200 + 16000 * hit(f), -4, 196)
    s_ = light('AREA', 250, (7, -6, 2), (0, 0, 3), '#ffffff', 2)
    bake(s_.data, 'color', lambda f: st(f)[:3], -4, 196)
    bake(s_.data, 'energy', lambda f: 200 + 900 * hit(f), -4, 196)
    light('AREA', 800, (-6, -7, 6), (0, 0, 3), '#dde6ff', 3)
    movcam(
        [
            (-4, (-8.5, -9.5, 2.6), (-3.5, -0.5, 3.3), 25, -8),
            (14, (-3.2, -11.4, 1.4), (1.35, 0, 3.2), 28, -2, lambda t: eo(t, 3)),
            (47, (-1.9, -10.0, 1.6), (1.5, 0, 3.1), 28, 1, lin1),
            (52, (-2.2, -11.0, 1.5), (1.5, 0, 3.1), 28, -2, lambda t: eo(t, 3)),
            (92, (-1.6, -10.7, 1.5), (1.5, 0, 3.1), 28, -1, lin1),
            (143, (-0.4, -9.3, 2.0), (1.5, 0, 3.15), 28, 2, lin1),
            (150, (-2.6, -12.2, 1.2), (1.35, 0, 3.25), 27, -3, lambda t: eo(t, 3)),
            (180, (-1.9, -11.6, 1.3), (1.35, 0, 3.25), 27, -2, lin1),
            (196, (3.0, -8.0, 2.5), (9, 0, 3.4), 24, 6, lambda t: ei(t, 2.6)),
        ],
        -4,
        196,
        shake=lambda f: (
            0.55
            * sum(
                math.exp(-(f - q) / 3.4) * w
                for q, w in ((FA, 1), (96, 0.35), (120, 0.35), (PA, 0.9))
                if f >= q
            )
        ),
    )
    return 192


def s6():  # 864-960 Ship: three finished clips leave the s, then fly past us
    world('#12080d', fog=0.01)
    floor('#140a10', 0.1)
    letter('s', mat('s', P, 0.33, coat=0.5), 2.4, 0.042, (-4.6, 2.4, 0), bevel=0.07)
    hits = (5, 29, 53)
    for i, (fl, off, x, y, h, nm) in enumerate(
        (
            ('marsV.mp4', 0, 0.9, 0.2, 4.3, 'clip-1  24.2 s'),
            ('flameV.mp4', 130, 4.1, -1.0, 4.5, 'clip-2  25.0 s'),
            ('ballV.mp4', 0, 7.2, -2.4, 4.7, 'clip-3  37.1 s'),
        )
    ):
        f0 = hits[i]
        gm = mat('g%d' % i, P, 0.3, emit=2.4)
        e = mpanel(fl, f0, off, h * 9 / 16, h, (x, y, h / 2 + 0.12), (0, 0, -0.28), 1.15, glow=gm, thick=0.1)

        def pos(f, f0=f0, x=x, y=y, h=h, i=i):
            t = back((f - f0 + 5) / 12, 1.1)
            o = ei((f - 82 - i) / 12, 2.6)
            return (
                mix(-4, x, t) - o * (x - 0.5) * 0.65,
                mix(1.5, y, t) - o * 16,
                h / 2 + 0.12 + 1.6 * math.sin(math.pi * clamp((f - f0 + 5) / 12)) * 0.6 + o * 0.5,
            )

        bake(e, 'location', pos, -6, 100)
        bake(
            e, 'rotation_euler', lambda f, f0=f0: (0, 0.0, -0.28 - 2.6 * (1 - eo((f - f0 + 5) / 12))), -6, 100
        )
        bake(e, 'scale', lambda f, f0=f0: (lambda k: (k, k, k))(0.15 + 0.85 * eo((f - f0 + 5) / 9)), -6, 100)
        show(e, max(-5, f0 - 5))
        bakes(emi(gm), lambda f, f0=f0: 2.2 + 24 * math.exp(-abs(f - f0 - 7) / 3), -6, 100)
        t = text(
            nm,
            0.4,
            (x - h * 9 / 32, y - 0.35, h + 0.42),
            mat('n', '#e9e9ff', 0.4, emit=1.3),
            (math.pi / 2, 0, -0.28),
            ext=0.008,
        )
        show(t, f0 + 8, 81)
        burst((x, y + 0.4, 0), P, f0 + 7, 30, sp=0.3, seed=i + 20, up=0.8, size=0.05)
    k = light('SPOT', 8000, (-6, 14, 10), (-3, 0, 3), '#ff9fb4', 0.5, 60)
    bake(k.data, 'energy', lambda f: 6000 + 14000 * max(math.exp(-abs(f - q - 7) / 4) for q in hits), -6, 100)
    light('AREA', 1000, (-9, -8, 7), (-3, 2, 4), '#ffe3e9', 4)
    light('AREA', 260, (9, -8, 4), (3, 0, 2), O, 3)
    movcam(
        [
            (-4, (-6.5, -8.6, 1.0), (-3.6, 1, 3.4), 23, -7),
            (18, (-2.4, -13.6, 1.0), (0.3, 0, 3.0), 25, -4, lambda t: eo(t, 2.5)),
            (72, (0.6, -14.4, 1.1), (1.9, 0, 3.0), 25, -2, lin1),
            (100, (1.4, -15.2, 1.5), (2.1, 0, 2.9), 25, 1, lin1),
        ],
        -4,
        100,
        shake=lambda f: 0.22 * sum(math.exp(-(f - q - 7) / 3) for q in hits if f >= q + 7),
    )
    return 96


def s8():  # 1008-1250 the mark: four landings, the name, the press
    world('#090a13', fog=0.006)
    floor('#0b0c16', 0.12)
    LAND = (0, 12, 24, 36)
    PR = 192
    tm = mat('sl', SL, 0.3, coat=0.6)
    solid('tile', [rrect(512, 512, 112)], tm, 1.0, 0.08, (256, 512), 0.01, (0, 0, 0.02))
    for i, (k, h, dx, dz) in enumerate((('m', O, -1, 1), ('y', V, 1, 1), ('c', B, -1, -1), ('s', P, 1, -1))):
        f0 = LAND[i]
        m = mat(k, h, 0.33, emit=0.3, coat=0.4)
        objs = [solid(k, L[k], m, 0.34, 0.03, (256, 512), 0.01, (0, -0.62, 0.02))]
        if k == 'c':
            pmx = mat('cp', B, 0.33, emit=0.3, coat=0.4)
            objs.append(solid('cp', L['cp'], pmx, 0.34, 0.03, (256, 512), 0.01, (0, -0.62, 0.02)))
        fl = lambda f, f0=f0: clamp(-(f - f0) / 9)
        for o in objs:
            pr = o.name.startswith('cp')
            bake(
                o,
                'location',
                lambda f, pr=pr: (
                    dx * 9 * fl(f) ** 1.5,
                    -0.62
                    - 9 * fl(f) ** 1.3
                    - (0.10 * math.sin(math.pi * clamp((f - f0) / 6)) * (f >= f0))
                    + (0.16 * math.sin(math.pi * clamp((f - PR + 4) / 10)) if pr else 0),
                    0.02 + dz * 3.5 * fl(f) ** 1.5 + (2.2 * fl(f) if dz < 0 else 0),
                ),
                -9,
                245,
            )
            bake(
                o,
                'rotation_euler',
                lambda f: (math.pi / 2 + 1.4 * fl(f) * dz, 1.8 * fl(f) * dx, 0.0),
                -9,
                245,
            )
            show(o, f0 - 9)
        bakes(
            emi(m),
            lambda f: (
                0.24
                + 0.34 * eo((f - 46) / 14)
                + (8 * math.exp(-(f - f0) / 3) if f >= f0 else 0)
                + (1.0 * math.exp(-(f - 48) / 7) if f >= 48 else 0)
                + (2.2 * math.exp(-(f - PR - i * 2) / 8) if f >= PR + i * 2 else 0)
            ),
            -9,
            245,
        )
        cx = (CEN[k][0] - 256) * 0.01
        cz = (512 - (130 if dz > 0 else 380)) * 0.01
        burst((cx, -1.0, cz - 1.0), h, f0, 34, sp=0.34, seed=f0 + 40, up=0.8, size=0.05, wide=0.4)
    bakes(
        emi(pmx),
        lambda f: (
            0.3
            + (3 * math.exp(-(f - 48) / 8) + 0.9 if f >= 48 else 0)
            + (30 * math.exp(-(f - PR) / 6) if f >= PR else 0)
        ),
        -9,
        245,
    )
    ring((0, -0.1, 2.6), '#ffffff', 48, 14, 18, 8, flat=False)
    burst((-1.2, -1.1, 0.8), B, PR, 70, sp=0.42, seed=77, up=1)
    sw = light('AREA', 0, (-8, -6, 5), (0, -0.6, 2.6), '#ffffff', 1.2)
    bake(
        sw.data,
        'energy',
        lambda f: (
            1500 * max(0, math.sin(math.pi * clamp((f - 50) / 40)))
            + 1500 * max(0, math.sin(math.pi * clamp((f - 140) / 44)))
        ),
        -9,
        245,
    )
    bake(
        sw,
        'location',
        lambda f: (-9 + 18 * clamp((f - 50) / 40) if f < 120 else -9 + 18 * clamp((f - 140) / 44), -6, 5),
        -9,
        245,
    )
    hit = lambda f: max([math.exp(-(f - q) / 5) for q in LAND + (48, PR) if f >= q] or [0])
    for loc, c, e in (((-5, -7, 7), '#ffffff', 560), ((6, 5, 6), V, 500), ((-6, 5, 5), O, 500)):
        k = light('AREA', e, loc, (0, 0, 2.5), c, 3)
        bake(k.data, 'energy', lambda f, e=e: e * (1 + 1.3 * hit(f)), -9, 245)
    for x, c in ((-7, O), (-2.4, V), (2.4, B), (7, P)):
        k = light('SPOT', 4200, (x, 9, 10.5), (x * 0.45, 0, 2), c, 0.3, 36)
        bake(
            k.data,
            'energy',
            lambda f: (
                900
                + 3600 * eo((f - 46) / 10)
                + 7000 * hit(f)
                + (4200 * math.exp(-(f % 12) / 4) if 60 <= f < PR else 0)
            ),
            -9,
            245,
        )
    # The camera makes room on the right for the name (drawn in post)
    movcam(
        [
            (-9, (-3.4, -9.4, 1.2), (-0.4, 0, 3.0), 30, -8),
            (0, (-2.6, -9.9, 1.3), (-0.2, 0, 2.8), 30, -5, lin1),
            (36, (1.8, -9.6, 1.7), (0, 0, 2.65), 30, 3, lin1),
            (48, (2.6, -10.6, 1.8), (0, 0, 2.6), 31, 2, lambda t: eo(t, 2)),
            (68, (4.6, -15.6, 1.9), (3.56, 0, 2.75), 32, 0, lambda t: eio(t, 2.4)),
            (192, (1.6, -13.9, 2.1), (3.44, 0, 2.72), 32, 0, lin1),
            (245, (1.1, -13.5, 2.1), (3.42, 0, 2.72), 32, 0, lambda t: eo(t, 2)),
        ],
        -9,
        245,
        shake=lambda f: 0.34 * sum(math.exp(-(f - q) / 3) for q in LAND + (PR,) if f >= q),
    )
    return 242


def s3b():  # 360-384 the circle becomes the c; the play button flies at us
    world('#0a1020', fog=0.0)
    letter('c', mat('c', B, 0.32, emit=0.35, coat=0.5), 1.4, 0.03, (0, 0, 0.02))
    m = mat('cp', '#dbe6ff', 0.3, emit=2.2)
    o = letter('cp', m, 1.4, 0.03, (0, 0, 0.02))
    Z = 2.75
    bake(
        o,
        'location',
        lambda f: (
            -0.1 * ei((f - 12) / 12),
            -(0.25 * math.sin(math.pi * clamp((f - 7) / 5)) * -1 + 17.2 * ei((f - 11) / 12.5, 2.6)),
            0.02 - 0.2 * ei((f - 12) / 12),
        ),
        -3,
        28,
    )
    bakes(emi(m), lambda f: 2.2 + 16 * math.exp(-abs(f - 12) / 2.5), -3, 28)
    back_ = mat('bk', '#182445', 0.6, emit=0.25)
    solid('bk', [rrect(4000, 3000, 30)], back_, 0.05, 0.01, (2000, 1500), 0.01, (0, 5, 2.7))
    light('AREA', 1500, (-7, -9, 8), (0, 0, 2.7), '#ffffff', 3)
    light('AREA', 900, (7, -5, 0), (0, 0, 2.7), V, 2)
    ring((0, -0.8, Z), '#ffffff', 12, 9, 14, 14, flat=False)
    burst((0, -1, Z - 1), B, 12, 50, sp=0.4, seed=3, up=1, wide=0.5)
    movcam(
        [
            (-3, (0, -17.2, Z), (0, 0, Z), 35, 0),
            (24, (0, -16.2, Z), (0, 0, Z), 35, 4, lin1),
            (28, (0, -15.9, Z), (0, 0, Z), 35, 4, lin1),
        ],
        -3,
        28,
        shake=lambda f: 0.2 * math.exp(-(f - 12) / 3) if f >= 12 else 0,
    )
    return 24


# scene name -> number in the file names, the function that builds it
SC = {
    's3t': (11, s3t),
    's3b': (4, s3b),
    's1': (1, s1),
    's2': (2, s2),
    's3a': (3, s3a),
    's3c': (5, s3c),
    's4': (6, s4),
    's5': (7, s5),
    's6': (8, s6),
    's8': (10, s8),
}
# Fast moves need more motion blur steps, or the blur shows separate copies: (first, last, steps).
BLUR = {
    's3c': [(16, 28, 8), (88, 96, 8)],
    's3t': [(0, 999, 4)],
    's4': [(84, 100, 4), (156, 192, 4)],
    's6': [(0, 999, 4)],
}


if __name__ == '__main__':
    name, mode = A[0], A[1]
    number, build = SC[name]
    length = build()
    final = mode == 'final'
    first = int(A[2]) if len(A) > 2 else 0
    last = int(A[3]) if len(A) > 3 else length
    step = int(A[4]) if len(A) > 4 else 1
    folder = out('render' if final else 'draft')
    os.makedirs(folder, exist_ok=True)
    setup(
        number,
        32 if final else 12,
        (1920, 1080) if final else (960, 540),
        folder,
        range(first, last, step),
        lambda f: next((n for a, b, n in BLUR.get(name, []) if a <= f < b), 1),
    )
