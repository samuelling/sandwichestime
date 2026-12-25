# Design notes

## Why a virtual sandwich

Hayhoe, Shrivastava, Mruczek & Pelz (2003, *JoV* 3:6) recorded eye and hand
movements while people made a peanut-butter-and-jelly sandwich at a real table.
Together with Land, Mennie & Rusted's (1999) tea-making study and Land & Hayhoe
(2001), it established that in natural tasks:

* almost all fixations land on task-relevant objects; salient irrelevant ones are
  rarely fixated;
* gaze usually arrives at an object about 0.5–1 s before the hand (*just-in-time*);
* there are *look-ahead* fixations on objects used several seconds later,
  interleaved with the current subtask;
* fixations play distinct roles: locating, directing, guiding, checking.

A virtual version keeps the task, but every object's state is known at every
frame and the layout is under experimental control. That makes two things
measurable that were hard to measure with the real thing:

1. **Optimality of execution.** With exact object positions and a formal task
   model, a planner computes the minimum-effort way to make *this* sandwich in
   *this* layout, and each observed step can be scored against it.
2. **Formal models of attention.** Each fixation can be treated as a choice among
   the visible objects, with competing theories expressed as nested feature
   sets and compared by cross-validated likelihood.

## Task model

`task/sandwich_task.json` is shared by the browser and the analysis. It holds the
instructions, the task objects, the sub-goal partial order, the thresholds
(grasp radius, spread coverage, fixation I-VT) and the action time costs.

The planner state (`analysis/sandwich/planner.py`) tracks:

* whether the bag and jars are open, and where the lids are;
* the number of slices on the plate;
* where the knife is (home, held left or right, or put down);
* what is on the knife, and its residue;
* which spreads are on which slice (A or B);
* whether the sandwich is closed, cut and finished;
* which containers are open and which objects have been fetched (stored layout);
* where each hand is.

Action cost is a Fitts-like reach (`reach_base + reach_s_per_m × distance`
between the hand's current node and the action's node, from the session's real
layout), plus a fixed manipulation time, plus walking when a node is more than
0.8 m lateral to the standing position. Dijkstra gives the optimum.

* **Efficiency** is optimal cost ÷ observed cost, where the observed sequence is
  replayed through the same cost model.
* **Step-wise regret** is `c(s,a) + V*(s') − V*(s)`: how many seconds of extra
  effort each observed choice committed the participant to. It is 0 for an
  optimal step.
* Extraneous actions (touching a distractor, re-grasping, setting the heel
  aside) cost a reach, a grasp and a release, and leave the state unchanged.

Cost is summed over both hands (minimum effort). How much of the work overlapped
between the hands is reported separately as `parallelism`. A makespan-optimal
bimanual scheduler would be a natural extension.

The optimal plan for the default layout is not always the "obvious" sequence.
For example, it may stack both spreads on one slice and use the other as a lid,
which avoids a flip. That is a feature: the planner tells you what an efficient
strategy *is* for each layout, so strategy choice can be studied directly.

## Gaze

**Sources.**

* *Headset*: the head ray, since WebXR exposes no standard eye gaze.
* *Webcam iris* (untested on a person): MediaPipe FaceLandmarker. Features are iris offsets plus head
  pose, mapped to the screen by a 2nd-order polynomial ridge regression, with
  9-point calibration and 5-point validation (median error is logged).
* *External tracker*: EyeLink, Tobii or Pupil, streamed over WebSocket.
* *Mouse*: debug only.

**AOIs.** Every frame, the gaze ray is ray-cast against all object meshes, and
the nearest object within the angular tolerance (default 1.5°) is also recorded.
On desktop, a 160×90 ID buffer plus a saliency map are rendered at 5 Hz, giving
the projected area, centroid and bottom-up salience of every visible AOI.

**Saliency** is Itti–Koch style: centre–surround on intensity and R–G / B–Y
opponency at two scale pairs, plus edge energy as an orientation proxy. It is
computed on the actual rendered frame, so it is the salience of what the
participant saw.

**Fixations.** I-VT (40°/s, 80 ms minimum) runs online in the browser, and again
offline in `sandwich.gaze.fixations` with adjustable thresholds.

**Roles** (`sandwich.gaze.roles`):

* *directing*: on the next manual target, less than 1 s before contact;
* *look-ahead*: on a target that is contacted more than 1 s later, with other
  contacts in between;
* *guiding*: on the object being manipulated or its destination;
* *checking*: on an object already acted on;
* *irrelevant*: on a distractor;
* *surface*: on a fixture such as the counter or wall.

## Attention models

At each fixation onset, `P(fixate a) = softmax_a(w · x_a)` over the visible AOIs.
The candidate features are:

| feature | meaning |
|---|---|
| `area` | log projected area |
| `ecc` | distance from the previous fixation (deg / 10) |
| `sal` | mean saliency |
| `task` | a is a task object |
| `cur` | a is the next manual target (within 2.5 s) |
| `next1`, `next2` | the following targets (look-ahead) |
| `prev` | the last target (checking) |
| `held` | a is in a hand (monitoring) |
| `unc` | log time since a was last fixated, for task objects (uncertainty growth) |

