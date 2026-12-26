# hevy-clips/1: multi-clip motion bundle

Version 1.2. This document is the single source of truth for the contract. `blender/contract/vocab-v1.json` is its machine-readable vocabulary appendix (IDs, bones, channels, equipment names and grip types), loaded by the Python writer and the Node validator. If the two ever disagree, this document wins and the vocabulary must be fixed.

## 0. Current outputs (read these, in this order)

| Path | What | Source |
| --- | --- | --- |
| `blender/exports/bundle/rev3/{mobile,full}/` | **current published bundles**: all seven Blender clips (contract v1.2) | Blender 4.3.2, from copies of the seven scenes in `blender/clips/` |
| `tests/fixtures/bundle-v1/rev3/{mobile,full,fragments}/` | **current fixture**: bench (`legacy-asset`) + machine-seated-row (`procedural-js`) | older pose data + JS sampler, **not Blender** |
| `tests/fixtures/bundle-v1/rev2/` | previous fixture (v1.0 manifest) | same |
| `tests/fixtures/bundle-v1/{mobile,full,fragments}` (rev1) | first fixture; **fails** the row loop check (0.01 activation seam), kept as a negative test | same |

Revisions are written into new directories. Writers never overwrite an existing fixture or bundle revision (`--new`, `fixture --out NEW_DIR`).

## 1. Files

A bundle is one directory per mesh quality:

```
blender/exports/bundle/<quality>/     quality = mobile | full
  bundle.json   manifest + track layout (this spec)
  clips.bin     float32 little-endian samples for every clip
  asset.b64     shared mesh, legacy format (unchanged from blender/exports/<quality>/)
  names.json    mesh part names, paired with asset.b64
```

* `clips.bin` and `bundle.json.clips` are **byte-identical across qualities**. Only `quality` and `mesh` differ. Motion never depends on mesh simplification.
* `bundle.json.clipsData.sha256` / `mesh.assetSha256` / `mesh.namesSha256` pair the files. A reader must reject a mismatch.
* `mesh.asset` / `mesh.names` are paths relative to `bundle.json`. Published bundles co-locate them. Fixtures reference the legacy files instead. `mesh` may be `null` for clip-only bundles.
* The legacy files `blender/exports/{mobile,full}/{asset.b64,names.json}` are not modified by this pipeline.

## 2. Conventions

| Item | Rule |
| --- | --- |
| Time | seconds; `fps` = 30 exactly |
| Samples | `samples = round(duration*30) + 1`, which includes the loop endpoint. `duration*30` must be an integer (within 1e-6). Sample `i` is at `t = i/30` and comes from Blender frame `frameStart + i` (bench: frame 1 + i) |
| Length | meters |
| Space | Blender world space: Z up, right-handed. This is the same space that src/geom.js, src/kinematics.js and `viewMatrix` in src/decode.js use. Character's left (`.L`) is +X, and the body faces -Y in the bench scene |
| Matrix | affine 3x4, 12 floats, column-major: `[Xx,Xy,Xz, Yx,Yy,Yz, Zx,Zy,Zz, Tx,Ty,Tz]` (identical to the legacy `feedmat`). Expand to 4x4 with row 4 = `0,0,0,1` |
| Interpolation | linear per float between neighbouring samples: `f=t*30, i=min(floor(f), samples-2), w=f-i`. This matches `useRig` in src/decode.js |
| Looping | `loop: true` means sample `samples-1` equals sample 0 on **every** track (validator tolerance 1e-3). The player wraps `t mod duration` |
| IDs | exactly the seven `src/workout.json` ids. Clips are listed in the fixed motion order (`vocab-v1.json` `exerciseIds`), which is an internal numbering and not a workout. A bundle may hold a subset; missing clips fall back to the procedural motion |
| Duration | must equal `src/workout.json` duration for that id (validator enforces) |

## 3. bundle.json

