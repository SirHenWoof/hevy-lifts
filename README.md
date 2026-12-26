# Hevy Lifts

Pick a muscle and see the lifts that train it, played on a 3D body you can turn around. Or open one of your [Hevy](https://www.hevyapp.com) workouts and go through its lifts in order.

This is an unofficial personal project. It is not made or endorsed by Hevy.

<!-- SCREENSHOTS: put the pictures in docs/screenshots/, then remove this comment's markers.
![Choosing the chest on the Muscles page](docs/screenshots/muscles.png)
![Going through the sample workout](docs/screenshots/workout.png)
![The same workout at phone width](docs/screenshots/phone.png)
-->

## What it does

- **Muscles page.** Tap a muscle on the front or back of the body. The page lists its lifts and plays the first one. You can turn the model, change the camera, slow it down, scrub through a rep, and tap a muscle to isolate it.
- **Hevy page.** Lists your routines and past workouts. Choose one to step through its lifts, see each set, and tick sets off. A made-up sample workout works without an account.

Seven lifts have animations: bench press, incline bench press, shoulder press, bicep curl, triceps rope pushdown, seated row, and a standing chest stretch.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer (tested with version 26). There is nothing else to install.

```sh
git clone https://github.com/SirHenWoof/hevy-lifts.git
cd hevy-lifts
npm start
```

Then open http://127.0.0.1:8787. On a Mac you can double-click **Start Site.command** instead.

### Connect your Hevy account

This is optional and needs Hevy Pro and an API key from [Hevy's developer site](https://developers.hevy.com).

- **On a Mac:** double-click **Connect Hevy.command** and paste the key. It is saved in the macOS Keychain. Then use **Start Site.command**.
- **Elsewhere:** set the `HEVY_API_KEY` environment variable before `npm start`.

Never put your key in a file in this folder.

## How it works

- `server/` is a small web server that listens only on your own computer. It keeps the key, makes read-only requests to Hevy, and never sends the key to the page.
- `src/` is the page: the 3D renderer (WebGL 2, with a software fallback), the body map and the player. It uses no libraries.
- `blender/` holds the editable scenes. The body was modeled by the scripts in `blender/legacy/`. The motion was animated in Blender and exported to `blender/exports/`.
- `tools/build.cjs` combines all of it into single pages. The server builds its pages the first time you open them.

`index.html` and `index-full.html` are an earlier version of the player with a sample workout. They open directly in a browser, with no server.

## Build and test

```sh
npm run build        # index.html
npm run build:full   # index-full.html, more detailed body
npm test
npm run test:site
npm run test:viewer-app
node tests/data.cjs
node tests/motion.cjs --no-log
```

The last command reports six known failures and exits with an error. They come from an early seated row recording kept as test data, whose loop does not quite close. The current clips pass.

To edit a lift, see [blender/README.md](blender/README.md).

## Limits

- **Muscle colors are illustrative.** They are simulated, not measured. This is not medical or training advice.
- Only the seven lifts above are animated. Any other lift shows "Animation unavailable" with its sets.
- The body map covers the upper body and core. It has no leg or glute muscles.
- The site runs on your own computer only. While it runs, other programs and accounts on that computer can read the workouts it shows.
- The Hevy page has been tested with a made-up account, not yet with a real one.
- It has been tested in Chrome on a Mac, including at phone width. It has not been tested on a real phone, in Safari or Firefox, or with a screen reader.
- In the animations, the arm overlaps the torso slightly on the curl, and the cable does not travel exactly as far as the weight stack.

## License

[MIT](LICENSE). Hevy is a trademark of its owner. The license does not cover that name.