Each model uses a subset of these features:

| model | features | account |
|---|---|---|
| null | area, ecc | geometry only |
| saliency | + sal | bottom-up |
| relevance | + task | static relevance |
| jit | + task, cur | just-in-time |
| plan | + next1, next2, prev, held | look-ahead and checking |
| uncertainty | + unc | Sprague, Ballard & Robinson (2007) |
| full | everything | |

Models are compared by leave-one-session-out cross-validated log-likelihood per
fixation, plus BIC and top-1 accuracy. `sandwich.simulate` generates
participants from known weights, and the tests check both parameter recovery
and model recovery before any real data are trusted.

## Layout control

* `counter`: everything is out on the counter, as in the original study.
* `stored`: the plate is in a cupboard, the knife in a drawer and the jelly in
  the fridge, which adds search, locomotion and container actions.
* Distractor density can be `full`, `sparse` or `none`. Several distractors are
  deliberately sandwich-adjacent (hamburger buns, croissant) to test task
  specificity.
* Every placement comes from a seed and is written to the log.

## The room

Head tracking lets a participant look anywhere, so the kitchen is a complete
room rather than a set with one finished wall. Since v0.10 it is meant to pass
for a photograph. What makes a picture look rendered is mostly the light: a
browser can work out a lamp and its shadow in time, but not light that has
bounced from the worktop to the wall to the underside of a shelf. That light is
the same in every session, because the room, the lamps and the sun never change.
So it is worked out once, properly, and stored, and only what moves is lit live.

* **Shapes** (`tools/blender/`): worktop, tiles, cabinets, sink, tap, hob,
  hood, shelves, windows, doors, dresser, radiator and mouldings are modelled in
  Blender, with bevels, gaps and slightly crooked tiles. Cloth (blinds, apron,
  towel, runner, the bread bag, the sleeves) is draped by simulation. Furniture,
  plants and food are CC0 scans. The house is about 250,000 triangles; triangles
  that nobody can see from anywhere are left out.
* **Materials** (`scene/surfaces.js`): scanned or drawn textures laid out in
  metres, so the grain has one scale everywhere, with fine relief and with
  roughness that varies the way touched surfaces do.
* **Stored light** (`tools/blender/bake_house.py`): a path tracer (Blender's
  Cycles) follows the light through up to seven bounces. Two lightmaps of
  2048 × 2048 hold it for the counter wall (a texel is 3.7 mm there) and for the rest;
  small, slim and scanned things have it at their vertices. Light that has bounced
  is kept apart from the light that comes straight from the sky in either window
  and from the strip under the shelf, one number each, because something that
  moves can stand in the way of those.
* **Things that move** take their light from a grid of 7,020 points in the air over
  the counter, closest together just above the worktop. Each knows how much bounced
  light comes from six directions, and where each lamp lies and how strong it is.
* **Mirrors**: glaze, steel, glass and polished stone reflect two path-traced
  panoramas of the room, looked up along the line from the surface to
  the wall or the worktop that it would hit. The worktop also mirrors, live, whatever
  moves above it. The sink mirrors itself.
* **Film**: light is mixed as light (no value is cut off at white) and turned into
  a picture by the film curve that Blender uses (AgX), at the very end.
* **How strong each lamp is** was chosen with `render_house.py --lamps`, which
  renders each lamp by itself so that any mixture can be judged at once. Morning
  sun and sky do most of the work, and the strip under the shelf adds warmth.
  Daylight from the side is also what gives things on the counter visible
  shadows; under the strip alone they seemed to float.
* **Data**: every part is a fixture with an AOI name (`table`, `chair`,
  `dresser`, `door`, `hall`, `window_side`, `picture`, `plant`, `radiator`,
  `apron`, …) and is listed in `layout.room` in the log, with `meta.room`
  recording `full` or `plain`. Nothing in the room can be picked up. Positions,
  sizes and AOI names are those of v0.9: in the AOI picture of the same view the
  share of every target changed by 0.7 percentage points or less, except for the
  window blinds and the side window, which have a new shape, and for fruit. (The soap by
  the sink, `sink_things`, is new.) A
  lemon or an avocado used to stand on its end, the way it was scanned; now each
  lies the way it would come to rest, at the place where the seed always put it.

The path tracer also serves as a check. With the things of a real layout put into the
Blender scene, `render_house.py` gives the same view as the page, and the two can be
laid side by side. That is how most errors were found that a look at the page alone
does not show: fruit that hovered a centimetre over the stone, a window frame that cast
no shadow on moving things, a tap that mirrored too much of the sunny worktop.

### The sandwich things

Bread, bag, jars, lids, knife, plate, towel and bell are modelled at the sizes that the
task logic uses (`scene/props.js`), so a mouth of a jar is where it is drawn. The crumb
comes from scanned slices, at its real size. The bag is a tube of film that a cloth
solver has crumpled round the loaf and gathered at the clip. Peanut butter and jelly on
a slice have a thickness that follows how much has been spread where, and light and
shine follow that relief.