```jsonc
{
 "schema": "hevy-clips/1",
 "quality": "mobile",
 "fps": 30,
 "units": {"time": "s", "length": "m"},
 "axes": "blender-world: Z up, right-handed, meters (...)",
 "interpolation": "linear",
 "matrix": "affine 3x4, column-major: ...",
 "generator": {"tool": "blender/export_bundle.py assemble"},
 "clipsData": {"file": "clips.bin", "encoding": "float32le", "bytes": 48048, "sha256": "..."},
 "mesh": {
  "format": "hevy-asset/legacy",           // src/decode.js unpack() format, unchanged
  "asset": "asset.b64", "names": "names.json",
  "assetSha256": "...", "namesSha256": "...", "parts": 259,
  "legacyPoses": {"samples": 91, "width": 76, "clip": "dumbbell-bench-press"},  // ignore when clips exist
  "bindings": {                              // equipment object -> mesh parts drawn in that object's frame
   "bench": ["Bench | Upholstery", "Bench | Frame"],
   "dumbbell.L": ["Dumbbell | L • plates & handle"],
   "dumbbell.R": ["Dumbbell | R • plates & handle"]
  }
 },
 "clips": [                                  // == the manifest
  {
   "id": "dumbbell-bench-press",
   "duration": 3, "samples": 91, "loop": true,
   "source": {"kind": "blender", "file": "...", "frameStart": 1, "blender": "4.3.2", "blendSha256": "..."},
   "equipment": {"type": "dumbbell", "objects": ["dumbbell.L", "dumbbell.R", "bench"]},
   "grips": {"L": {"type": "pronated", "object": "dumbbell.L"}, "R": {"type": "pronated", "object": "dumbbell.R"}},
   "groupChannels": ["pectoralis-major", "deltoid", "triceps-brachii"],
   "phases": [[0, "Lockout"], [0.045, "Lowering"], [1.56, "Bottom"], [1.77, "Pressing"], [2.874, "Lockout"]],
   "tracks": {
    "bones":      {"offset": 0,     "width": 84, "stride": 12, "channels": ["root","Upper arm.L","Forearm.L","Hand.L","Upper arm.R","Forearm.R","Hand.R"]},
    "morph":      {"offset": 30576, "width": 1,  "stride": 1,  "channels": ["chest"]},
    "activation": {"offset": 30940, "width": 3,  "stride": 1,  "channels": ["pectoralis-major","deltoid","triceps-brachii"]},
    "grips":      {"offset": 32032, "width": 8,  "stride": 4,  "channels": ["L","R"]},
    "equipment":  {"offset": 34944, "width": 36, "stride": 12, "channels": ["dumbbell.L","dumbbell.R","bench"]}
   }
  }
 ]
}
```

### Clip fields

* `source.kind`: `blender` (exported by `export_bundle.py clip`), `legacy-asset` (converted from the checked-in 91x76 block), `procedural-js` (sampled from src/kinematics.js) or `synthetic`. **Only `blender` counts as a Blender export.** Published bundles are validated with `--expect-source blender`.
* `equipment.type`: `dumbbell | cable | machine | none`. Required objects per type are listed in the vocabulary (`dumbbell` needs `dumbbell.L` and `dumbbell.R`, `cable` needs `cable` and `cable-junction`, `machine` needs `machine`). In addition, `triceps-rope-pushdown` and `machine-seated-row` each need `weight-stack`, `cable`, `cable.L`, `cable.R` and `cable-junction` (vocabulary `requiredEquipmentByClip`). The viewer draws moving parts in all five frames; its decoder drops a clip that misses any of them and plays the procedural motion instead.
* `grips.L|R`: `type` is one of `pronated | neutral | supinated | rope | open`. `object` is an equipment object listed by this clip, or `null` (stretch).
* `groupChannels` (v1.1, always written by the assembler): the activation channel id for each shader activation slot. Slot `k` (`act[k]`, vertex group id `k+1` in `V[13]`, src/geom.js `assemble()`) shows channel `groupChannels[k]`. Exception: in a split-chest clip slot 3 has no mesh group; it is the lower chest value of group 1 (see "Split chest"). `groupChannels` equals `tracks.activation.channels` (validator `--require-group-channels`). Readers given a v1.0 manifest without it use `tracks.activation.channels`.
* `phases` (optional): `[startSeconds, label]`, sorted. The labels replace the hardcoded phase thresholds in src/kinematics.js.

### Resolved design questions (v1.1)

