"""hevy-clips/1 bundle writer.  Spec: blender/contract/bundle-v1.md

Modes (Blender modes need a fresh `blender -b` process each; they change modifiers in memory):

  Blender, one clip per process, writes a clip fragment (JSON) into a staging dir:
    blender -b <scene.blend> --factory-startup --python-exit-code 1 --python export_bundle.py -- \
        clip --id <exercise-id> [--config export.json] [--out exports/bundle/staging]

  Blender, one quality per process, writes the shared mesh (legacy asset format) into a staging dir:
    blender -b scenes/DumbbellPress-Activation.blend --factory-startup --python-exit-code 1 \
        --python export_bundle.py -- mesh --quality mobile|full [--out exports/bundle/staging/mesh-<q>]

  Blender, edit one keyframe and save a DISPOSABLE copy (refuses scenes/ and clips/ paths):
    blender -b <copy.blend> --python export_bundle.py -- trace-edit --bone "Upper arm.L" \
        --frame 49 --index 1 --delta 0.05 --save /tmp/x/edited.blend

  Plain python (no Blender), assemble fragments + mesh into a bundle directory:
    python3 export_bundle.py assemble --quality mobile --fragments a.clip.json b.clip.json \
        --mesh-dir exports/bundle/staging/mesh-mobile --mesh-mode copy --out exports/bundle/mobile
"""
import argparse
import base64
import gzip
import hashlib
import json
import math
import os
import shutil
import struct
import sys
from array import array
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
VOCAB = json.loads((HERE / 'contract' / 'vocab-v1.json').read_text(encoding='utf-8'))
SCHEMA = 'hevy-clips/1'
FRAGMENT_SCHEMA = 'hevy-clip-fragment/1'
FPS = VOCAB['fps']
TRACK_ORDER = ['bones', 'morph', 'activation', 'grips', 'equipment']
GRIP_CHANNELS = ['L', 'R']
IDENTITY12 = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0]
# Paths no writer in this file may ever write into.
PROTECTED = [HERE / 'scenes', HERE / 'clips', HERE / 'exports' / 'mobile', HERE / 'exports' / 'full']
# Mesh part name prefix -> equipment object it belongs to (legacy mesh naming).
MESH_BINDINGS = [('Dumbbell | L', 'dumbbell.L'), ('Dumbbell | R', 'dumbbell.R'), ('Bench | ', 'bench')]
# Active rig action of the flat bench scenes: scenes/DumbbellPress-Activation.blend, clips/dumbbell-bench-press.
FLAT_BENCH_ACTIONS = ('Dumbbell Bench Press', 'dumbbell-bench-press')


def f32(x):
    return struct.unpack('<f', struct.pack('<f', float(x)))[0]


def samples_for(duration):
    n = round(duration * FPS) + 1
    if abs((n - 1) - duration * FPS) > 1e-6:
        raise ValueError('duration %r is not a whole number of 1/%d s frames' % (duration, FPS))
    return n


def workout_durations():
    data = json.loads((PROJECT / 'src' / 'workout.json').read_text(encoding='utf-8'))
    return {e['id']: e['duration'] for e in data['exercises']}


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def is_protected(path):
    p = Path(path).resolve()
    for root in PROTECTED:
        r = root.resolve()
        if p == r or r in p.parents:
            return True
    return False


def show(path):
    """Path for logs: project-relative, never an absolute home or temp path."""
    p = Path(path).resolve()
    try:
        return str(p.relative_to(PROJECT.resolve()))
    except ValueError:
        return '<outside-project>/' + p.name


def guard_write(path):
    if is_protected(path):
        raise RuntimeError('Refusing to write into protected path %s' % path)


# ---------------------------------------------------------------- fragments