### Drawing it in time

The graphics processor is shared: while the kitchen is being drawn, the networks
that follow the hands wait. Stored light costs only a look-up, which pays for the finer
shapes and materials. `scene/view.js` does the rest, for each picture:

* **Shadows of what moves.** How far moving things are is drawn from the sky in each
  window, from the strip and from the sun (their outlines only, in one call per lamp, and
  only if something has moved). At half the picture's size each point then asks how much
  of each lamp it can still see; the farther away the thing in between, the softer
  its shadow. The same step darkens corners where moving things come near.
* **Contact.** What tells that a pear lies on the worktop, and does not float over it, is
  the dark line where it touches. Seen from the eyes that line is mostly hidden, so the
  things are also looked at from above (between which heights is there something?), and
  from that follows how much of the room's light still reaches each place on the stone.
  The lamps' shadows on the worktop are worked out there as well, on the stone and not on
  the screen, so that a knife has a sharp shadow however few pixels the picture has.
* **Glass** looks at a copy of the picture, taken when everything else has been
  drawn, instead of having the room drawn a second time.
* **Saliency.** The small copy for the saliency map is made from the picture on the
  screen, before the film curve, and is read back without waiting.
* **Simpler ways.** With "best picture" off (the default on phones) the shadows
  are looked up directly, with fewer samples (on the worktop and the wall behind it they
  stay the same), and the worktop's mirror image and the glow are left out. Headsets and
  `view=0` draw the same way without the finishing step.

The picture gets as many pixels as this computer can draw in 7 ms with the webcam on,
or 12 ms without. That is tried out behind the loading screen, after the graphics
processor has been given some work to wake it up, and logged as `meta.picture`.
On an Apple M6, 1200 × 754 pixels take 4 to 5 ms at the counter and 3 to 6.5 ms in the
other directions, about what the plainer kitchen of v0.9 took. All shaders are asked for at
once and the camera looks once round the room before the start, so that no new
direction makes the picture halt; how long each step of the start took is logged as
`meta.loading`.

With the webcam on, a picture is drawn at every screen refresh for as long as the
hands do not have to wait for it. If their answers take more than 33 ms, or refreshes
come late, for three seconds, only every second or third refresh gets a picture; if
that does not help, it is undone; and after a while more pictures are tried again. If
the pictures are heavy as well, they get a little smaller. Changes are logged as
`picture` events. The time a picture takes is no guide to this, because a graphics
processor with little to do slows down until its work just fits: the same picture was
timed at 4 to 6 ms when drawn 60 times a second, and at up to 28 ms when drawn 20
times a second. v0.9.2 went by that time, and on the same computer often drew 20 to 30
pictures a second for no reason.

## Hands