1. **Grips are 4 values (`x,y,z,contact`), not 12-value transforms.** The grip orientation is already fully determined by the `Hand.L/R` bone matrix and by the held object's matrix in `equipment`. A third copy could only drift from them. What the viewer and the motion tests need is the contact point (to check that hands stay on the handle) and whether the hand is gripping. If an orientation is ever needed beyond the hand frame, add an optional `gripFrames` track (additive, stays v1).
2. **Root and static equipment are explicit tracks, so non-bench lifts keep their torso pose.** `bones[0] = root` is the body transform: legacy kinematics slot 0, i.e. lying, seated, standing or inclined. The six arm bones are expressed in world space, already including the root. Slot 7 (static kit) is carried as a named equipment object (`bench`, `bench-incline` or `machine`) with its own matrix on every sample, so a moving or re-placed bench needs no format change. For the bench both are identity, which is how the bit-identical legacy round-trip holds.
3. **`groupChannels` is published in the manifest** (above). Decoders no longer need the per-exercise `if(e===…)id=…` table in src/geom.js to know which muscle each activation slot drives. The mesh-part to channel mapping is still the viewer's job (hints in the vocabulary).

### Tracks (all required, all `samples` rows, sample-major float32 at `offset` bytes)

| Track | Channels | Stride | Meaning |
| --- | --- | --- | --- |
| `bones` | exactly `root, Upper arm.L, Forearm.L, Hand.L, Upper arm.R, Forearm.R, Hand.R` | 12 | World matrix of each bone. `root` is the body transform (kinematics slot 0) and is identity for the bench. The six arm bones are legacy slots 1..6. Rotations are orthonormal (1e-3). Segment lengths are frozen at Upper arm 0.322 m and Forearm 0.352 m (origin to origin, 1 mm) because the mesh is rigid per bone |
| `morph` | subset of `["chest"]` | 1 | Shape-key value 0..1 (`Chest.L` key 1 "Contract" in the bench scene) |
| `activation` | non-empty subset of the vocabulary, in a clip-specific order | 1 | Relative muscle brightness 0..1 on the movement timeline |
| `grips` | `L, R` | 4 | `x, y, z, contact`: world grip point, and contact 0..1 (0 = hand free). When `contact>0` the point must lie within 0.15 m of the hand-bone origin |
| `equipment` | `equipment.objects`, same order | 12 | World matrix of each object's geometry frame. Mesh parts bound in `mesh.bindings` use that frame. Unbound objects are drawn procedurally (src/equipment.js and the rope/handle code in src/geom.js). Wire objects (`cable`, `cable.L`, `cable.R`) use a non-unit z axis that spans the wire, as legacy slots 9..11 do |

Tracks tile `clips.bin` exactly: clip order, then track order `bones, morph, activation, grips, equipment`, with no gaps.

### Activation channel vocabulary (v1)

`pectoralis-major, pectoralis-major-clavicular, pectoralis-major-sternal, deltoid, triceps-brachii, biceps-brachii, brachialis, forearm, latissimus-dorsi, trapezius, core`. Mesh hints for each are in `vocab-v1.json`. Mapping from current `assemble()` ids:

| Clip | activation channels (order = legacy act[0..2]) |
| --- | --- |
| stretching | pectoralis-major, deltoid, biceps-brachii |
| dumbbell-shoulder-press | deltoid, triceps-brachii, pectoralis-major |
| dumbbell-incline-bench-press | pectoralis-major-clavicular, deltoid, triceps-brachii, pectoralis-major-sternal (before v1.2: pectoralis-major, deltoid, triceps-brachii; still readable) |
| dumbbell-bicep-curl | biceps-brachii, brachialis, forearm |
| dumbbell-bench-press | pectoralis-major, deltoid, triceps-brachii |
| triceps-rope-pushdown | triceps-brachii, forearm, core |
| machine-seated-row | latissimus-dorsi, trapezius, biceps-brachii |

### Split chest: separate upper and lower channels (v1.2, incline press only)

`pectoralis-major-clavicular` ("Upper chest") and `pectoralis-major-sternal` ("Lower chest") replace `pectoralis-major` in `dumbbell-incline-bench-press`. Both are ordinary keyed activation channels, 0..1.