def check_fragment(frag):
    """Return a list of contract errors for one clip fragment (empty list means valid)."""
    err = []
    e = err.append
    if frag.get('schema') != FRAGMENT_SCHEMA:
        e('schema must be %s' % FRAGMENT_SCHEMA)
    cid = frag.get('id')
    if cid not in VOCAB['exerciseIds']:
        e('unknown exercise id %r' % cid)
    try:
        n = samples_for(frag['duration'])
        if frag.get('samples') != n:
            e('%s: samples %r != round(duration*30)+1 = %d' % (cid, frag.get('samples'), n))
    except (KeyError, ValueError, TypeError) as x:
        e('%s: bad duration (%s)' % (cid, x))
        n = frag.get('samples', 0)
    if not isinstance(frag.get('loop'), bool):
        e('%s: loop must be boolean' % cid)
    src = frag.get('source') or {}
    if src.get('kind') not in ('blender', 'legacy-asset', 'procedural-js', 'synthetic'):
        e('%s: source.kind missing or unknown' % cid)
    eq = frag.get('equipment') or {}
    if eq.get('type') not in VOCAB['equipmentTypes']:
        e('%s: equipment.type %r not in %s' % (cid, eq.get('type'), VOCAB['equipmentTypes']))
    known_objects = {o['name'] for o in VOCAB['equipmentObjects']}
    tracks = frag.get('tracks') or {}
    for name in TRACK_ORDER:
        if name not in tracks:
            e('%s: missing track %s' % (cid, name))
            continue
        t = tracks[name]
        stride = VOCAB['tracks'][name]['stride']
        ch = t.get('channels')
        if not isinstance(ch, list) or len(set(ch)) != len(ch):
            e('%s.%s: channels must be a list of unique names' % (cid, name))
            continue
        width = len(ch) * stride
        data = t.get('data')
        if not isinstance(data, list) or len(data) != n:
            e('%s.%s: data must have %d rows' % (cid, name, n))
            continue
        for i, row in enumerate(data):
            if len(row) != width or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in row):
                e('%s.%s: row %d must be %d finite numbers' % (cid, name, i, width))
                break
        if name == 'bones' and ch != VOCAB['bones']:
            e('%s.bones: channels must be exactly %s' % (cid, VOCAB['bones']))
        if name == 'morph' and not set(ch) <= set(VOCAB['morphChannels']):
            e('%s.morph: channels must come from %s' % (cid, VOCAB['morphChannels']))
        if name == 'activation':
            ids = {c['id'] for c in VOCAB['activationChannels']}
            if not ch or not set(ch) <= ids:
                e('%s.activation: channels must be non-empty and from the vocabulary' % cid)
        if name in ('morph', 'activation'):
            if any(v < 0 or v > 1 for row in data for v in row):
                e('%s.%s: values must lie in [0, 1]' % (cid, name))
        if name == 'grips' and ch != GRIP_CHANNELS:
            e('%s.grips: channels must be %s' % (cid, GRIP_CHANNELS))
        if name == 'equipment':
            unknown = set(ch) - known_objects
            if unknown:
                e('%s.equipment: unknown objects %s' % (cid, sorted(unknown)))
            if ch != eq.get('objects'):
                e('%s.equipment: track channels must equal equipment.objects' % cid)
            missing = set(VOCAB['requiredEquipment'].get(eq.get('type'), [])) - set(ch)
            if missing:
                e('%s.equipment: type %s requires %s' % (cid, eq.get('type'), sorted(missing)))
            # Same per-exercise rule as contract/validate.cjs and the viewer's decoder, which drops such a clip.
            absent = [o for o in VOCAB['requiredEquipmentByClip'].get(cid, []) if o not in ch]
            if absent:
                e('%s: missing required equipment object(s) for this exercise: %s' % (cid, ', '.join(absent)))
    grips = frag.get('grips') or {}
    for side in GRIP_CHANNELS:
        g = grips.get(side) or {}
        if g.get('type') not in VOCAB['gripTypes']:
            e('%s.grips.%s.type must be one of %s' % (cid, side, VOCAB['gripTypes']))
        if g.get('object') is not None and g.get('object') not in (eq.get('objects') or []):
            e('%s.grips.%s.object must be listed in equipment.objects' % (cid, side))
    for ph in frag.get('phases') or []:
        if not (isinstance(ph, list) and len(ph) == 2 and 0 <= ph[0] <= frag.get('duration', 0)):
            e('%s.phases entries must be [startSeconds, label] within the clip' % cid)
            break
    return err


