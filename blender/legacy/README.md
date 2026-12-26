# Original scene and rendering scripts

These are optional source scripts for rebuilding the bench press and rendering the early animation studies. The web viewer only needs the paired mesh and name files. Start in this `legacy/` folder and run each Blender command in a fresh background process. The builders reset the active scene.

## Rebuild the scene

The five baked muscle texture maps are included in `atlas/`. If you change the textures, run `blender -b --python-exit-code 1 --python bake.py` first. This replaces those maps.

```bash
blender -b --factory-startup --python-exit-code 1 --python assembly.py -- complete
blender -b build/DumbbellPress-Anatomy.blend --python-exit-code 1 --python profile/save.py
blender -b build/DumbbellPress-Activation.blend --python-exit-code 1 --python profile/verify.py
```

The first command assembles the anatomical model, camera and lighting. The second adds the side camera and simulated muscle brightness curves, then writes the activation scene. The third checks animation and packed textures. Generated scene files go under `build/`, separate from the three supplied originals.

Optional commands to rebuild the first prototype, export both GLBs, and render the anatomy stills follow.

```bash
blender -b --factory-startup --python-exit-code 1 --python scene.py -- final
blender -b build/DumbbellPress-Anatomy.blend --python-exit-code 1 --python export_anatomy.py
blender -b build/DumbbellPress-Anatomy.blend --python-exit-code 1 --python stills.py
```

## Render the GIFs

Use Bash, FFmpeg with ffprobe, and Node.js with `sharp` installed for offline postproduction. The Blender render jobs may take a while. Run them in a fresh working copy when changing the animation, as they reuse any existing numbered frames. The following examples use the supplied scene files.

```bash
# Side view
blender -b ../scenes/DumbbellPress-Anatomy.blend --python-exit-code 1 --python profile/render.py -- render
bash profile/final.sh

# Overhead view
blender -b ../scenes/DumbbellPress-Activation.blend --python-exit-code 1 --python above/movie.py -- final
(
  cd above
  set -eo pipefail
  node stream.cjs | bash denoise.sh
  node layer.cjs
  bash encode.sh
  bash verify.sh
)

# Earlier oblique and centered studies
blender -b ../scenes/DumbbellPress-Anatomy.blend --python-exit-code 1 --python pressgif/render.py
bash pressgif/encode.sh final
blender -b ../scenes/DumbbellPress-Anatomy.blend --python-exit-code 1 --python level/study.py -- final
bash level/encode.sh final
```

To rebuild the original prototype MP4, run `shoot.py` and `shootrest.py` in separate background sessions against `../scenes/DumbbellPress.blend`, then run `bash video.sh`. That encoder uses fontconfig or the environment variables `PRESS_BOLD_FONT` and `PRESS_TEXT_FONT` for font paths. It requires an FFmpeg build with drawtext enabled.
