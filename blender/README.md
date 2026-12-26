# Blender source

Each lift has its own editable scene in `clips/`. The website plays motion exported from these scenes. Open a copy in Blender 4.3.2 and press Space.

| Lift | Scene | Length |
| --- | --- | ---: |
| Bench press | `clips/dumbbell-bench-press/` | 3 s |
| Incline bench press | `clips/dumbbell-incline-bench-press/` | 3 s |
| Shoulder press | `clips/dumbbell-shoulder-press/` | 3 s |
| Bicep curl | `clips/dumbbell-bicep-curl/` | 3 s |
| Triceps rope pushdown | `clips/triceps-rope-pushdown/` | 3 s |
| Seated row | `clips/machine-seated-row/` | 3.4 s |
| Chest stretch | `clips/stretching/` | 5 s |

- `scenes/` holds the three original bench press scenes, and `legacy/` the scripts that modeled the body and rendered the early GIFs.
- `exports/` holds what the website uses: the body mesh in `mobile/` and `full/`, and the motion in `bundle/rev3/`.
- `export_bundle.py` exports motion. Each `export.json` tells it which bones, muscles and equipment to read. The commands and the file format are in [contract/bundle-v1.md](contract/bundle-v1.md).
- `export_mobile.py` and `export_full.py` export the body mesh. They replace the files the website uses, so save a copy first.

When editing, keep object, bone and material names, 30 frames per second and the clip length. The first and last frames must match so the loop has no jump. After exporting, run `npm run build`, `npm run build:full` and the tests.

The bench press scene has no `export.json`, and the wrapper script that exported all seven lifts together is not included.