def write_fragment(frag, out_dir):
    errors = check_fragment(frag)
    if errors:
        raise ValueError('Invalid fragment:\n  ' + '\n  '.join(errors))
    out_dir = Path(out_dir)
    guard_write(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / (frag['id'] + '.clip.json')
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(frag, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    os.replace(str(tmp), str(path))
    return path


# ---------------------------------------------------------------- bundle assembly

def mesh_section(mesh_dir, mode, out_dir):
    """mode 'copy' copies asset.b64 + names.json next to bundle.json; 'ref' stores relative paths."""
    if mesh_dir is None:
        return None, []
    mesh_dir = Path(mesh_dir)
    asset, names_path = mesh_dir / 'asset.b64', mesh_dir / 'names.json'
    names = json.loads(names_path.read_text(encoding='utf-8'))
    raw = gzip.decompress(base64.b64decode(asset.read_bytes().strip()))
    hdr_len = struct.unpack_from('<I', raw, 0)[0]
    pieces = json.loads(raw[4:4 + hdr_len].decode())[3]
    if len(pieces) != len(names):
        raise ValueError('names.json does not pair with asset.b64 in %s' % mesh_dir)
    bindings = {}
    for part in names:
        for prefix, obj in MESH_BINDINGS:
            if part.startswith(prefix):
                bindings.setdefault(obj, []).append(part)
    if mode == 'copy':
        copies = [(asset, 'asset.b64'), (names_path, 'names.json')]
        rel_asset, rel_names = 'asset.b64', 'names.json'
    else:
        copies = []
        rel_asset = os.path.relpath(str(asset.resolve()), str(Path(out_dir).resolve()))
        rel_names = os.path.relpath(str(names_path.resolve()), str(Path(out_dir).resolve()))
    sec = {
        'format': 'hevy-asset/legacy',
        'asset': rel_asset.replace(os.sep, '/'),
        'names': rel_names.replace(os.sep, '/'),
        'assetSha256': sha256_file(asset),
        'namesSha256': sha256_file(names_path),
        'parts': len(names),
        'legacyPoses': {'samples': 91, 'width': 76, 'clip': 'dumbbell-bench-press'},
        'bindings': bindings,
    }
    return sec, copies


def assemble(fragments, out_dir, quality, mesh_dir=None, mesh_mode='copy', generator=None, note=None, require_new=False):
    out_dir = Path(out_dir)
    guard_write(out_dir)
    if quality not in ('mobile', 'full'):
        raise ValueError('quality must be mobile or full')
    frags = []
    for f in fragments:
        frag = json.loads(Path(f).read_text(encoding='utf-8')) if not isinstance(f, dict) else f
        errors = check_fragment(frag)
        if errors:
            raise ValueError('Invalid fragment %s:\n  %s' % (f if not isinstance(f, dict) else frag.get('id'), '\n  '.join(errors)))
        frags.append(frag)
    ids = [f['id'] for f in frags]
    if len(set(ids)) != len(ids):
        raise ValueError('duplicate clip ids %s' % ids)
    order = VOCAB['exerciseIds']
    frags.sort(key=lambda f: order.index(f['id']))
    blob = array('f')
    clips = []
    for frag in frags:
        tracks = {}
        for name in TRACK_ORDER:
            t = frag['tracks'][name]
            offset = len(blob) * 4
            for row in t['data']:
                blob.extend(row)
            tracks[name] = {'offset': offset, 'width': len(t['channels']) * VOCAB['tracks'][name]['stride'],
                            'stride': VOCAB['tracks'][name]['stride'], 'channels': list(t['channels'])}
        entry = {k: frag[k] for k in ('id', 'duration', 'samples', 'loop', 'source', 'equipment', 'grips')}
        # Shader group id k+1 (V[13] in src/geom.js) shows activation channel k.
        entry['groupChannels'] = list(frag['tracks']['activation']['channels'])
        if frag.get('phases'):
            entry['phases'] = frag['phases']
        entry['tracks'] = tracks
        clips.append(entry)
    if sys.byteorder != 'little':
        blob.byteswap()
    data = blob.tobytes()
    mesh, copies = mesh_section(mesh_dir, mesh_mode, out_dir)
    bundle = {
        'schema': SCHEMA,
        'quality': quality,
        'fps': FPS,
        'units': {'time': 's', 'length': 'm'},
        'axes': 'blender-world: Z up, right-handed, meters (same space as src/geom.js and viewMatrix)',
        'interpolation': 'linear',
        'matrix': 'affine 3x4, column-major: x-axis xyz, y-axis xyz, z-axis xyz, translation xyz',
        'generator': generator or {'tool': 'blender/export_bundle.py'},
        'clipsData': {'file': 'clips.bin', 'encoding': 'float32le', 'bytes': len(data),
                      'sha256': hashlib.sha256(data).hexdigest()},
        'mesh': mesh,
        'clips': clips,
    }
    if note:
        bundle['note'] = note
    if require_new and out_dir.exists():
        raise RuntimeError('Refusing to write into existing directory %s (choose a new output directory)' % out_dir)
    # Preserve whatever was there before in a new timestamped backup; earlier backups are never touched.
    if out_dir.exists() and any(out_dir.iterdir()):
        import time
        stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
        prev = out_dir.parent / '.prev' / ('%s-%s' % (out_dir.name, stamp))
        guard_write(prev)
        if prev.exists():
            raise RuntimeError('Backup %s already exists; retry in a second' % prev)
        prev.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(str(out_dir), str(prev))
        print('BACKUP', show(out_dir), '->', show(prev), flush=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    for src, name in copies:
        shutil.copyfile(str(src), str(out_dir / name))
    (out_dir / 'clips.bin.tmp').write_bytes(data)
    os.replace(str(out_dir / 'clips.bin.tmp'), str(out_dir / 'clips.bin'))
    text = json.dumps(bundle, indent=1, ensure_ascii=False) + '\n'
    (out_dir / 'bundle.json.tmp').write_text(text, encoding='utf-8')
    os.replace(str(out_dir / 'bundle.json.tmp'), str(out_dir / 'bundle.json'))
    print('BUNDLE', show(out_dir), quality, [c['id'] for c in clips], len(data), 'bytes', flush=True)
    return out_dir


# ---------------------------------------------------------------- Blender: clip sampling

# Defaults reproduce the approved flat press in scenes/DumbbellPress-Activation.blend exactly.
LEGACY_BENCH_CONFIG = {
    'id': 'dumbbell-bench-press',
    'loop': True,
    'rig': 'Press controls',
    'root': 'world',
    'bones': {b: 'bone:' + b for b in VOCAB['bones'][1:]},
    'morph': [{'channel': 'chest', 'object': 'Chest.L', 'key': 1}],
    'activation': [
        {'channel': 'pectoralis-major', 'material': 'Fascicles  /  Pectoralis major', 'node': 'Relative activation'},
        {'channel': 'deltoid', 'material': 'Fascicles  /  Deltoid', 'node': 'Relative activation'},
        {'channel': 'triceps-brachii', 'material': 'Fascicles  /  Triceps brachii', 'node': 'Relative activation'},
    ],
    'equipment': {'type': 'dumbbell', 'objects': {'dumbbell.L': 'bone:Hand.L', 'dumbbell.R': 'bone:Hand.R', 'bench': 'world'}},
    'grips': {
        'L': {'type': 'pronated', 'object': 'dumbbell.L', 'frame': 'bone:Hand.L', 'offset': [0, 0, 0], 'contact': 1},
        'R': {'type': 'pronated', 'object': 'dumbbell.R', 'frame': 'bone:Hand.R', 'offset': [0, 0, 0], 'contact': 1},
    },
    # Same thresholds as src/kinematics.js for e===4, in seconds.
    'phases': [[0, 'Lockout'], [0.045, 'Lowering'], [1.56, 'Bottom'], [1.77, 'Pressing'], [2.874, 'Lockout']],
}


def round6(m):
    return [round(x, 6) for col in m.col for x in col[:3]]


def blender_clip(args):
    import bpy
    from mathutils import Matrix, Vector
    if args.config:
        cfg = json.loads(Path(args.config).read_text(encoding='utf-8'))
    else:
        side = Path(bpy.data.filepath).with_name('export.json') if bpy.data.filepath else None
        if side and side.exists():
            cfg = json.loads(side.read_text(encoding='utf-8'))
        elif args.id == 'dumbbell-bench-press':
            cfg = LEGACY_BENCH_CONFIG
        else:
            raise RuntimeError('No export.json next to the scene and no --config for %s' % args.id)
    if cfg.get('id', args.id) != args.id:
        raise RuntimeError('Config id %r does not match --id %r' % (cfg.get('id'), args.id))
    s = bpy.context.scene
    if s.render.fps != FPS or abs(s.render.fps_base - 1) > 1e-9:
        raise RuntimeError('Scene must run at exactly %d fps (fps=%s base=%s)' % (FPS, s.render.fps, s.render.fps_base))
    duration = cfg.get('duration', workout_durations()[args.id])
    n = samples_for(duration)
    start = cfg.get('frameStart', s.frame_start)
    rig = bpy.data.objects[cfg['rig']]

    def frame(spec):
        if spec == 'world':
            return Matrix.Identity(4)
        kind, _, name = spec.partition(':')
        if kind == 'bone':
            return rig.matrix_world @ rig.pose.bones[name].matrix
        if kind == 'object':
            return bpy.data.objects[name].matrix_world.copy()
        raise ValueError('bad frame spec %r' % spec)

    def value(spec):
        if 'material' in spec:
            node = bpy.data.materials[spec['material']].node_tree.nodes[spec['node']]
            return node.outputs[spec.get('output', 0)].default_value
        if 'key' in spec:
            return bpy.data.objects[spec['object']].data.shape_keys.key_blocks[spec['key']].value
        if 'property' in spec:
            return float(bpy.data.objects[spec['object']][spec['property']])
        if 'constant' in spec:
            return float(spec['constant'])
        raise ValueError('bad value spec %r' % spec)

    eq_names = list(cfg['equipment']['objects'].keys())
    for name, spec in cfg['equipment']['objects'].items():
        kind, _, target = spec.partition(':')
        if (kind == 'object' and target not in bpy.data.objects) or (kind == 'bone' and target not in rig.pose.bones):
            raise RuntimeError('%s: equipment object %s needs %s %r, which is not in this scene' % (args.id, name, kind, target))
    rows = {k: [] for k in TRACK_ORDER}
    for i in range(n):
        s.frame_set(start + i)
        bpy.context.view_layer.update()
        bones = round6(frame(cfg.get('root', 'world')))
        for b in VOCAB['bones'][1:]:
            bones += round6(frame(cfg['bones'][b]))
        rows['bones'].append(bones)
        rows['morph'].append([value(m) for m in cfg['morph']])
        rows['activation'].append([value(a) for a in cfg['activation']])
        g = []
        for side in GRIP_CHANNELS:
            spec = cfg['grips'][side]
            p = frame(spec['frame']) @ Vector(spec.get('offset', [0, 0, 0]))
            c = spec.get('contact', 1)
            c = value(c) if isinstance(c, dict) else float(c)
            g += [round(p[0], 6), round(p[1], 6), round(p[2], 6), c]
        rows['grips'].append(g)
        eq = []
        for name in eq_names:
            eq += round6(frame(cfg['equipment']['objects'][name]))
        rows['equipment'].append(eq)
    channels = {
        'bones': VOCAB['bones'], 'morph': [m['channel'] for m in cfg['morph']],
        'activation': [a['channel'] for a in cfg['activation']], 'grips': GRIP_CHANNELS, 'equipment': eq_names,
    }
    blend = Path(bpy.data.filepath).resolve()
    try:
        rel = str(blend.relative_to(PROJECT.resolve()))
    except ValueError:
        rel = blend.name + ' (outside project)'
    frag = {
        'schema': FRAGMENT_SCHEMA, 'id': args.id, 'duration': duration, 'samples': n, 'loop': cfg.get('loop', True),
        'source': {'kind': 'blender', 'file': rel, 'frameStart': start, 'blender': bpy.app.version_string,
                   'blendSha256': sha256_file(blend) if blend.exists() else None},
        'equipment': {'type': cfg['equipment']['type'], 'objects': eq_names},
        'grips': {side: {'type': cfg['grips'][side]['type'], 'object': cfg['grips'][side].get('object')} for side in GRIP_CHANNELS},
        'phases': cfg.get('phases', []),
        'tracks': {k: {'channels': channels[k], 'data': rows[k]} for k in TRACK_ORDER},
    }
    path = write_fragment(frag, args.out)
    print('CLIP', args.id, n, 'samples from frame', start, '->', show(path), flush=True)


# ---------------------------------------------------------------- Blender: mesh (legacy asset format)

def flat_bench_scene_errors():
    """Reasons the open scene is not the flat bench scene (empty list means it is).

    The shared mesh is baked from the open pose, so it may only come from that scene. Every other lift is built from
    the shared base rig, which stamps base_rig_version, and plays its own action on the rig.
    """
    import bpy
    rig = bpy.data.objects.get('Press controls')
    if rig is None:
        return ["no rig 'Press controls'"]
    err = []
    action = rig.animation_data.action if rig.animation_data else None
    if action is None or action.name not in FLAT_BENCH_ACTIONS:
        err.append('active rig action is %r, expected one of %s' % (action.name if action else None, list(FLAT_BENCH_ACTIONS)))
    stamp = rig.get('base_rig_version') or bpy.context.scene.get('base_rig_version')
    if stamp:
        err.append('scene is built from the shared base rig (base_rig_version %r)' % stamp)
    for part in ('Bench | Upholstery', 'Bench | Frame'):
        if part not in bpy.context.scene.objects:
            err.append('no mesh part %r' % part)
    material = bpy.data.materials.get('Fascicles  /  Pectoralis major')
    if material is None or 'Relative activation' not in material.node_tree.nodes:
        err.append("no 'Relative activation' node in material 'Fascicles  /  Pectoralis major'")
    return err


def blender_mesh(args):
    """Same encoding as export_mobile.py / export_full.py, written to a dedicated staging directory."""
    import bpy
    from mathutils import Matrix
    q = args.quality
    s = bpy.context.scene
    out = Path(args.out or (HERE / 'exports' / 'bundle' / 'staging' / ('mesh-' + q)))
    guard_write(out)
    errors = flat_bench_scene_errors()
    if errors:
        raise RuntimeError('The shared mesh must come from the flat bench scene; this is not it:\n  %s\n'
                           'Open a copy of scenes/DumbbellPress-Activation.blend.' % '\n  '.join(errors))
    rig = bpy.data.objects['Press controls']
    bones = [''] + [n + '.' + side for side in 'LR' for n in ['Upper arm', 'Forearm', 'Hand']]

    def tf(n):
        if not n:
            return Matrix.Identity(4)
        return rig.matrix_world @ rig.pose.bones[n].matrix

    # Legacy pose block (flat press, 91 x 76) so src/decode.js unpack() keeps working unchanged.
    poses = []
    for f in range(91):
        s.frame_set(f + 1)
        bpy.context.view_layer.update()
        row = [bpy.data.objects['Chest.L'].data.shape_keys.key_blocks[1].value]
        row.extend([bpy.data.materials['Fascicles  /  ' + n].node_tree.nodes['Relative activation'].outputs[0].default_value for n in ['Pectoralis major', 'Deltoid', 'Triceps brachii']])
        for name in bones[1:]:
            row.extend(round6(tf(name)))
        poses.extend(row)
    s.frame_set(49)
    mats = list(bpy.data.materials)

    def rgb(m):
        def srgb(x):
            return 1.055 * x ** (1 / 2.4) - .055 if x > .0031308 else 12.92 * x
        return [round(srgb(x) * 255) for x in m.diffuse_color[:3]]

    full_prefixes = ('Arm.', 'Biceps.', 'Brachialis.', 'Rib cage', 'Rectus abdominis', 'Forearm.', 'Shorts', 'Neck', 'Thigh.', 'Calf.', 'Palm.', 'Fingers ', 'Thumb.')
    for o in s.objects:
        if o.type != 'MESH':
            continue
        for mod in o.modifiers:
            if mod.type == 'SUBSURF':
                mod.levels = (1 if o.get('muscle_group') or o.name.startswith(full_prefixes) else 0) if q == 'full' else 0
        if o.name == 'Head' or o.name.startswith(('Helix.', 'Eye.', 'Gaze.')):
            d = o.modifiers.new('Simplify', 'DECIMATE')
            if q == 'full':
                d.ratio = .135 if o.name == 'Head' else .45
            else:
                d.ratio = .057 if o.name == 'Head' else .34
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    out_rows = []
    buf = bytearray()
    nV = nF = 0
    names = []

    def save(typ, x):
        buf.extend(array(typ, x).tobytes())

    for o in s.objects:
        if o.type != 'MESH':
            continue
        names.append(o.name)
        bone = o.parent_bone or (o.parent.parent_bone if o.parent else '')
        mid = {'chest': 1, 'shoulders': 2, 'triceps': 3}.get(o.get('muscle_group'), 0)
        weight = 1
        for prefix, factor in [('Posterior deltoid', .29), ('Middle deltoid', .61), ('Shoulders', .79)]:
            if o.name.startswith(prefix):
                weight = factor
        b = bones.index(bone)
        ev = o.evaluated_get(deps)
        m = ev.data
        M = tf(bone).inverted() @ ev.matrix_world
        N = M.to_3x3().inverted().transposed()
        count = len(m.vertices)
        points = [M @ v.co for v in m.vertices]
        for dim in range(3):
            x = [0] + [round(p[dim] * 14000) for p in points]
            save('h', (v - u for u, v in zip(x, x[1:])))
        if mid == 1:
            ds = o.data.shape_keys.key_blocks
            delta = [M.to_3x3() @ (v.co - u.co) for v, u in zip(ds[1].data, ds[0].data)]
            for dim in range(3):
                save('h', (round(p[dim] * 24000) for p in delta))
        normals = [(N @ v.normal).normalized() for v in m.vertices]
        for dim in range(3):
            save('b', (round(p[dim] * 127) for p in normals))
        palette = [mats.index(ma.original) for ma in m.materials]
        colors = [palette[0]] * count
        if len(palette) > 1:
            for f in m.polygons:
                for k in f.vertices:
                    colors[k] = palette[f.material_index]
        save('B', colors)
        vals = [0] * count
        if m.uv_layers.active:
            uv = m.uv_layers.active.data
            for li, l in enumerate(m.loops):
                vals[l.vertex_index] = round(uv[li].uv.y * 2048)
        save('h', vals)
        m.calc_loop_triangles()
        flat = [k for f in m.loop_triangles for k in f.vertices]
        save('h', (v - u for u, v in zip([0] + flat, flat)))
        out_rows.append([count, len(flat), b, mid, weight])
        nV += count
        nF += len(flat) // 3
    hdr = json.dumps([nV, nF, [rgb(m) for m in mats], out_rows], separators=(',', ':')).encode()
    binary = struct.pack('<I', len(hdr)) + hdr + array('f', poses).tobytes() + buf
    raw = gzip.compress(binary, compresslevel=8, mtime=0)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'asset.b64').write_bytes(base64.b64encode(raw))
    (out / 'names.json').write_text(json.dumps(names, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print('MESH', q, nV, nF, len(names), 'parts ->', show(out), flush=True)


# ---------------------------------------------------------------- Blender: one-keyframe trace edit

def blender_trace_edit(args):
    import bpy
    save = Path(args.save).resolve()
    current = Path(bpy.data.filepath).resolve() if bpy.data.filepath else None
    if is_protected(save) or save == current or save.exists():
        raise RuntimeError('trace-edit must save to a NEW disposable path outside blender/scenes and blender/clips')
    rig = bpy.data.objects[args.rig]
    path = 'pose.bones["%s"].%s' % (args.bone, args.prop)
    fc = rig.animation_data.action.fcurves.find(path, index=args.index)
    if fc is None:
        raise RuntimeError('No F-curve %s[%d]' % (path, args.index))
    keys = [k for k in fc.keyframe_points if abs(k.co[0] - args.frame) < 1e-6]
    if len(keys) != 1:
        raise RuntimeError('Expected exactly one keyframe at frame %s on %s[%d]' % (args.frame, path, args.index))
    k = keys[0]
    before = k.co[1]
    k.co[1] += args.delta
    k.handle_left[1] += args.delta
    k.handle_right[1] += args.delta
    fc.update()  # re-sorts keys and recalculates auto handles; `k` may be stale afterwards
    after = [p.co[1] for p in fc.keyframe_points if abs(p.co[0] - args.frame) < 1e-6][0]
    save.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(save), copy=True)
    print('TRACE-EDIT', path, args.index, 'frame', args.frame, before, '->', after, 'saved', show(save), flush=True)


# ---------------------------------------------------------------- CLI

def main(argv):
    ap = argparse.ArgumentParser(prog='export_bundle.py')
    sub = ap.add_subparsers(dest='mode', required=True)
    c = sub.add_parser('clip')
    c.add_argument('--id', required=True, choices=VOCAB['exerciseIds'])
    c.add_argument('--config')
    c.add_argument('--out', default=str(HERE / 'exports' / 'bundle' / 'staging'))
    m = sub.add_parser('mesh')
    m.add_argument('--quality', required=True, choices=['mobile', 'full'])
    m.add_argument('--out')
    t = sub.add_parser('trace-edit')
    t.add_argument('--rig', default='Press controls')
    t.add_argument('--bone', required=True)
    t.add_argument('--prop', default='rotation_quaternion')
    t.add_argument('--index', type=int, required=True)
    t.add_argument('--frame', type=float, required=True)
    t.add_argument('--delta', type=float, required=True)
    t.add_argument('--save', required=True)
    a = sub.add_parser('assemble')
    a.add_argument('--quality', required=True, choices=['mobile', 'full'])
    a.add_argument('--fragments', nargs='+', required=True)
    a.add_argument('--mesh-dir')
    a.add_argument('--mesh-mode', choices=['copy', 'ref'], default='copy')
    a.add_argument('--out', required=True)
    a.add_argument('--note')
    a.add_argument('--new', action='store_true', help='refuse if --out already exists')
    args = ap.parse_args(argv)
    if args.mode == 'assemble':
        assemble(args.fragments, args.out, args.quality, args.mesh_dir, args.mesh_mode,
                 {'tool': 'blender/export_bundle.py assemble'}, args.note, require_new=args.new)
        return
    try:
        import bpy  # noqa: F401
    except ImportError:
        raise SystemExit('Mode %s must run inside Blender: blender -b <file> --python export_bundle.py -- %s ...' % (args.mode, args.mode))
    {'clip': blender_clip, 'mesh': blender_mesh, 'trace-edit': blender_trace_edit}[args.mode](args)


if __name__ == '__main__':
    main(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:])