* **Order is fixed:** `pectoralis-major-clavicular, deltoid, triceps-brachii, pectoralis-major-sternal`. The upper chest keeps slot 0, so a reader that knows only three slots still works: it draws the lower chest at 0.52 of the upper.
* Both channels or neither, and never together with `pectoralis-major`. No other clip may use them; the other lifts have no upper/lower field on the mesh.
* **Field:** with `y` the rest-pose mesh coordinate `V[1]` (not world space), `w = max(.52, min(1, 1-5*(y+.25)))` and `s = (w-.52)/.48`. `s` is 1 on the upper chest and 0 on the lower chest. The viewer computes it from the mesh; it is not exported.
* **Brightness** at a chest vertex is `lower + (upper-lower)*s`.
* **One muscle in the viewer:** both channels drive mesh group 1. Tapping or isolating the chest selects all of it, and the renderers report the picked channel as `pectoralis-major`.
* **Without the lower channel** (procedural motion, clips made before v1.2) the lower value is `.52*upper`, which is the earlier single-channel image.

### Equipment object vocabulary (v1) and legacy slots

| Name | Legacy bone slot | Notes |
| --- | --- | --- |
| `dumbbell.L` / `dumbbell.R` | 3 / 6 | the legacy mesh encodes the dumbbells in Hand.L/R space, centred on the origin, so the transform equals the hand matrix for the bench |
| `bench`, `bench-incline`, `machine` | 7 | static frames (identity today) |
| `weight-stack` | 8 | selector plates |
| `cable` | 9 | pulley to junction wire |
| `cable.L` / `cable.R` | 10 / 11 | rope strands or row-handle straps |
| `cable-junction` | 12 | rope/handle junction |
| `rope.L/R`, `machine-handle.L/R` | 3 / 6 | handle halves held by each hand |

## 4. Flat bench parity (approved clip)

The legacy row layout `[morph, act0, act1, act2, 6 bones x 12]` maps to `morph[0], activation[0..2], bones[12..84]`. `root` and `bench` are identity. `dumbbell.L/R` are the Hand.L/R matrices. The grip points are the hand origins with contact 1. The validator `--legacy` check rebuilds the 91x76 block and requires a max abs diff <= 1.2e-7. Measured: **0, 6916/6916 floats bit-identical**, both for the converter and for the fresh Blender 4.3.2 export, at both qualities , .

Mesh note: the Blender 4.3.2 mesh export (`export_bundle.py mesh`, same code as `export_mobile.py`/`export_full.py`) behaves as follows:
* mobile: decompressed payload byte-identical to the checked-in `blender/exports/mobile/asset.b64`; only the gzip/base64 wrapper differs.
* full: the bench poses and header are identical; 33 geometry bytes differ by 1 quantisation step (1/14000 m position or 1/127 normal) in 7 subdivided parts (Neck midline, Rectus abdominis 1/3 L/R, Forearm.L/R).
* The unmodified legacy scripts produce the same bytes as this exporter. So the difference comes from the build or platform that produced the checked-in files, not from this pipeline.

## 5. Producing a bundle

```bash
cd blender
B=../tools/local/Blender.app/Contents/MacOS/Blender      # or blender on PATH
# one fresh process per clip (scene copy or blender/clips/<id>/<id>.blend with export.json beside it)
$B -b <scene>.blend --factory-startup --python-exit-code 1 --python export_bundle.py -- clip --id <id> --out exports/bundle/staging
# one fresh process per mesh quality (bench scene or a copy)
$B -b <copy of scenes/DumbbellPress-Activation.blend> --factory-startup --python-exit-code 1 --python export_bundle.py -- mesh --quality mobile
$B -b <copy of scenes/DumbbellPress-Activation.blend> --factory-startup --python-exit-code 1 --python export_bundle.py -- mesh --quality full
# assemble (plain python, no Blender) into a NEW revision directory
python3 export_bundle.py assemble --new --quality mobile --fragments exports/bundle/staging/*.clip.json --mesh-dir exports/bundle/staging/mesh-mobile --mesh-mode copy --out exports/bundle/<rev>/mobile
python3 export_bundle.py assemble --new --quality full   --fragments exports/bundle/staging/*.clip.json --mesh-dir exports/bundle/staging/mesh-full   --mesh-mode copy --out exports/bundle/<rev>/full
node contract/validate.cjs exports/bundle/<rev>/mobile exports/bundle/<rev>/full --pair --expect-source blender --require-group-channels --legacy exports/mobile/asset.b64
# sample the built-in JavaScript row motion (no Blender), into a NEW directory
node contract/sample-procedural.cjs machine-seated-row <new-scratch-dir>
```

