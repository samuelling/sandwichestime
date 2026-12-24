"""Materials of the house, as Blender node trees for the path tracer. The names are the contract with src/scene/surfaces.js,
which has the same materials for the page; numbers and textures should agree.

Textures come from a source folder (SRC, tools/fetch_sources.py) at full size; the page gets smaller copies.
"""
import bpy, os
SRC = os.environ.get('HOUSE_SRC', os.path.expanduser('~/kitchen/src'))

def img(path, srgb=False):
    p = path if os.path.isabs(path) else os.path.join(SRC, path); im = bpy.data.images.get(os.path.basename(p)) or bpy.data.images.load(p)
    im.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'; return im

class N:
    """A material under construction: n(type, **settings) makes a node, link connects."""
    def __init__(self, name):
        self.mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        try: self.mat.use_nodes = True
        except Exception: pass
        self.t = self.mat.node_tree; self.t.nodes.clear(); self.out = self.n('ShaderNodeOutputMaterial')
    def n(self, kind, **kw):
        x = self.t.nodes.new(kind)
        for k, v in kw.items():
            if k.startswith('in_'): x.inputs[int(k[3:])].default_value = v
            else: setattr(x, k, v)
        return x
    def link(self, a, b): self.t.links.new(a, b)
    def uv(self, size=1.0, off=(0, 0), turn=0.0, layer='UVMap'):
        """Texture coordinates for a texture that covers `size` metres (or (u, v) metres)."""
        s = (size, size) if not isinstance(size, (tuple, list)) else size; u = self.n('ShaderNodeUVMap', uv_map=layer); m = self.n('ShaderNodeMapping'); m.inputs['Scale'].default_value = (1 / s[0], 1 / s[1], 1); m.inputs['Location'].default_value = (off[0], off[1], 0); m.inputs['Rotation'].default_value = (0, 0, turn); self.link(u.outputs[0], m.inputs[0]); return m.outputs[0]
    def tex(self, path, uv, srgb=False): x = self.n('ShaderNodeTexImage', image=img(path, srgb)); self.link(uv, x.inputs[0]); return x.outputs[0]
    def mix(self, a, b, f, mode='MIX'):
        x = self.n('ShaderNodeMix', data_type='RGBA', blend_type=mode); I = x.inputs
        for sock, val in ((I[0], f), (I[6], a), (I[7], b)):
            if hasattr(val, 'links'): self.link(val, sock)
            else: sock.default_value = val if not isinstance(val, tuple) or len(val) == 4 else (*val, 1)
        return x.outputs[2]
    def math(self, op, a, b=0.0, c=0.0):
        x = self.n('ShaderNodeMath', operation=op)
        for sock, val in zip(x.inputs, (a, b, c)):
            if hasattr(val, 'links'): self.link(val, sock)
            else: sock.default_value = val
        return x.outputs[0]
    def remap(self, v, a, b): return self.math('MULTIPLY_ADD', v, b - a, a)      # 0..1 -> a..b
    def bsdf(self, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, normal=None, strength=1.0, **kw):
        b = self.n('ShaderNodeBsdfPrincipled'); I = b.inputs
        for k, v in dict({'Base Color': color, 'Roughness': rough, 'Metallic': metal}, **kw).items():
            if hasattr(v, 'links'): self.link(v, I[k])
            else: I[k].default_value = (*v, 1) if isinstance(v, tuple) and len(v) == 3 else v
        if normal is not None: x = self.n('ShaderNodeNormalMap'); x.inputs[0].default_value = strength; x.uv_map = 'UVMap'; self.link(normal, x.inputs[1]); self.link(x.outputs[0], I['Normal'])
        self.link(b.outputs[0], self.out.inputs[0]); return b

def scanned(m, path, size, srgb_name='diffuse', res='4k', **kw):
    uv = m.uv(size); d = path; f = lambda k: f'{d}/{d}_{k}_{res}.jpg'; return uv, m.tex(f(srgb_name), uv, True), m.tex(f('rough'), uv), m.tex(f('nor_gl'), uv)

def thin(m, ior):
    """How much a thin clear sheet mirrors: the same from both sides (Blender's node would take the back for the inside of a solid)."""
    f = m.n('ShaderNodeFresnel'); g = m.n('ShaderNodeNewGeometry'); m.link(m.math('MULTIPLY_ADD', g.outputs['Backfacing'], 1 / ior - ior, ior), f.inputs[0]); return f