Every input source produces the same thing: 21 hand landmarks in world space, a
grip point, a pinch state and a hand frame. What is drawn is a sculpted arm
(from Blender's CC0 human base meshes) in a rolled-up sleeve.

* **Bones** (`interact/rig.js`). The 25 joints of a WebXR hand, four more along the
  forearm so that it twists as forearms do, and one for the upper arm. Landmarks
  give positions only, so each bone is laid from its joint to the next, turned by a
  palm reference, and stretched to fit: a participant's fingers are not as long as
  the sculpt's, and it is their joints that must be where the tracker saw them. The
  elbow follows from the wrist and a shoulder below and beside the eyes.
* **Skin** (`tools/hands/make_skin.py`). Colour is painted in the hand's own space as
  melanin and blood in separate layers, for five skin tones: redder fingertips and
  knuckles, paler palms, veins, nails with their moons. Light that enters skin
  comes out a little farther on, reddened; the shader adds that on the shadow side.
* **Grasps** (`interact/grasps.js`). A mouse has no fingers. With mouse, touch or
  autopilot the drawn hand therefore takes things the way people do: a slice or a
  plate by the edge, a lid or a fruit from above, a jar round its side, a knife along
  its handle. This changes only the drawing; grip points, landmarks in the
  log and everything the task logic sees are as before. Tracked hands (webcam, headset)
  are drawn exactly as they are tracked.

## Webcam control

There are two mappings. The **counter** mapping (the default since v0.5) keeps
the counter where the participant's body expects it: hands palm-down in front of
them, fingers toward the screen, hovering as if over a counter. The older
**upright** mapping (`webcammap=upright`) has the hands work on a copy of the
counter turned 90° to stand upright in front of the camera. It is described
after the counter mapping, and is kept for comparison. Both are fed by the same
tracker, rebuilt in v0.8.

Since v0.10.1 webcam hands are what a computer starts with (phones and tablets
start with touch). The camera is therefore opened first, right after the click and
before the kitchen loads. If it is refused, missing or busy, the page says which,
and offers to try again or to go on with the mouse; the log then has
`meta.input = "mouse"` and the reason in `meta.no_camera`. The camera is switched
off when the trial ends.

### Following a hand

A hand network looks at every frame afresh. Its image points are good; its 3D
guess is not. Measured on real reaches with known 3D (DexYCB), the hand it
reports changes size by about 17% from frame to frame and its palm points 25-40°
off, so distance read from it wanders by 20-25%. Hands do not stretch. So the
tracker (`src/interact/handtrack.js`, `handfit.js`) keeps one jointed hand per
side, with bones of fixed length and joints that bend the way joints bend, and
each frame finds the pose of that hand which explains the picture given where it
was a moment ago. It is a Kalman filter with an iterated Gauss-Newton update
over position, orientation, 22 finger angles and their motion. In cue-combination
terms, each cue counts according to its reliability: sideways position is well
measured and followed almost at once; distance is poorly measured and leans on
the hand's own momentum; the network's 3D guess only settles which way a finger
points when the picture cannot tell.

One camera frame goes through this (`pipeline.js`, in a worker, so that a slow
frame never holds up the kitchen):

1. The fitted hands are moved ahead to the time the frame was taken.
2. Each hand is cropped **where it is about to be**, and RTMPose (a second hand
   network) places 21 points in the crop. If the other hand intrudes it is
   painted out. All of this happens on the graphics processor (`direct.js`), and
   both hands' answers come back together. Every trip to the graphics processor and
   back waits for whatever else is being drawn; this way there is one per camera
   frame instead of three.
3. MediaPipe looks at the whole frame to find hands and tell left from right: when
   it is free and not both hands are followed well, or they are close together, or
   the finger network could not make out a hand; otherwise on every fourth frame. It
   takes two or three times as long as RTMPose, so it runs in a second worker and is
   not waited for. Its answer is used a frame or two later, compared with where the
   fitted hands were when its picture was taken and moved on by as much as they have
   moved since. It runs on the processor where that takes less than 45 ms; on the
   graphics processor it rests after each answer for as long as the answer took,
   unless hands are touching or crossing or one was lost a moment ago. The face
   tracker (head tracking) takes turns with it.
4. The hands are fitted to the points, and the grasp is read from them. Where the
   finger network has nothing to say about a hand, MediaPipe's points stand in. If
   the fit has meanwhile lost its hand (to the other one, when they cross), the hand
   starts again where MediaPipe sees it.

If no picture comes for half a second or more (a busy computer), each hand is first
looked for where it was, in a wider crop, and MediaPipe then has to confirm which hand
it is. Until v0.9.3 both hands were dropped and had to be found anew. In 39 simulated
cases (rendered participants, pauses of 0.5 to 1.4 s) 46% of the hands were followed
again from the first picture on (before: 18%), and nine in ten within 0.23 s (before:
0.33 s).

The two networks put their landmarks in slightly different places (up to 1 cm). The
difference, one fixed offset per joint, was measured on recordings that both had
seen (DexYCB, four people) and is taken out.

RTMPose needs WebGPU to be fast enough. A graphics processor that cannot run it
properly returns zeros without any error, so at start-up it is first asked for a
known answer, then timed in turn with MediaPipe. If the answer is wrong, if both hands
take more than 45 ms and half as long again as MediaPipe, or if there is no WebGPU
(older browsers, Safari before 26), MediaPipe's own points feed the same fit every
frame, and the preview says "basic". The page also switches to that if the finger
network has not started within 40 s of its download, or if the graphics processor stops
answering on the way (three times 3 s).

The answer describes the past: exposure, transfer and the networks typically take
50 to 100 ms. The page (`present.js`) carries it forward to the present with the hand's
estimated velocity and acceleration, using the capture time the browser stamps on
each frame. A velocity is believed only as far as it stands out from its own
uncertainty (shrinkage), so a fast reach is carried forward in full and a still
hand does not tremble. When a new answer disagrees with where the old one had got
to, the difference fades over 35 ms instead of showing as a jump.

**Left and right.** Until v0.8 the two were swapped: the page flipped MediaPipe's
handedness label, on the assumption that the model expects a selfie-mirrored
picture, but the model in use already names the true hand in an unmirrored one
(20 of 22 hands in 24 photographs). The left hand was drawn by the right hand's
mesh and the other way round.

### Counter mapping

| what the participant does | what happens |
|---|---|
| moves a hand left or right | the virtual hand moves left or right along the counter |
| moves a hand forward, toward the screen | it moves farther back along the counter (to the wall and the shelves) |
| raises or lowers a hand | it rises (to the shelves and cupboard) or lowers |
| holds a hand over something, a little above it | that thing is offered, and the virtual hand dips onto it |
| pinches thumb and index, or closes the whole hand (a grab) | grasps what is offered |
| lowers a held object onto a surface | sets it down; lowered further, presses (dip, spread, cut). It stays down until lifted clear by 2 cm |
| turns the hand about the vertical, holding a lid | unscrews it (2.5× gain) |
| turns the hand over | flips a slice |
| reaches far past the end of the counter | steps sideways |

The tracker works in metres in the camera's space, so the mapping is a rotation, a
shift and a gain (`counterframe.js`). The rotation is measured, not assumed, which
is why the camera can sit on the screen, hang overhead or stand to one side:

* **Hovering** gives a first answer. The line between the hands is sideways (with
  a say from where the fingers point), the backs of the hands face up.
* **Wiping** settles it. Whatever surface the hands keep to while wiping is, for
  this person, level: a plane is fitted to their path, with the hover answer as a
  prior (12°), so a wipe that only went side to side does not tip the counter.
* **How far they wipe** sets the gains: a comfortable wipe spans the counter. The
  sideways and forward gains are kept within 35% of each other, so that a diagonal
  movement stays diagonal, and at most 2.8.
* A hand at rest is drawn level, whatever its own tilt.

The point that steers the virtual hand is fixed in the palm, about 5 cm out toward
where thumb and index meet, so closing the fingers does not move it. Only the pull
of objects (dipping onto a thing, resting on the counter) is smoothed; the hand's
own movement is not smoothed a second time.

### Calibration (counter mapping)

Four poses, each demonstrated first by cartoon hands seen from the participant's
own eyes over a counter in perspective, with shadows showing height:

| pose | sets |
|---|---|
| hover over the counter, still (0.9 s) | which way is up and sideways, the resting place (counter front, 12 cm up), what this person's open hand looks like |
| wipe the counter in big circles | what is level; how far this person reaches, sideways and forward |
| pinch (0.6 s) | where this person's pinch lies on the reader's scale |
| grab, a loose fist (0.6 s) | the same for a grab |

While the counter is being wiped, a plan of it from above fills in where the hands
have been, with forward up. A returning participant only hovers for a second: the
saved tilt, gains and grasp settings are put back relative to where the hands are
now, so a moved chair or screen lid does not matter.

If there is more than one camera, the first screen offers the choice. A camera
overhead sees sideways and forward movement well and height poorly; one on the
screen sees sideways and height well and forward poorly. Overhead, the hands do not
leave the picture, but the head cannot be tracked. A camera at the side is a poor
choice: the near hand keeps hiding the far one. The preview is mirrored, except
where the camera already has the right hand on the right. Cameras that pan and zoom to keep
the face centred (Center Stage, auto-framing) move the hands' picture under the
tracker; the page switches that off where the browser allows it and otherwise asks.

### Pinch or grab

Either gesture grasps, in both mappings, and the hand lets go when it is doing
neither. Until v0.8 the pinch was the distance between thumb and index tip in the
network's 3D guess, one frame at a time, which is least reliable exactly when one
fingertip hides the other.

`grasp.js` now reads all 21 image points together with the direction the hand is
seen from, using a small network (46 inputs, 64 and 48 hidden units, 17 KB). It is
taught only on hands drawn by `tools/grasp/hands.py`: random joint angles within
what hands can do, seen from random directions, with the finger network's kind of
errors added (the landmark offsets above, and noise that grows where a joint is
hidden). It has seen no photographs. Its outputs are log-odds of a pinch and of a grab, the
thumb-to-fingertip gap and the curl. Evidence is accumulated over frames, as in a
two-state filter with rare switches: one odd frame neither closes the hand nor
drops what it holds. Calibration sets, per hand, the zero of that scale between
the person's own open and closed hand (60% of the way).

While the evidence is undecided the hand holds still (up to 0.25 s), so that
closing the fingers does not carry it off the target. A hand that vanishes from
the picture keeps what it holds for 1.5 s. On screen, thumb and index are drawn
together when a pinch has been recognised, since the camera often cannot see them
touch.

Closing the hand should not move it. On rendered hands it seems to: a fist looks 7
to 9% farther away than the same hand open. On photographs of real hands seen from
the same direction (InterHand2.6M, three people) the change is -2% for a pinch and
-3% for a fist, so nothing is corrected.

Each grasp event records `how` at its onset, and 0.3 s later a `grip` event
records the settled shape (`grab` or `pinch`, with the curl, about 1.2 open and 0.5
in a fist, and the pinch gap in palm lengths). The settled one is the one to
analyse: a closing fist often brings the thumb to the index before the fingers have
finished curling, so at onset it can look like a pinch.

Picking is tolerant of jitter in a specific way: a small thing already offered
(the clip on the bag, the lid on the jar) stays offered until the hand is
clearly off it, so a tremor at the moment of the pinch cannot swap it for the
larger thing it sits on. The reverse never happens. A held thing that drifts up to
10 cm past the front edge of the counter stays on it rather than dropping to the
floor.

### How well it works

Three kinds of test, each comparing v0.7, v0.9 and v0.9 without WebGPU ("basic"), and
a fourth of the whole page at full speed.

**Where the hand is**: median error in 3D, cm (90th percentile).

| | v0.7 | basic | v0.9 |
|---|---|---|---|
| Real hands reaching for objects, camera above the screen | 7.7 (15.7) | 5.3 (13.4) | 4.0 (10.8) |
| the same, camera at eye level | 7.0 (15.9) | 5.2 (12.1) | 4.5 (11.5) |
| the same, camera overhead | 7.0 (13.3) | 4.2 (10.6) | 3.5 (8.2) |
| Rendered participants after their own calibration, camera on the screen | 13.5 (39.1) | 4.0 (12.2) | 3.5 (8.3) |
| the same, camera overhead | not made for it | 4.5 (8.9) | 3.3 (7.8) |
| the same, camera to one side | not made for it | 4.2 (10.6) | 4.2 (13.1) |

* The real hands are DexYCB recordings (four people, 52 clips per view; hands picking
  up household objects, true 3D from eight cameras). Each tracker gets an ideal
  calibration here, so this is about tracking alone. Settings were tuned on
  two of the four people; for the other two, whose recordings only contributed to the
  landmark offsets, the first row reads 7.4, 4.2 and 3.7.
* The rendered participants (`tools/virtual/`, ten clips: six with the camera on the
  screen, two overhead, two to one side) do each version's own calibration poses and
  then work. MediaPipe's answers come late and in turns, as they do in the page. The
  errors are in the participant's own centimetres; the kitchen multiplies them by the
  gains, up to 2.8. v0.7 is shown here with its swapped hands put right.
* The hand's movement arrives 0 to 30 ms late instead of 80 to 150 ms, if a camera
  frame is 60 ms old when it is processed.
* Most of what is left is distance from the camera (3 to 4 cm against 1 to 2 cm across
  the picture). A held-still hand trembles more in the raw answer than in v0.7 (about
  1.7 against 0.7 mm), which the page then steadies.

**Taking hold and letting go**, in 16 rendered clips of a camera on the screen (96
pinches and grabs, thresholds set from the same person's hands): v0.7 let go in the
middle of 47% of them and closed by itself 35 times a minute; v0.9 let go in 1% (one of
the 96) and never closed by itself in 1.4 minutes of open hands (basic: 6% and 1.5 a
minute). A closing hand is recognised after 167 ms. With the thresholds that the
calibration poses really gave, in the ten clips above (57 pinches and grabs), none was
missed, two were let go in the middle, and there were two false ones in 0.9 minutes of
open hands. Other rules for setting the thresholds did no better than that.

**Single photographs** of real hands (InterHand2.6M, three people, 790 photographs
from angles a webcam would have): told apart from an open hand, a pinch scores 0.85
in v0.7, 0.96 in basic and 0.97 in v0.9 (area under the ROC curve; 1 is perfect, 0.5
is chance), a fist 0.99 in all three. At the standard zero, before any calibration,
17% of the open hands read as closed: that dataset's open hands include many
contorted ones, but it is why the calibration asks for this person's own hands. The
choice between versions of the reader, and its standard zero, were made looking at
these photographs, so they are not an independent test.

**The whole page at full speed.** Three of the rendered participants (two with the
camera on the screen, one overhead) took the place of the webcam of the live page, 30
pictures a second, in Chrome on a MacBook Pro (M6): calibration (28 to 30 s), then 9 s
of work, twice each.

| in the furnished kitchen | v0.8.2 | v0.9.3 | v0.10 |
|---|---|---|---|
| answers a second (both hands) | 4 to 6 | 30 | 30 |
| age of an answer, from when the page got the picture | 370 to 410 ms | 12 to 13 ms (90th percentile 15 to 17) | 12 to 13 ms (21 to 22) |
| kitchen pictures a second | not recorded | 59 to 60 | 59 |

(v0.10: one of the three participants, on an M6.)

The virtual hands were a median 5.6, 9.4 and 8.2 cm from where the participants' own
movements should have taken them, which is 2 to 3.5 cm of real movement, as in the
simulations above. (v0.8.2 was timed with a moving picture instead of a participant.) A
real camera adds its own delay before the page gets the picture.

The two datasets (both CC BY-NC 4.0) were used for measuring only, apart from the
landmark offsets and the settings mentioned above. No pictures or recordings from them
are in this repository.


### Tests

`tools/test_controls.py counter` drives the page with generated palm-down hands at
real 3D positions in front of a pinhole camera whose lens and placement the page is
not told (`--view front | overhead | side`): the calibration, whether forward, up
and sideways come out as forward, up and sideways, taking the clip, putting it down
by lowering, a slice from the bag to the plate, unscrewing a lid by turning the hand
and by turning a fist, and stepping. `calibration` and `synthetic` do the same for
the upright mapping. `filmed` puts a rendered participant (`tools/virtual/`) in
place of the webcam and runs everything on pixels, from camera frames to kitchen
hands, in the browser.

### Head tracking

With webcam hands (or with any input, `head=webcam`), turning the head turns
the view. MediaPipe's face landmarker gives the head's pose as a 4×4 transform
of a canonical face; the face's forward direction gives yaw and pitch, its
position gives lean. The view turns by more than the head (past a 2° dead
zone, view = 2.2a + 2.6a² rad for a head turn of a rad: 11° → 25°, 20° → 55°,
29° → 90°; pitch a little less), so the eyes stay on the screen while the view
swings round, as in head-tracked desktop games. Leaning shifts the viewpoint
by the same distance (up to ±15 cm sideways, ±12 cm forward), which gives
parallax. Straight ahead is the median pose over the first second of looking
at the screen; R recentres, H turns head tracking off and on. If the face is
lost, the view holds for 0.5 s and then eases back to straight ahead.

The head offsets are added on top of the body's own facing, so the shoulders,
the reach limit and the counter mapping do not move with the head: hands stay
where they are on the counter while you look around. (In the upright mapping
the hands point through the screen, so they follow the view.) The face model
runs on every other camera frame when the hands are also tracked, in the same
worker. The camera
pose (already logged as `head` in every frame) now includes the head-tracking
view, and the offsets themselves are logged per frame as `headtrack`
(yaw, pitch, dx, dy, dz), with `head_neutral` and `head_tracking` events.

`tools/test_controls.py head` checks this with synthetic face transforms.

The direction of yaw follows MediaPipe's documented convention but has not yet
been checked with a real face; `headflip=1` in the URL reverses it.

### Upright mapping


A single webcam measures the image plane well and depth poorly, and the task
lives on a horizontal counter. So the precise axes go where precision matters.

| what the participant does | what happens |
|---|---|
| moves a hand in the image | the virtual hand goes to whatever a ray through that screen position lands on: left/right and near/far on the counter, or up onto shelves and handles |
| pinches thumb and index, or closes the whole hand | grasps what the hand is on (the ray is refined to the smallest graspable thing there: the clip on the bag, the lid on the jar) |
| moves the hand toward the camera | lowers what it holds. Objects are carried 7 cm up; they touch down at 60% of the participant's own comfortable push (about 15% closer without calibration), and pulling back lifts higher |
| rotates the hand in the image | turns the held object; unscrews a lid, with a 2.5× gain so two strokes open it |
| turns the hand over | flips a slice |
| holds a hand at the screen edge | steps sideways |

Put another way, the participant's hands act on a copy of the counter that
stands upright in front of the webcam: up is away from the body, and toward the
camera is down. Hand shape comes from the fitted hand, rotated by that same tilt.

Details that matter in practice:

* **Depth** is the fitted hand's distance, so it does not change when the fingers
  curl or the palm tilts.
* **Dropouts** shorter than 0.6 s (1.5 s while holding something) freeze the hand
  and keep its grasp; longer ones release.
* **Occlusion**: a hand can only go to what the participant can see. Something
  hidden behind a taller object has to be approached from a visible part. The
  layout generator keeps the knife out of such blind spots.
* The first slice out of the bag is the heel, as in a real loaf.

### Calibration (upright mapping)

People differ in exactly the quantities this mapping depends on: what their pinch
looks like to this camera, how far they push, where their hands sit in the picture,
and how noisy their camera is. Fixed numbers fit an average hand and feel fiddly on
everyone else, so the first webcam session for a participant starts with a few poses
on a large mirrored camera view. Each is accepted by itself once it has been held,
and each sets one part of the mapping:

| pose | measured | sets |
|---|---|---|
| open hands, held still (0.9 s) | what the open hand reads as, neutral distance, frame-to-frame jitter | the "open" end of the grasp scale; the smoothing of the pointer at rest (just enough to bring this camera's jitter down to about 0.1% of the screen, within 1 to 3 Hz) |
| pinch, then grab (0.6 s each) | what this person's closed hand reads as | the zero of the grasp reader, 60% of the way from open to closed |
| pinch and push toward the screen (0.6 s) | comfortable push, as a change in log image size | the height gain: a held object touches down at 60% of that push |
| sweep the reachable area | where the palms go in the picture | the box that maps onto the screen (1.5th to 98.5th percentile, 2% inside) |

### What both calibrations share

Each pose is acted out first by a pair of cartoon hands: over a dimmed camera
view, with nothing measured, then "Your turn", then looping small in a corner
while the participant copies it. Clicking the picture cuts the demo short.

The steps are deliberately forgiving. Holds are short. "Still" allows the slow
drift of a hand held in the air. No pose is tested against a fixed ideal: an open
hand is whatever this person's relaxed hand looks like, and a pinch or grab only
has to differ clearly from it. Losing the pose for a moment pauses the progress
ring, and only after 0.4 s does it drain, at half speed, so a twitch costs a
fraction of a second rather than a restart. Once one hand has finished, the other
has 6 s more before the step moves on without it (that hand then borrows the
finished hand's values). A step that runs out of time with a hand at least half
way keeps that hand's measurement, and after 8 s with no progress a one-line tip
appears. One thing is not loosened: wiping (or, in the upright mapping, sweeping)
only finishes once the hands have covered a real range and it has stopped growing
for 2 s, since a participant who takes a moment to begin would otherwise end up
with a tiny reach; "Done" ends it by hand.

Anything that cannot be measured (a pose skipped or timed out) keeps its standard
value. While the poses are being measured the virtual hands are parked, so pinching
cannot grab or drop anything. The result is stored in the browser under the
participant ID; later sessions for that ID only do the one-second check, and
measure again if the open hand reads more than 40% differently. K recalibrates at
any time (with empty hands), and `calib=full|quick|off` in the URL forces a mode.
Every calibration is logged with its raw measurements, the derived settings and
which poses fell back to standard values, so sessions can be compared or excluded
on that basis. Calibrations saved before v0.8 are not used: they describe another
tracker.

## Touch control

The mouse model re-cut for one finger. A tap sends the active hand to that spot
and, once it arrives, grabs what is there (or puts down what it holds). A drag
moves the hand, which rides a little above the finger so the finger does not
cover it. With a lid grabbed, dragging in a circle around it turns it. Buttons
cover what a finger cannot express: Press (lower the held object to dip, spread
or cut), Flip, Let go, switch hands, and step sideways.

Narrow screens widen the vertical field of view so that about 66° of the
counter stays visible left to right; the actual value is logged in
`meta.fovY`.

## Grasp aids

A ring on the surface under each hand: small when idle (it grows with the hand's
height), wrapped around the base of the object about to be grasped, and marking
the landing spot while carrying. These are extra visual cues that the original
task did not have, so they are optional and recorded in `meta.aids`. Turn them
off for sessions where gaze is the measure of interest, or treat them as a
factor.

## Known limitations (v0.10)

* Drawing and tracking have been timed on one kind of graphics processor only (an
  Apple M6, in Chrome). In Safari only the drawing, the calibration and the basic
  tracker have been tried, in its engine without a graphics processor; how fast it is
  there, and whether the finger network runs, is not known. `room=plain` is there if
  your computer cannot keep up.
* Room furniture is scenery: it cannot be grasped or moved, and you cannot
  walk to it (the body moves along the counter only).
* The stored light is that of the room with its doors shut. The cupboard door, the
  fridge door and the drawer keep the light they had when they move, and throw no
  shadow. (Their insides were worked out standing open.)
* The garden is a photograph infinitely far away. It does not shift behind the window
  when you lean, as near branches would.
* Moving things do not send light back: a red lid does not tint the worktop beside it.
* Physics is light. Objects settle onto the highest support under their
  footprint, but nothing collides while it is held, and an object set down on
  top of a non-support object (a spoon) interpenetrates it.
* In mouse and webcam modes, held objects stay upright (yaw follows the hand,
  and turning the hand over flips slices). Only WebXR gives full 6-DoF holding.
* The webcam hands have been measured on public recordings of real hands and on
  rendered participants, not yet on a person using this page at a real webcam. The
  real recordings show reaches for objects and hands posed for a hand dataset, not
  pantomimed sandwich making.
* One camera sees distance poorly, whatever the software: with perfect image points
  2-3 cm of ambiguity remain at arm's length, and the counter mapping multiplies
  that by the gain in that direction (forward, for a camera on the screen; height,
  for one overhead).
* The page does not know the camera's lens. It assumes a 63° wide picture; another
  lens stretches distance, which the gains absorb, and tips "up" by several degrees,
  which they do not.
* With the camera at the top of a laptop screen, hands near the desk can drop out of
  the bottom of the picture; calibration says so and suggests tilting the screen
  back.
* The networks add about 42 MB to the first load of a webcam session, 29 MB of it
  for the finger network and its runtime.
* The headset path is untested on a device.
* WebXR has no standard eye gaze, so headset sessions use the head ray. Eye gaze
  in a headset needs a vendor bridge, or an external tracker streaming into the
  socket source.
* Hands are not gaze AOIs: gaze passes through them to the object behind.
* The planner minimises summed effort, not makespan.
* Cutting is detected only as a stroke across a stacked sandwich; it is not
  rendered as a split.
* Touch control has been tested with emulated touch events in a desktop
  browser and loads in Safari's engine with an iPhone profile, not yet on a
  physical phone. Memory on older phones is the open question.
* Layouts changed in v0.2 (more props) and v0.3 (the knife is never placed
  hidden behind another object), so a seed gives a different arrangement than
  in earlier versions. Each log records its own layout. v0.7 moved the floor
  plant and stools into the room and added the furniture; task objects and
  counter distractors for a seed are where they were in v0.6. v0.10 lays fruit on its
  side, turned, or moved by up to 2 cm, where it needs the room.

## References

Ballard, Hayhoe & Pelz (1995) *J Cog Neurosci*. Hayhoe, Shrivastava, Mruczek &
Pelz (2003) *JoV*. Land & Hayhoe (2001) *Vision Res*. Land, Mennie & Rusted
(1999) *Perception*. Pelz & Canosa (2001) *Vision Res*. Sprague, Ballard &
Robinson (2007) *ACM TAP*. Itti & Koch (2001) *Nat Rev Neurosci*. Casiez,
Roussel & Vogel (2012) *CHI* (One-Euro filter).