Guards:
* All writers refuse `blender/scenes`, `blender/clips`, `blender/exports/mobile` and `blender/exports/full`.
* `assemble --new`, `trace-edit` and `sample-procedural.cjs` refuse existing destinations.
* Without `--new`, assembling into a non-empty directory first copies it to a new timestamped `exports/bundle/.prev/<name>-<UTC>/`. Earlier backups are never removed.
* Log lines print project-relative paths, or `<outside-project>/<name>`.

### Per-clip `export.json` (next to each scene)

The `clip` mode reads `--config`, else `export.json` beside the .blend. With neither, it uses the built-in bench defaults (`LEGACY_BENCH_CONFIG` in export_bundle.py). Shape:

```jsonc
{
 "id": "machine-seated-row", "loop": true, "frameStart": 1,        // duration defaults to src/workout.json
 "rig": "<armature object>", "root": "bone:Root",                   // frame specs: "world" | "bone:<name>" | "object:<name>"
 "bones": {"Upper arm.L": "bone:Upper arm.L", "...": "..."},        // all six arm bones
 "morph": [{"channel": "chest", "object": "Chest.L", "key": 1}],
 "activation": [{"channel": "latissimus-dorsi", "material": "<material>", "node": "Relative activation"},
                {"channel": "trapezius", "object": "<obj>", "property": "<custom prop>"}],
 "equipment": {"type": "machine", "objects": {"machine": "world", "weight-stack": "object:Stack", "machine-handle.L": "bone:Hand.L", "...": "cable, cable.L, cable.R, cable-junction, machine-handle.R"}},
 "grips": {"L": {"type": "neutral", "object": "machine-handle.L", "frame": "bone:Hand.L", "offset": [0,0,0], "contact": 1},
           "R": {"type": "neutral", "object": "machine-handle.R", "frame": "bone:Hand.R", "offset": [0,0,0], "contact": {"object": "<obj>", "property": "grip_r"}}},
 "phases": [[0, "Pulling"], [1.3396, "Squeeze"], [1.632, "Returning"]]
}
```

The scene must run at exactly 30 fps, `fps_base` 1. Bones, equipment and grip points are rounded to 6 decimals, as in the legacy exporter. Morph and activation are not rounded.

## 6. Reading

`blender/contract/read-bundle.cjs` is the reference reader. `parseBundle(json, arrayBuffer)` has no Node dependencies. `clip.sample(t)` returns `bones` (7x16, slot order as channels, same layout as `useRig` plus root at slot 0), `morph`, `act`, `grips` (8) and `equipment` (n x 16). Unknown extra top-level fields, clip fields and tracks must be ignored by readers.

## 7. Versioning and change log

* Additive changes (new optional fields, new vocabulary entries, new tracks) keep `hevy-clips/1`. Readers ignore what they do not know.
* Renaming or removing fields, changing units, matrix layout, sample rule or bone list requires `hevy-clips/2`.

| Date | Version | Change |
| --- | --- | --- |
| 2026-12-21 | 1.0 | First published contract. Added the `root` bone (the draft's 6-bone layout cannot express the standing, seated and incline body poses that kinematics slot 0 provides); grips are `x,y,z,contact` per hand plus a per-clip `type`/`object`; equipment objects are named matrices bound to mesh parts via `mesh.bindings`; added the optional `phases` field; loop closure applies to every track; `source.kind` is required |
| 2026-12-21 | 1.1 | Additive. Added the `groupChannels` manifest field and recorded the resolved questions (4-value grips; root and static-equipment tracks). Bundles and fixtures are published as new revisions (`exports/bundle/rev2`, `fixtures/bundle-v1/rev3`) with no overwrites. Added the `assemble --new` flag; `.prev` backups are timestamped and never removed. Writer logs no longer print absolute paths. The fixture row closes the 0.01 activation seam from src/kinematics.js and records this in `source.note` |
| 2026-12-21 | 1.2 | Additive. Added `pectoralis-major-clavicular` and `pectoralis-major-sternal` for the incline press ("Split chest"), the `splitChest` vocabulary block and the validator option `--require-split-chest`. `sample-procedural.cjs` writes the incline with the four channels. Clips with a single `pectoralis-major` stay valid. No track, matrix or mesh change. Also wrote down the per-exercise equipment the decoder already required for the pushdown and the row (`requiredEquipmentByClip`), and the validator now checks it |
