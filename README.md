# sandwichestime

A modern take on Mary Hayhoe's sandwich study (Hayhoe, Shrivastava, Mruczek & Pelz, 2003): make a peanut butter and jelly sandwich in a richly rendered virtual kitchen, with your hands tracked, while every reach, grasp, twist, dip, spread and fixation is logged. Each session is then scored against an optimal plan for that exact layout, and used to compare formal models of attention.

**Run it:** https://linglab.org/sandwichestime/ or serve the repo locally (`python3 -m http.server`) and open `index.html`.

## What's here

| | |
|---|---|
| **Kitchen** | Modelled in Blender down to the bevels, the tile glaze and the grain of the stone (`tools/blender/`), with scanned materials. How the light falls (sun and sky through two windows, an LED strip under the shelf, a pendant) and how it bounces round the room was worked out once with a path tracer and is stored with the shapes, so the page can show it on any computer. What moves (food, jars, your hands) gets its light from the same calculation and casts soft shadows live. About 40 CC0 scans from Poly Haven serve as distractors (fruit, buns, croissant, cake, kettle, jug, tea set, tins, plants), including sandwich-adjacent lures such as a second, wooden plate. The cabinets have a working drawer and cupboard door, and the fridge has a working door. |
| **Room** | The kitchen is a whole room, finished in every direction you can turn your head: a second window with a breakfast table under it, a pendant lamp, a painted dresser with crockery and books, a panelled door standing open on a lit hall, a radiator, a peg rail with an apron and tea towel, pictures, cornice, skirting, blinds, switches and sockets, and a garden outside. Everything in it is a gaze AOI and is written to the log. `room=plain` keeps the walls, windows, door and lights and leaves out the furniture. |
| **Task objects** | Made to look right at arm's length and to be measurable. A loaf of 12 slices with heels in a printed film bag that crumples (cloth simulation), closed with a bread clip. Peanut butter and jelly jars with labels and screw lids (about 1.25 turns to open). A butter knife that carries a measurable load of each substance, plus residue. Slices with paintable faces, so spread coverage is a number; what you spread has thickness and shine. A glazed plate, a gingham towel for wiping, and a service bell to finish. |
| **Hands** | Two sculpted arms in rolled-up chambray sleeves (five skin tones, or thin gloves), moved by the same 25 joints in every mode; with a mouse or on a touch screen, too, they take a slice by its edge, a lid from above, a knife by the handle. **WebXR** hand tracking (Quest, Vision Pro) with a controller fallback. **Webcam** tracking of both hands, which is what a computer starts with: palm-down as if over the counter (forward is farther, up is up), pinch or grab (close the hand) to grasp, lower to put down or press, turn to unscrew, turn the hand over to flip. Two networks look at the picture (MediaPipe finds the hands, RTMPose places the finger joints through WebGPU), and one jointed hand per side is fitted to what they say over time, then carried forward to the moment you see it. The camera can sit on the screen or hang overhead. A guided calibration (hover, wipe the counter, pinch, grab: about 20 s, saved per participant, K to redo) measures which way is up and forward for that camera, how far the person reaches and what their closed hand looks like. An older upright mapping (palms to the screen) is an option. Turning your head looks around the kitchen (the view turns further than your head; leaning gives parallax; R recentres). A live camera preview shows the fitted hands, their grasp and height. **Touch screen**, which phones and tablets start with (tap to grab or put down, drag to move, circle to unscrew, on-screen Press / Flip / Let go). **Mouse and keyboard** for piloting, or where there is no camera. Optional grasp aids (a ring under each hand that wraps the object you are about to take). |
| **Gaze** | Headset head ray; webcam iris tracking (MediaPipe face mesh, 9-point calibration, 5-point validation); any lab tracker over WebSocket (`tools/gaze_bridge_example.py`); mouse (debug only). AOIs are hit-tested per frame with an angular tolerance, and I-VT fixations are detected online. |
| **Saliency** | On desktop, a 160×90 AOI ID buffer plus an Itti–Koch-style saliency map of the *rendered* frame at 5 Hz. This gives each visible object's projected area, centroid and bottom-up salience. |
| **Logging** | One JSON per session (about 2 MB for a 30 s trial). Contains the layout (seeded), every event, 90 Hz head, gaze and hand streams, 30 Hz 21-joint hand skeletons (webcam and XR), object poses on change, AOI and saliency frames, calibration and a task summary. It is backed up to IndexedDB during the trial and can be downloaded or POSTed to an endpoint. |
| **Conditions** | Instructions: standard, *tidy* (close everything) or *cut* (cut in half). Layout: *counter* (everything out, as in the 2003 study) or *stored* (plate in the cupboard, knife in the drawer, jelly in the fridge). Distractors: full, sparse or none. The seed controls every placement. |
| **Autopilot** | A scripted participant (`?input=autopilot&gaze=autopilot`). It makes the sandwich through the same hand and manipulation code, with minimum-jerk reaches and task-driven gaze, which gives reference logs and end-to-end tests. |