def lum(hex_): c = [((hex_ >> s) & 255) / 255 for s in (16, 8, 0)]; return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)

def build(gen):
    """gen: folder with the generated textures (tools/make_textures.py)."""
    M = {}; g = lambda f: os.path.join(gen, f)
    def flat(name, color, rough=0.5, metal=0.0, **kw): m = N(name); m.bsdf(color, rough, metal, **kw); M[name] = m.mat; return m
    # ---- worktop
    m = N('stone'); uv = m.uv(2.4); smear = m.tex('Smear004/Smear004_2K-JPG_Roughness.jpg', m.uv(1.7)); m.bsdf(m.tex(g('stone_color.jpg'), uv, True), m.math('MULTIPLY_ADD', smear, 0.10, 0.10), 0.0, **{'IOR': 1.5}); M['stone'] = m.mat
    flat('sealant', (0.80, 0.79, 0.76), 0.35)
    # ---- tiles: one glaze, each tile a slightly different batch
    m = N('glaze'); a = m.n('ShaderNodeVertexColor', layer_name='tint'); s = m.n('ShaderNodeSeparateColor'); m.link(a.outputs[0], s.inputs[0]); col = m.mix((0.80, 0.785, 0.745), (0.885, 0.875, 0.845), s.outputs[0]); col = m.mix(col, (0.86, 0.835, 0.775), m.math('MULTIPLY', s.outputs[1], 0.5))
    m.bsdf(col, m.math('MULTIPLY_ADD', s.outputs[1], 0.05, 0.055), 0.0, m.tex(g('glaze_normal.png'), m.uv(0.5)), 0.125, **{'IOR': 1.54}); M['glaze'] = m.mat
    m = N('grout'); m.bsdf(m.mix((0.50, 0.485, 0.45), (0.62, 0.605, 0.57), m.tex(g('grain.jpg'), m.uv(0.35))), 0.92, 0.0, m.tex(g('grain_normal.png'), m.uv(0.12)), 0.8); M['grout'] = m.mat
    # ---- paint
    def paint(name, color, rough=0.40, normal=0.35, grain=0.45): m = N(name); uv = m.uv(grain); r = m.tex(g('paint_rough.jpg'), uv); m.bsdf(color, m.math('MULTIPLY_ADD', m.math('SUBTRACT', r, 0.5), 0.16, rough), 0.0, m.tex(g('paint_normal.png'), uv), normal); M[name] = m.mat
    paint('paint_sage', (0.170, 0.215, 0.150), 0.36); paint('paint_white', (0.80, 0.78, 0.725), 0.38, 0.25)
    for name, color in (('plaster', (0.79, 0.752, 0.675)), ('ceiling', (0.83, 0.815, 0.775))): m = N(name); uv = m.uv(1.5); m.bsdf(color, 0.86, 0.0, m.tex('beige_wall_001/beige_wall_001_nor_gl_2k.jpg', uv), 0.55); M[name] = m.mat
    flat('carcass', (0.70, 0.665, 0.60), 0.6); flat('plinth', (0.018, 0.018, 0.018), 0.55); flat('slot_dark', (0.012, 0.012, 0.012), 0.6); flat('gasket', (0.60, 0.60, 0.59), 0.7)
    # ---- wood
    def wood(name, tint=None, k=0.0, rough=(0.30, 0.55), d='oak_veneer_01', size=1.83, res='4k'):
        m = N(name); uv, c, r, n = scanned(m, d, size, res=res); c = m.mix(c, tint, k, 'MIX') if tint else c; m.bsdf(c, m.remap(r, *rough), 0.0, n, 0.8); M[name] = m.mat
    wood('oak', (0.60, 0.44, 0.275), 0.38); wood('birch', (0.80, 0.66, 0.46), 0.55); m = N('parquet'); uv, c, r, n = scanned(m, 'herringbone_parquet', 3.4 * 0.62); m.bsdf(m.mix(c, (0.42, 0.28, 0.165), 0.15), m.remap(r, 0.22, 0.55), 0.0, n, 1.0); M['parquet'] = m.mat
    # ---- metals
    def metal(name, color, rough, wear=0.10, brushed=False, scale=0.6):
        m = N(name)
        if brushed: uv = m.uv(scale); r = m.tex('Metal009/Metal009_2K-JPG_Roughness.jpg', uv); m.bsdf(color, m.math('MULTIPLY_ADD', r, 0.25, rough), 1.0, m.tex('Metal009/Metal009_2K-JPG_NormalGL.jpg', uv), 0.5, Anisotropic=0.6)
        else: r = m.tex('Smear004/Smear004_2K-JPG_Roughness.jpg', m.uv(0.35)); m.bsdf(color, m.math('MULTIPLY_ADD', r, wear, rough), 1.0)
        M[name] = m.mat
    metal('brass', (0.72, 0.505, 0.235), 0.20); metal('steel', (0.62, 0.62, 0.61), 0.06, 0.06); metal('steel_satin', (0.60, 0.595, 0.58), 0.21); metal('steel_brushed', (0.56, 0.56, 0.555), 0.20, brushed=True); metal('chrome', (0.66, 0.66, 0.65), 0.05, 0.05); metal('iron_black', (0.03, 0.03, 0.03), 0.45)
    # ---- hob, fridge, plastics, stoneware
    m = N('hob_glass'); u = m.n('ShaderNodeUVMap', uv_map='UVMap'); p = m.tex(g('hob_print.png'), u.outputs[0], True); m.bsdf(m.mix((0.0045, 0.0045, 0.005), p, 1.0, 'ADD'), 0.045, 0.0, **{'IOR': 1.52}); M['hob_glass'] = m.mat
    paint('fridge', (0.735, 0.715, 0.66), 0.24, 0.12, 0.25); flat('fridge_inner', (0.80, 0.80, 0.79), 0.4); flat('plastic_white', (0.80, 0.79, 0.765), 0.34); flat('enamel_white', (0.80, 0.78, 0.735), 0.22)
    flat('stoneware_cream', (0.70, 0.645, 0.53), 0.26); flat('stoneware_blue', (0.052, 0.098, 0.165), 0.26); flat('cork', (0.36, 0.22, 0.12), 0.9)
    # ---- cloth
    def cloth(name, color, size=0.27, d='rough_linen', tex=None): m = N(name); uv = m.uv(size); n = m.tex(f'{d}/{d}_nor_gl_2k.jpg', uv); m.bsdf(m.tex(tex, m.uv((1, 1)), True) if tex else color, 0.92, 0.0, n, 0.8, **{'Sheen Weight': 0.25, 'Sheen Roughness': 0.5}); M[name] = m.mat
    cloth('linen_blind', (0.68, 0.62, 0.49)); cloth('linen_runner', (0.42, 0.345, 0.22)); cloth('linen_apron', (0.17, 0.225, 0.30)); cloth('towel_stripe', (0.76, 0.735, 0.67))
    # ---- glass (thin: no refraction, so light gets through without noise) and lamps
    for name, tint in (('glass', (0.97, 0.985, 0.975)), ('glass_shelf', (0.90, 0.95, 0.93)), ('plastic_clear', (0.86, 0.89, 0.90)), ('picture_glass', (1, 1, 1)), ('glass_smoked', (0.52, 0.46, 0.40))):
        m = N(name); t = m.n('ShaderNodeBsdfTransparent'); t.inputs[0].default_value = (*tint, 1); gl = m.n('ShaderNodeBsdfGlossy'); gl.inputs['Roughness'].default_value = 0.02; f = thin(m, 1.5); x = m.n('ShaderNodeMixShader'); m.link(f.outputs[0], x.inputs[0]); m.link(t.outputs[0], x.inputs[1]); m.link(gl.outputs[0], x.inputs[2]); m.link(x.outputs[0], m.out.inputs[0]); M[name] = m.mat
    for name, color, power in (('lamp_strip', (1.0, 0.80, 0.55), 9.0), ('lamp_down', (1.0, 0.86, 0.68), 6.0), ('glass_opal', (1.0, 0.82, 0.58), 3.0)):
        m = N(name); e = m.n('ShaderNodeEmission'); e.inputs[0].default_value = (*color, 1); e.inputs[1].default_value = power; m.link(e.outputs[0], m.out.inputs[0]); M[name] = m.mat
    return M