## Starting a session

Press *Enter the kitchen*. On a computer the browser asks for the camera right away, the kitchen loads, and a short calibration comes first. If there is no camera, or it is refused, the page says why and offers the mouse. The camera goes off when the sandwich is done.

Participant ID, session, conditions and everything else are folded away under *Participant and settings*. The line beside it shows the ID and session the data will be saved under, and whatever differs from the usual settings, so an experimenter can see at a glance that a link or a change was right. The settings start afresh each time the page is opened; use a link (below) for a session you will run often.

## Analysis (`analysis/`, Python package `sandwich`)

```bash
cd analysis && pip install -e .
python -m sandwich.report ../examples/*.json --out ../reports
python -m pytest -q
```

* **Segmentation.** Events become grasp-level actions (`open_jar:pb`, `dip:jelly`, `spread:pb:A`, `close`, `extraneous:<obj>` …), with reach onsets taken from hand kinematics.
* **Optimal planning.** A shortest-path search over abstract task states (what's open, where the knife is, what each hand holds, where each hand is). Costs are Fitts-like reaches over the session's real object positions, plus manipulation times from `task/sandwich_task.json`, plus walking in the stored layout. It reports **efficiency** (optimal ÷ observed effort), **step-wise regret** (`c(s,a) + V*(s') − V*(s)`), order discordance, edit distance, extraneous actions and bimanual parallelism.
* **Gaze.** Offline fixations; Land & Hayhoe fixation roles (directing, guiding, look-ahead, checking, irrelevant); eye–hand lead times.
* **Attention models.** Nested conditional-logit choice models over visible AOIs: geometry → saliency → static relevance → just-in-time → plan / look-ahead → uncertainty-driven. Compared by leave-one-session-out cross-validated likelihood, BIC and top-1 accuracy.
* **Simulation.** `sandwich.simulate` generates participants with known attention weights and perturbed plans. The tests check parameter recovery, model recovery, zero regret for the optimal plan, and lower efficiency for perturbed plans.

On the four autopilot reference logs in `examples/`:

* Efficiency is 0.89–0.93 against the minimum-effort plan.
* 68–90% of fixations land on task objects.
* The plan-based attention models beat saliency and geometry by about 1.2 nats per fixation, as they should for the autopilot's gaze policy.

See `docs/DESIGN.md` for the task model, the feature definitions and the known limitations.

## Layout

```
index.html              landing page / setup
src/                    browser app (ES modules, no build step)
  core/world.js         entities, supports, settling
  scene/                the house (house.js), its materials (surfaces.js) and light (light.js), the sandwich things (things.js, props.js), seeded layouts, and how it is all drawn (view.js)
  interact/             drawn arms (hand.js, rig.js, grasps.js), manipulation, mouse / webcam / WebXR / autopilot inputs
  gaze/                 gaze sources, AOI hit-testing, fixation detection, ID buffer + saliency
  task/, log/, ui/      task monitor, session logger, end-of-trial report
task/sandwich_task.json shared task definition (sub-goals, thresholds, action costs)
analysis/sandwich/      Python analysis package
tools/                  asset fetcher, headless autopilot runner, control tests, eye-tracker bridge template
tools/blender/          Blender (bpy) scripts that build the house, the sandwich things and the arms, and work out the light: see its README
tools/hands/, labels/   the skin of the arms; the printed labels
tools/grasp/            generated hands and the training script for the pinch / grab reader
tools/virtual/          renders virtual participants in front of a virtual webcam, to test the hand tracking on pixels with known truth
assets/                 house/ (shapes, materials, stored light), hands/, models/ (scanned distractors), lite/ (the same with smaller pictures)
vendor/                 three.js r187, MediaPipe tasks-vision, RTMPose-m (hand), LiteRT.js (vendored, works offline)
examples/               autopilot reference sessions
```

## URL parameters

Any setup field can be prefilled in the URL, for example `?participant=p07&condition=tidy&layout=stored&seed=12&input=webcam&gaze=webcam`. Add `&auto=1` to skip the start screen. Without `input=`, a computer uses the webcam and a phone or tablet touch; `&input=mouse` gives the mouse. With webcam hands, `&calib=full` forces the full calibration, `&calib=quick` only the hover check, and `&calib=off` skips it (the counter is then put under your hands where they first hover). `&camera=` picks a camera by part of its name, `&webcammap=upright` the older mapping, and `&points=off` leaves out the finger network. `&room=plain` leaves the furniture out of the room (the default on phones), `&pr=` fixes the number of screen pixels per CSS pixel, and `&view=0` draws the plain three.js way (for comparison). `&fast=N` runs N fixed 1/60 s simulation steps per frame, for headless autopilot runs.

## Loading and texture detail

A photograph-like kitchen has a price: the first visit downloads about 55 MB on a computer (336 files; the browser keeps them). That is mostly pictures of surfaces, the stored light and the shapes, compressed. "Light" texture detail in the settings has the same shapes with pictures of half the size (24 MB), and is what phones and tablets get (20 MB, with the plain room). A loading screen shows progress, and start-up or graphics failures are reported on screen rather than as a blank canvas.

The picture gets as many pixels as your computer can draw in time. With webcam hands the tracking runs on the same graphics processor; if the hands ever have to wait for the kitchen, it is drawn at 30 or 20 pictures a second instead of 60 until there is room again. "Best picture" (on by default on computers) adds the finest shadows, corner darkness, the worktop's live mirror image and a little glow; without it shadows are simpler and everything else stays. `tools/tests/tracker_speed.html` measures the hand tracking on its own, without the camera.

Webcam hands add about 42 MB on the first visit: 13 MB for MediaPipe, and 29 MB for the finger network and its runtime. The finger network needs WebGPU; without it the page uses MediaPipe alone, which is a little less exact, and says "basic" under the preview. All in all, a first visit with webcam hands fetches about 92 MB as GitHub Pages sends it (compressed).

The house, the sandwich things, the arms and all stored light are made by the scripts in `tools/blender/`; its README has the whole procedure, from downloading the scans to the packed files. The distractors come from `python3 tools/fetch_assets.py --force`, then `sh tools/compress_models.sh`. After changing any asset, `python3 tools/make_lite.py` renews the light set. `sh tools/check_syntax.sh` parses every module.

## Phones and tablets

On a touch device the page picks touch controls, the light texture set, the simpler shadows and the room without its furniture (which has stored light of its own); on a phone it also thins the distractors. All of these can be changed in the settings. Portrait works (the view widens to keep the counter in frame), and landscape shows more.

## Testing the controls

```bash
python3 -m http.server 8811 &
python3 tools/test_controls.py start       # the start screen: what is folded away, which hands it starts with, and a camera that is refused, missing or allowed
python3 tools/test_controls.py synthetic   # the upright webcam mapping, driven by generated hand landmarks (no camera)
python3 tools/test_controls.py counter     # the counter mapping: generated palm-down hands in front of a pinhole camera
python3 tools/test_controls.py head        # webcam head tracking, with synthetic face poses
python3 tools/test_controls.py calibration # the guided webcam calibration, with generated hands (tidy, one-handed, twitchy)
python3 tools/test_controls.py room        # the room: closed in every direction, things where a look finds them, sun only through the windows
python3 tools/test_controls.py mouse       # real mouse events
python3 tools/test_controls.py touch       # an emulated phone, real touch events
python3 tools/test_controls.py camera --video hands.y4m --shot out.png   # a video file as a fake webcam
python3 tools/test_controls.py filmed --clip /clips/calfront_00   # a rendered participant as the webcam: calibration and work on pixels (--webkit: in Safari's engine)
```

`counter` takes `--view front | overhead | side` for where the camera stands. `tools/tests/tracker_speed.html` times the hand tracker in your own browser on a still picture, without using the camera. The clips for `filmed` are made with `tools/virtual/clips.py` (its header says what it needs).

Scans and surface pictures are CC0 from [Poly Haven](https://polyhaven.com) and [ambientCG](https://ambientcg.com); the arms start from Blender's CC0 [human base meshes](https://download.blender.org/demo/asset-bundles/human-base-meshes/); the lettering on the labels uses open fonts (SIL OFL). The house, the sandwich things, the labels and the print on the wall are made here. three.js is MIT; MediaPipe, LiteRT.js and RTMPose are Apache-2.0. The hand tracking was measured on two public research datasets, DexYCB and InterHand2.6M (both CC BY-NC 4.0); no pictures or recordings from them are in this repository (see `docs/DESIGN.md`).
