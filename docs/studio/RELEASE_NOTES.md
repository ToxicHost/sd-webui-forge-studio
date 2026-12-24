# Forge Studio release notes

Studio's version is shown in Settings > About. Run `git rev-parse HEAD` for the
exact installed revision. Studio runs on Windows with an NVIDIA GPU.

## 1.0.8 — Generation queue fixes — 2026-12-23

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again.

- Studio now uses one worker for the entire generation queue. Adding a job
  no longer starts a separate waiting thread.
- Fixed a timing issue where a job could finish while Studio was processing
  Interrupt or Skip, causing the next job to stop instead. A finished
  picture stays available if the cancellation arrives too late.
- Removing a waiting job releases its inputs immediately. Closing Studio
  clears waiting jobs before the model shuts down.
- The queue can restart if a cleanup hook exits unexpectedly.

## 1.0.7 — Free video memory after the last job — 2026-12-23

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again.

- Turn on **Unload models when queue finishes** above **Generate** to free
  video memory for another app. Studio waits for the entire queue, including
  every picture in a batch. The checkbox starts off and remembers your choice.
- Fixed **Unload Model from VRAM** in Settings. It now unloads the same
  model as the button beside the model selector and tells you if it has
  to wait for a running job.
- You can still open finished pictures after unloading or switching models.
  Studio releases inputs it no longer needs when a job ends.
- The results grid and session strip reuse thumbnails and respect your
  session history limit. Trimming the list leaves saved files alone.
- The queue panel checks progress only for the recent jobs it displays,
  reducing work during long sessions.

## 1.0.6: Linux no longer locks most of the RAM — 2026-12-03

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again.

- On Linux, Studio no longer pins model weights in RAM by default. Pinned
  memory could take up to 95% of RAM and can't be swapped out, which on one
  machine got the whole desktop session killed at the first generation. To
  turn it back on, start Studio with `--pin-shared-memory`. Windows and Mac
  are unchanged.

## 1.0.5: Folio requests are easier to see — 2026-12-02

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again.

- A new Folio request now shows a message and opens the list. When a picture
  made for it is done, a message offers to send it to Folio.
- Two settings in Settings > Generation, both off unless you turn them on:
  send the first result back to Folio automatically, and accept Folio's
  requests automatically (Studio generates them one at a time and sends the
  first picture back).
- A request's negative prompt and seed, when Folio sends them, are filled in
  too.

## 1.0.4: Picture requests from Folio — 2026-12-02

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again.

- Where Folio is installed and running, Studio shows Folio's picture requests
  above the prompt. Use fills in the prompt and a size in the frame's shape;
  nothing is generated until you press Generate. "Send to Folio for this frame"
  under the results sends the picture back, and Dismiss removes a request.
  Studio talks to Folio on this computer only.

## 1.0.3: AMD cards on Windows (experimental) — 2026-12-01

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again.

- On a Windows PC with an AMD graphics card and no NVIDIA one, setup now
  installs AMD's ROCm build of PyTorch and the kernels for your card, instead
  of the NVIDIA build. It's about 1.7 GB to download. A copy that already has
  the NVIDIA build switches over at its next start. It needs the newest AMD
  Software: Adrenalin Edition driver. Not yet run on a real AMD card under
  Windows. See "Windows with an AMD card" in the README.
- If Studio crashes while starting, `Start-Studio.bat` now keeps its window
  open, so you can read the error. Before, the window closed at once.

## 1.0.2: Fresh installs work again — 2026-11-30

1.0.1 broke new installs: setting up a new copy (the Windows installer, or
`Start-Studio.bat` / `start-studio.sh` on a new download) stopped at "Installing
Torch for your GPU". Copies that were already installed were not affected.
Update from Settings > About > Check for Updates, or with `git pull --ff-only`.

## 1.0.1: AMD cards on Linux (experimental) — 2026-11-30

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and start it again. On Windows nothing new is installed.

- On Linux, `start-studio.sh` installs PyTorch's ROCm build when the computer
  has an AMD graphics card and no NVIDIA one. A copy that already has the
  NVIDIA build is switched over at its next start. Not yet run on a real AMD
  card. See "Linux with an AMD card" in the README.
- Settings > Performance & VRAM > GPU lists AMD cards too.
- When Studio finds no usable GPU on an AMD machine, the message says why: the
  wrong PyTorch build, no access to the card (the `render` group), a missing
  driver, or a card this ROCm doesn't support.
- The support report includes the PyTorch build and, on Linux, the AMD card's
  memory and access.

## 1.0.0: Forge Studio 1.0 — 2026-11-29

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

## 0.9.24: ZIP update fixes — 2026-11-29

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

Fixes to 0.9.23's updates for ZIP copies, found by testing GitHub's real ZIP
right after release. A ZIP copy that was up to date already worked.

- If preparing a ZIP copy for updates failed partway (for example, the
  connection dropped), it could leave the copy unable to try again. It now
  cleans up fully, and the next Check for Updates starts fresh.
- Two rarer cases that stopped a ZIP copy from being prepared are fixed.

## 0.9.23: A ZIP download updates too — 2026-11-29

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Studio downloaded with Code > Download ZIP now updates itself.** Each ZIP
  from GitHub now records which version it is. The first time you check for
  updates, Studio turns the folder into an updatable copy, downloading a small
  copy of Git (about 40 MB, checked against a known hash) if your PC has none,
  then updates as usual. Files you changed are asked about, as for anyone.
  A ZIP downloaded before 0.9.23 doesn't have that record: download Studio
  once more to get one that updates.
- **The README explains all three ways to install:** the installer, a ZIP,
  and the Git command line. Its Python links now go straight to Python 3.13,
  which Studio needs.
- `Start-Studio.bat` now has Windows line endings in every download.

## 0.9.22: An installer — 2026-11-29

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Forge-Studio-Setup.exe.** New testers can now
  [download one installer](https://github.com/ToxicHost/sd-webui-forge-studio/releases/latest/download/Forge-Studio-Setup.exe)
  instead of installing Git and Python and typing commands. It needs no admin
  rights. It installs Python 3.13 for your account if needed, Studio with its
  own copy of Git, Studio's Python packages and helper models, and Start-menu
  and desktop shortcuts. Updates work exactly as before. Each installer
  release is built and tested on a fresh Windows machine before it is
  published. Windows may warn that it isn't signed: click **More info**, then
  **Run anyway**.
- **Start-Studio.bat** now also finds a Python installed just for your
  account, and uses the installer's copy of Git when there is one. Nothing
  changes for an existing Git install.

## 0.9.21: Your installed fonts in the Text tool — 2026-11-28

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **The Canvas Text tool lists the fonts installed on your PC.** Before, its
  menu had nine fixed fonts. Now it shows every font in Windows' Fonts folder
  and the fonts installed just for your account, and Studio loads the font's
  own file, so the text draws in that font in any browser. To add a font,
  install it in Windows as usual; it appears the next time you open the Text
  tool. The last font you used is picked for you next time.
- **Mac (not yet supported):** a job that would push the Mac into heavy swap
  is now stopped with a message instead of freezing the machine.

## 0.9.20: Updates no longer stop over files you changed — 2026-11-13

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **An update no longer stops because you changed one of Studio's files.**
  Before, adding a launch option to Start-Studio.bat (for example) made every
  update stop with "Some of Studio's own files have been edited". Now:
  - A file you changed that the update doesn't touch is simply kept.
  - If the update changes a file you changed too, Studio names it and asks.
    **Replace** puts in the new version and first saves your copy in the
    `update-backups` folder inside Studio's folder. **Keep mine** keeps yours;
    Studio then can't promise your version and the update work together.
  - Every update check and its result is now written to `studio.log`.
- **If that message stops you from getting this update**, the old updater is
  still the one running, so it needs one step by hand. In Studio's folder, put
  back the file you changed (usually `Start-Studio.bat`; save a copy first if
  you want your change), then check for updates again. With Git:
  `git checkout -- Start-Studio.bat`. From 0.9.20 on, Studio asks instead.

## 0.9.19: Soft Inpainting fix — 2026-11-12

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Soft Inpainting works.** With Soft Inpainting switched on, every inpaint
  failed straight away with "ModuleNotFoundError". The engine's Soft Inpainting
  code asked for Gradio, the old Forge interface, which Studio does not install,
  only to build a settings panel Studio never shows. It now loads without it.
  Nothing else about inpainting changes. If it ever fails to load again, the
  error says "Soft Inpainting could not be loaded" and why; please include that
  line in a report.

## 0.9.18: Send to Canvas colour fix, ADetailer colour match — 2026-11-11

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Send to Canvas no longer shifts a picture's colours.** Since 0.9.15 a result
  sent or dragged to the Canvas went through the browser's own image decoding,
  not Studio's exact copy. On a colour-managed browser with a calibrated display,
  Firefox most of all, that changed the colours a little on every send, so a
  picture that went back and forth turned greener or duller each time. Results
  take the exact path again. A picture that has already drifted stays that way:
  send the original from the Gallery again. If colours ever shift on a send
  again, the browser console now has a line that says "using the browser's own
  image decode"; please include it in a report.
- **ADetailer: match colors** (Settings > Generation, on by default). On SDXL a
  face that ADetailer repainted could come back darker and more saturated than
  the picture around it, a visible box, strongest with a VAE that changes
  colours itself. After each ADetailer pass the repainted area's colours and
  brightness are now matched to what was there before it is pasted back; the
  new detail is kept. Checked on a real GPU on an SDXL checkpoint with two VAEs:
  the box went from 4.4 levels darker to within half a level. It is not exact
  (saturation ends 2 to 5% under what was there), and it changes every ADetailer
  result a little, so it can be turned off. A picture made with it says
  `ADetailer color match: on` in its parameters.
  - What causes the box, measured: on SDXL any repaint of an existing picture at
    a low Denoise comes out a little darker and more saturated with samplers
    such as Euler and Euler a. DPM++ 2M SDE nearly avoids it, and the Karras
    scheduler halves it. Hires does this to the whole picture once and ADetailer
    to the face once more.
- **The LoRA list in the Generate panel can be resized** by its corner, like the
  prompt boxes.

## 0.9.17: A LoRA on one region, colour fix, freer Stage poses — 2026-11-11

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Colours no longer fade when you inpaint the same picture again and again.**
  The Canvas sent each picture to Generate as a JPEG, and everything outside the
  mask came back from that JPEG, so the untouched part of the picture lost a
  little colour on every round. Reds showed it first. The Canvas now sends a
  lossless picture. A picture that has already faded stays faded: start again
  from the original in the Gallery.
- **A LoRA can act on one region.** Each row in the Regions panel has **+ LoRA**
  (a list, each with its weight) and, once it has one, a **LoRA pass** slider. A
  `<lora:...>` tag typed into the region's prompt counts the same. After the
  picture is made, Hires included, the region is repainted with its own words and
  its LoRAs at that strength (0.55 to start), and Auto Detail runs after it. The
  rest of the picture stays as it was, apart from a narrow blend at the region's
  edge. This is for a character LoRA that should shape one figure and not the
  one beside it, for example on regions made from Stage figures. The main
  prompt's LoRAs still act on the pass. The picture's parameters list them as
  `Region LoRAs`. "One pass per region" doesn't need it: there each region's
  tags already act in its own pass.
- **A LoRA no longer carries over into the next picture's regions.** After a job
  with a LoRA that changes the text encoder (many character LoRAs do), the
  regions of the next job were read through that LoRA, so the same seed gave a
  different picture than before the LoRA was used. Fixed. A LoRA in the main
  prompt now also reaches the regions' own prompts, which it did not before, so
  a picture made with regions and such a LoRA can come out a little different.
- **Regions keep their name, their eye and their Denoise** when you switch
  document tabs or recover a document; all three used to be lost. Renaming a
  region works now: double-click its name, or use the pencil.
- **Document tabs sit at the top of the Canvas,** above the options bar.
- **Wildcards: weights, and "sometimes nothing".** In a choice group a number and
  two colons is a weight: `{3::red|blue}` picks red three times in four. A blank
  choice writes nothing, and takes its comma with it: `{3::|hat}` leaves the hat
  out three times in four. Weights work inside `{2$$a|b|c}` too. Until now
  `3::red` reached the prompt as text. One change to watch for: a stray blank,
  as in `{a|b|}`, is now a third choice. The Codex's Wildcards article has a
  Choices section. Added in a follow-up the same day: choice groups work when no wildcard folder is set. On a fresh install `{red|blue}` used to reach the model as typed, and the setting for it started switched off.
- **Stage: no pose is off limits.**
  - Dragging the hips moves the whole figure, up and down too. A figure can be
    raised off the floor, and it settles on the floor when it comes close.
  - A new pink dot on the head tips the whole figure about its hips, as far as
    lying down or upside down. Shift rolls it about its own length.
  - **Put on the floor** sets the current figure down. A pose preset keeps what
    the figure rests on, so Kneeling and Sitting no longer hang in the air.
  - Figures are independent. A drag on one figure's hips used to be taken by the
    camera, so every figure crossed the screen together.
  - Mirror keeps the way a turned figure faces.
  - **Pose from a picture** keeps a person who is lying or on all fours that way
    (anyone leaning more than 50 degrees), and sets the figure down on its skin,
    not its lowest joint.
  - Checked on a real GPU on Anima with the 3D figure: all-fours and lying poses
    are followed. Pose sticks on SDXL have not been run with these poses.
- **Workshop lists group by folder.** Its model, LoRA and VAE lists show the same
  folding folder headers as the Generate panel's Model list. What a merge or a
  bake does is unchanged. A list's filter now finds a folder by its name too, in the Generate panel's model lists as well.

## 0.9.16: ControlNet fix — 2026-11-09

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **ControlNet works on a fresh install.** Every ControlNet job, including a
  pose sent from Stage, failed with "ControlNet could not be loaded: No module
  named 'gradio'" on any install made since ControlNet arrived. Studio doesn't
  use Gradio, but part of the ControlNet code it borrows from Forge still asked
  for it. That code no longer needs it.
- **One press of Update brings any copy up to date.** A copy installed before
  0.9.13 used to stop at 0.9.13 on its first update and needed a second press
  to reach the newest version. Both release branches now carry each release.

## 0.9.15: Stage fixes, one name per picture — 2026-11-08

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **A picture keeps its saved name wherever it leaves Studio.** It used to come
  out as `file.png`, a bare number, `studio_…` or a random code, depending on
  where you dragged or saved it from. Dragging a result, Save, Save As and the
  Gallery now all use the saved file's name (`Studio-00012-<seed>.png`), including
  in apps that name a dropped picture themselves, like Discord or Firefox.
  - **Copy in the Gallery** (the button, or Ctrl+C on selected pictures) also puts
    the file itself on the Windows clipboard, the way Explorer's Copy does, so it
    pastes into an Explorer folder and uploads to Discord under its name. One
    copied picture still pastes as a picture into image editors. This only works
    when your browser runs on the same computer as Studio.
  - Canvas downloads and PSD exports use the document's name.
- **Stage:**
  - **Your Map choice stays put.** On Anima, picking Depth used to snap straight
    back to 3D figure.
  - **Depth works on Anima**, with the `anima-lllite-depth` model when you have it.
    Pose sticks aren't offered on Anima, because Anima's pose model doesn't follow
    them.
  - **Depth keeps more of the figure.** Its range is now set by the skin the camera
    actually sees, and its edges are no longer blended with the background. Before,
    the figure was squeezed into a narrow band of near-white, which read as a smooth
    white bodysuit.
  - **Pose sticks leave out the eyes, ears and nose the camera can't see**, as
    OpenPose does. A three-quarter view shows one ear, which tells the model which
    way the face turns. A new option under *Use in ControlNet* does the same for
    hidden hands and limbs (off by default).
  - With several figures, the nearer figure's sticks are drawn on top.
  - Stage's maps are sent as PNG, exactly as drawn, instead of lossy WebP.
  - **Pose from a picture finds the person first**, with Studio's bundled person
    detector, so a small or off-centre person in a large picture reads properly.
  - Regions made by Stage stay linked to their figures after you switch documents
    or Studio restores your work after a restart.
  - These Stage changes are checked with tests and in the browser, but not yet on
    real GPU runs.

## 0.9.14: Stage — 2026-11-08

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed;
Stage's two models download only if you ask for them.

- **New: Stage**, a tab (after Workshop) for posing 3D figures to guide
  ControlNet.
  - Up to four figures, each with its own colour. Drag a body part to swing it
    from its joint (Shift twists it), drag a hand or foot to bend the whole
    limb, or the hips to crouch or lean. Six preset poses, Mirror, Reset, and
    rotation rings for fine turning (off by default). Drag the ring on the
    floor to move a figure, and its knob to turn it.
  - A camera with a lens from 14 to 135 mm. The frame in the view is the
    picture, at the Generate size.
  - **Body types:** Adult, Teen, Child and Small child, plus Height. They are
    reshaped from an adult body model, so the 3D figure is an approximation of
    a child's build; say the age in the prompt too.
  - **Use it:** press Unit 1, 2 or 3 under *Use in ControlNet*, or set a unit's
    Source to **Stage**. The scene is drawn again each time you press Generate.
    On Anima the unit uses a shaded 3D figure with the `anima_3dpose` model (51
    MB; the unit offers **Get the 3D pose model**). On SD 1.5 and SDXL it draws
    pose sticks (OpenPose, works with Xinsir's union model) or depth. Depth also
    carries the mannequin's smooth surface, so it starts at weight 0.45.
    Preprocessor is locked to None.
  - **Make regions and masks** gives each figure a region in the Regions panel
    for its own prompt, which follows the figure each time you generate, plus
    masks for each figure's body, head and hands. A Region margin lets a region
    reach past the body for hair and loose clothes.
  - **Show as a guide on the Canvas** puts the figures faintly over the Canvas to
    draw over. It is only on screen, never in a picture or a file.
  - **Pose from a picture (opt-in):** reads one person's pose from a picture
    onto the selected figure. It needs Meta's SAM 3D Body model, a 2.8 GB
    download that starts only when you press **Get the pose-reading model**.
    The picture never leaves your computer. The figure stays upright, so someone
    lying down comes out standing.
  - The scene is remembered in your browser. It isn't saved with Workflows or
    the Gallery yet, and there are no props or floor yet. A kneeling or sitting
    figure needs the setting in the prompt (`sitting on a chair`).
  - Licences: the Anima 3D pose model is non-commercial, and SAM 3D Body is under
    Meta's SAM License. See **Licensing** in the Codex.
- **Fixed: two Anima ControlNet units broke the model.** After a job with two
  Anima units, Auto Detail, the next job and even a plain job failed with a
  TypeError until Studio was restarted. Both units now come off cleanly.

## 0.9.13: First public beta — 2026-11-05

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

This is Forge Studio's first public beta. Until now it was shared with a small
group of testers. Most of this release is wording and document names, plus these
changes in the app.

- **The Extensions tab is gone**, along with its group in Settings. Nothing could
  be installed there, so both were always empty. Studio doesn't run Forge or A1111
  extensions; the README lists what it doesn't support.
- **Anima 2.9B and 3.8B models are built whole.** Studio assumed every Anima model
  has 28 blocks, so a 40- or 52-block file would have lost the rest, with only a line
  in the console. It now counts the file's blocks. A LoRA made for a smaller Anima
  model follows Forge Neo's block tables, and one made for a larger model is refused
  with a console line.
  - No 2.9B or 3.8B model has been run yet.
  - Pictures from 28-block models are pixel-identical to before (checked on a real
    GPU: plain, with a LoRA, and with Hires and Auto Detail).
- **Skip works in Batch mode.** It used to cancel the whole batch while saying
  "Skipping to next image". It now abandons the pass it lands in, with no Hires or
  Auto Detail on it, and goes on to the next. Finished pictures are kept. In Queue
  mode it stops the job, as before, and the message now says which happened.
  - The base half of a batch using Hires Fix > Model still stops the job, and so does
    pressing Skip before the model has loaded.
- **Fixed: Upscale Canvas ignored adjustment layers.** A Brightness or Hue layer had
  no effect on the upscaled picture. It now upscales what the Canvas shows.
- **Fixed: a long model name pushed the Model box out of the panel**, in Deck under
  the next column. The name now cuts off with "…", in the VAE and Text Encoder boxes too.
- **Wildcards: drag files between folders, and zip export and import.** The tooltips
  promised these and they didn't work. Import adds only `.txt` files inside your
  wildcard folder. A file that already exists is kept, and the message says how many.
- **The Codex no longer describes GPU Weights and Auto-unload**, which aren't in
  Settings.
- **A new README**, for people who have not heard of Studio yet.
- **The console says "Forge Studio".** The address line is now
  `Forge Studio: http://...`, and the starting and stopping lines no longer say
  "internal alpha". The launcher accepts both the old and the new line.
- **The log file is now `logs/studio.log`.** The old `studio-internal-alpha.log`
  stays where it is and can be deleted. A support report reads the new file, or
  the old one if Studio has not started since the update.
- **A support report now shows Studio's version**, such as 0.9.13.
- **Documents renamed**, in `docs/studio`:
  - `FRIENDS_ALPHA_RELEASE_NOTES.md` is now `RELEASE_NOTES.md`
  - `FRIENDS_ALPHA_TESTER_GUIDE.md` is now `USER_GUIDE.md`
  - `TESTER_FEATURE_STATUS.md` is now `FEATURE_STATUS.md`
  - `internal-alpha/studio-config.template.json` is now
    `studio-config.template.json`
- **The feature status page is rewritten.** The release-check history is gone,
  and so are claims that no longer held, such as that real generation was
  untested. Testers and Moritz have installed from fresh clones and generated on
  real GPUs. The limits that are still true stay: Mac and Linux Docker have not
  been run end to end, and GPU choice has not been tested on two cards.
- **The install guides clone into `Forge-Studio`.** A clone under another folder
  name keeps working; there is no need to rename it.
- **Docker:** the image tag is now `forge-studio:docker`.
- The install command now uses the `main` branch. Copies already installed move to it the
  next time you press Check for Updates, with no download and no files changed. If you only
  update with `git pull`, press Check for Updates once: the old branch gets no more releases.

## 0.9.12: New LoRAs work without a restart — 2026-10-28

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Fixed: a LoRA added while Studio was open was skipped.** A LoRA downloaded
  into a model folder showed in the LoRA browser, but Generate left it out
  (the console said only `Failed to load LoRA`) until Studio was restarted.
  The picture came out as if the LoRA were not there; with a turbo LoRA at
  8 steps that looks badly broken. Studio now finds it at Generate.
- **A LoRA that fails to load says why.** The console line before
  `Failed to load LoRA` now says whether no file has that name (with the
  closest name Studio knows) or the file could not be read.
- **Fixed: Workshop called two Anima models incompatible** ("Key overlap: 0%")
  when they were saved with different key prefixes, for example one saved by
  ComfyUI. They now read as fully compatible. Merging with an Anima file saved
  with no prefix at all would have kept only model A's weights; it now merges.
- **The results under the Generate panel can be cleared and folded.** They now
  have a Session header. Its trash button clears the session (saved files on
  disk are kept; unsaved results are gone), as the session strip's does, and
  clicking the header folds the thumbnails. Result → Canvas and Save stay
  visible, and Studio remembers the folded state.

## 0.9.11: Model folders in the Model list — 2026-10-26

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **The Model list groups checkpoints by folder.** Models at the top of a
  model folder come first; each subfolder (Anima, Illustrious, ...) then gets
  its own header with a count. Click a header to fold or unfold that folder;
  Studio remembers which folders you folded. The folder holding the selected
  model always opens, and typing in the filter searches folded folders too.
  - Hires Fix > Model and the Refiner's list are grouped the same way.
  - A subfolder with the same name in two model folders is one group. In a
    whole Forge `models` folder, `Stable-diffusion` is left out, so
    `Stable-diffusion/Anima` shows as Anima, as in Forge.
  - The Checkpoint browser's folder filters use the same names.
- **Fixed: Studio could forget the model you last chose.** With Text Encoder
  on "None" or VAE on "Automatic", the usual case for a model that brings its
  own, the choice was not saved, so a start without a saved session could
  open on an older model.

## 0.9.10: The Refiner's own LoRAs — 2026-10-23

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **The Refiner can have its own LoRAs.** Refiner > LoRAs: *Same as main
  prompt* (the default, as before), *None*, or *Own list*, where you pick LoRAs
  and weights as for an Auto Detail slot. The Refiner's list replaces the main
  prompt's LoRAs for its steps, Hires and Auto Detail, as when each model in a
  two-sampler workflow has its own LoRA stack. Pictures record it as "Refiner
  LoRAs", Gallery info shows it, and reusing a picture's parameters brings it
  back.
  - How much the Refiner and its LoRAs can change depends on when it takes
    over. At step 45 of 60 the last 15 steps mostly refine detail; switching
    earlier, for example at step 30 or 15, gives it more of the picture.
- **On Anima, the Refiner reads the prompt with its own text adapter**, as its
  own model would. Before, its steps kept the main model's reading.
- **Fixed: a LoRA could stay on after a Refiner job.** A picture made without
  LoRAs right after a Refiner job whose prompt had one came out as if that LoRA
  were still applied.
- **The Refiner section is now under Model & VAE.** A panel layout you have
  customised keeps its own order.
- **Sampling no longer shows an empty box** under Steps, CFG and Denoise on
  Anima, FLUX and Klein, where Clip Skip does not apply.
- French now says "tu" everywhere.
- Pictures made without the Refiner are unchanged (checked on a real GPU,
  Anima).

## 0.9.9: Hires on another model, Refiner, faster upscaler option — 2026-10-22

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Hires Fix > Model.** The Hires pass and Auto Detail can run on a different
  model from the base pass, including one of another family (for example an
  Anima base finished by an SDXL model). The Hires model uses its own Text
  Encoder and VAE. The default is Same as base.
  - Switching models adds a few seconds per job: about 4–5 s between two
    Anima models and about 7 s to or from SDXL, on a 16 GB card. Only one
    model is on the GPU at a time, so VRAM use does not go up.
  - In a batch, all base passes run first, then one switch, then all Hires
    passes.
  - Across families, the base prompt's LoRA tags are left out of the Hires
    pass.
  - Text-to-image only.
- **Refiner.** A new Refiner section on the Generate panel. A second checkpoint
  of the same family takes over the sampling at the step you choose: "Switch
  at step" 45 with 60 Steps gives the main model 45 steps and the Refiner 15.
  The Refiner can have its own CFG. It works with Hires and Auto Detail, which
  then run on the Refiner.
  - A checkpoint of another family is refused before generating; use
    Hires Fix > Model for that.
  - Text-to-image only, .safetensors only, and not together with
    Hires Fix > Model.
  - The main model is put back after the job, and pictures made afterwards
    are unchanged.
- **Faster upscaler (half precision).** A new option in Settings > Performance
  & VRAM, off by default. It runs upscalers such as Remacri in half precision:
  the upscale took 2.6 s instead of 4.8 s on an RTX 5060 Ti. Fine detail in
  the final picture can differ slightly.
- **Gallery info** shows the Generation Time for every file format, and the
  Refiner, its switch step and the Hires model when a picture used them. CFG
  Scale shows again for a just-generated picture. Reusing a picture's
  parameters brings its Refiner back.
- **Pictures record `Version: Studio-0.9.9`** instead of Forge Neo's version.
  Older pictures keep what they say.
- **Codex > Models & VAE** says that the two starter models (Dominion and
  Animatox, by ToxicHost) are free, and links Moritz's models on Tensor.Art,
  which can be run there or bought for local use.

## 0.9.8: Starter model links — 2026-10-22

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **The first-run screen links to models.** If you pick "I'm starting
  fresh", the "Getting your first model" page shows two models to start
  with, plus links to Civitai and Hugging Face for more:
  - **Dominion**, an Illustrious model by ToxicHost
  - **Animatox**, an Anima model by ToxicHost

  The links open in your browser; Studio itself downloads nothing.
- **Codex > Models & VAE** links the same two models in its first step, in
  place of the earlier starter-model link.
- Generate no longer sends three ControlNet fields that nothing used. No job
  changes.

## 0.9.7: Template line fix — 2026-10-22

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **A picture's Template line no longer ends up in your prompts.**
  - When you generate with wildcards, Studio saves the prompt as you typed it
    in the picture's settings, on a line starting `Template:`.
  - Loading such a picture's settings put that line into the Negative prompt,
    or onto the end of the prompt when there was no negative. This happened
    when you dropped the picture on the canvas, or sent an unsaved picture to
    the canvas from the Gallery. The next Generate then used it.
  - Studio now reads the Template line as its own field, for pictures saved
    before this update too.
  - If a Negative prompt you loaded earlier still contains `Template: …`,
    delete that text once.

## 0.9.6: Colour picker, New theme fix — 2026-10-22

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **New theme no longer overwrites your custom theme.** After editing a
  custom theme, New theme followed by Save replaced that theme instead of
  adding one. New theme now always makes a new theme: it starts from the
  colours in use, named "My theme". Edit still changes the theme itself.
- **Studio's own colour picker.** The colour boxes in the custom theme
  editor and the mask colour in the Masks panel used to open the Windows
  colour dialog. They now open a small picker under the box, with:
  - a colour square, a hue bar and a hex field;
  - your 12 most recent colours.
  The theme preview and readability check update as you drag. Enter or a
  click elsewhere keeps the colour; Escape puts back the colour you started
  with.

## 0.9.5: Refreshed screens — 2026-10-22

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

Every screen now follows the refreshed Generate panel from 0.9.4. Nothing was
removed: each control is where it was or has moved to the place named below.

- **Workspace.**
  - The tool's name, its brush presets and its options sit in one bar across
    the top of the canvas.
  - The flame in the title bar takes your theme's accent colour.
  - Tabs have drawn icons, and Settings sits at the right end of the tab row.
  - Option values read as name, value and unit (for example "Size 20 px").
- **Settings.**
  - The search box heads the side menu.
  - The open category lists its sections under it and marks the one you are
    reading.
  - Each category has one heading. Descriptions are larger and easier to read.
  - Model folders: Browse and Add folder sit beside the path box, and each
    folder shows its counts as small labels.
- **Gallery.**
  - Folders, Rating and Tags are folding sections of one sidebar.
  - Sort is one control: Name / Folder / Newest. Click the active one again
    to reverse it.
  - Duplicates and Rescan have labels. A slider sets the thumbnail size, and
    Studio remembers it.
  - The actions for selected pictures (Explorer, Move, Rename, Tags, Convert,
    Strip metadata, Delete) are on a bar that appears at the bottom of the
    grid while pictures are selected.
  - The footer counts the pictures in view.
- **Codex.**
  - Categories fold like the Gallery sidebar and show how many entries they
    hold. A **Codex home** row returns to the start page.
  - Articles have a larger title, the shortcut and Show me in one row, and
    larger text. A footer points to Quick Reference.
  - **Under the Hood** now opens. Before, clicking it did nothing.
  - "Not in Studio Yet" no longer lists Batch, which came back in 0.9.4.
- **Tour.**
  - Each step names its tour, shows "Step n of N" with a progress bar and has
    a short title.
  - End tour is on the left; Back and Next are on the right. A pointer marks
    the highlighted area, and the rest of the screen is dimmed slightly. You
    can still click everything.
  - The step box always fits on screen, and the highlighted area is no longer
    hidden behind the Generate panel's buttons.
  - The first-picture checklist moved off the toolstrip into the corner of the
    canvas, with a progress bar and a **Hide** button.
  - Settings > Accessibility > Getting started has **Replay** buttons for the
    Gallery and Workshop tours. Before, they ran once and could not be seen
    again.
- **Workshop.**
  - Recipe and History are one switch at the top, with **Rescan models**
    beside them.
  - The active row has a coloured bar at its edge. Row options and delete are
    icon buttons.
  - **Add row** is right under the rows. The final composition is one bar
    with a legend.
  - LoRA and VAE bakes sit side by side; each LoRA is one line.
  - The output settings and **Begin merge** stay at the bottom. The button
    shows the number of steps, and it no longer drops the count when you
    change the language.
  - Inspector sections (Method, Compatibility, RAM estimate, each model) fold.
    The model details start closed.
  - A footer shows the model family, the merges, the LoRA bakes and the
    estimated peak memory.
- **Dialogs.**
  - Every yes/no question uses Studio's own dialog instead of the browser's.
    This covers deleting layouts, themes, workflows, wildcard files and
    history entries, closing tabs with unsaved work, cropping, removing all
    regions, ending the tour, the Civitai fetch, and the heatmap clean-up and
    move.
  - Dialogs have one look: the question as a title, Cancel first, the action
    last and named. Destructive actions are outlined in red, and Enter does
    not pick them.
  - The Gallery's Move dialog has a hint and a readable "Current" label. The
    first-run screen has the Studio wordmark and larger text.
- **Wildcards.**
  - The filter heads the sidebar, with New file and New folder under it.
    Files and folders have drawn icons.
  - The editor shows how to use the file in a prompt, for example
    `__colors__`.
  - Sort, Remove duplicates and Preview have labels. Autosave is a switch.
  - **Preview now picks an entry**, shows it and what it resolves to, and
    **Pick again** draws another. Before, it showed nothing.
  - A footer shows the file count, the entries and whether the file is saved.
- **Develop.**
  - The switch says On or Off. B/A is now **Compare**.
  - Presets are at the top.
  - The first section is now **Basic** (it was "Calibrate", next to a
    separate "Calibration"). Its three pickers share one row, and its sliders
    are grouped under White balance, Tone and Presence.
  - A section with changes shows a dot and "N changed". Changed values are
    shown in the accent colour.
  - A local adjustment shows Amount and the sliders you moved. **All
    sliders** shows the rest.
- All new text is in English, German, Spanish and French.

## 0.9.4: Batch mode, refreshed themes, your own themes — 2026-10-21

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Batch mode is back, as an option.** Settings > Generation > **Generate
  mode**: **Queue** (the default, as before: each Generate is one job) or
  **Batch**. In Batch mode, **Batch count** (1–16) and **Batch size** (1–8)
  appear under Seed, and one Generate makes count × size pictures.
  - **Batch size** works like Forge's: that many pictures in one sampling
    pass, each with its own seed. **Batch count** is how many passes run, one
    after another, with the seeds continuing.
  - With Regions, ControlNet, Klein reference images, Word Detail, Hires on
    an image edit, or outpaint refine, each pass makes one picture: batching
    those is not yet safe.
  - A bigger Batch size needs more video memory. If a pass runs out, Studio
    says so and names the Batch size and the free memory, instead of failing
    without a reason.
- **Themes, refreshed.** Every theme's hints, faint text and error colour now
  read clearly, and the label on Generate (and other accent buttons) is dark
  or light as the theme needs. Before, it was white on every theme, which was
  hard to read on Liam's orange and Neutral's blue.
  - **Liam is the default.** If you picked Studio before, you stay on Studio.
  - **Oliver has new colors**: warm charcoal with a clay accent, in place of
    the brown. If you used Oliver, you keep it.
  - **Cream Paper** is Studio's first light theme, with an olive accent. The
    canvas around your picture stays dark, so the light panels do not change
    how the picture looks.
  - ToxicHost's and Neon's gradients now also show on the active tab's
    underline and the selected layer.
- **Make your own theme.** Settings > Appearance & Layout > Theme > **New
  theme**: pick a background, text and accent colour, optionally a second
  accent for a gradient on Generate (still, slow drift or quick shift), and a
  colour for regions and masks. Studio works out the rest, keeps it readable,
  and shows a preview and a readability check. Themes are saved in Studio's
  settings, can be exported as a file to share, and imported. Colorblind modes
  still apply on top.
- **The Generate panel.**
  - **Generate, Live, Interrupt and Skip stay at the bottom of the panel**, with
    the job status beside them, so Generate never scrolls out of reach.
  - **Unload model** is now beside the Model box.
  - The seed buttons have drawn icons instead of emoji.
- **The fonts Studio was designed with now ship**: DM Sans for the interface,
  JetBrains Mono for numbers. Before, your system font was used.
- Gallery's delete confirmations are red again, and its star ratings and
  auto-sync dot follow the theme.

## 0.9.3: Model folders as one list, a new welcome — 2026-10-21

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Model folders are one list now.** Settings > General > Model folders no
  longer has a box per kind of model. Add any folders you like (one big
  folder, or LoRAs, checkpoints and the rest kept apart); Studio looks
  through every subfolder and sorts each file by what it is: checkpoint,
  text encoder, VAE, LoRA, ControlNet, embedding, upscaler or Auto Detail
  detector. Each folder's row says what was found ("Checkpoints 8 · LoRAs
  300"). Nothing in your folders is moved or changed.
  - **Your folders are kept.** The first time 0.9.3 starts, the folders you
    had set become list entries. The selected models stay selected.
  - **Unrecognized.** Older `.ckpt`, `.pt` and `.pth` files are never opened,
    so a name may be all Studio has. Files it cannot place are listed under
    a folder's **Unrecognized**, where you can say what each one is (and set
    it back to "Let Studio decide").
  - Picking a whole **Forge, A1111 or ComfyUI install** asks "Use its models
    folder?" instead of walking the whole install.
  - Your own Auto Detail detectors now sit beside the ones Studio ships,
    instead of replacing them.
  - Workshop saves a merge beside your checkpoints.
- **A new welcome screen** for a fresh install (an install that already has
  model folders never sees it). It asks about your models: add the folders
  they're in, or, starting fresh, read where models come from and let Studio
  make a models folder for you. Then **Show me around** (a short tour) or
  **Skip**: nothing is required. The old "How would you like to get
  started?" choice and the preferences card are gone; Studio's defaults
  apply, and after your first saved picture one note says where it went.
- **First-picture checklist.** With Show me around, a small checklist in the
  corner ticks itself off as you add a model folder, choose a model, write a
  prompt, press Generate and send the picture to the canvas. It replaces the
  beginner walkthrough, which hid parts of the window. Settings > Appearance
  & Layout > Accessibility > **Getting started** brings back the tour, the
  checklist or the welcome screen at any time.
- **Generate says what is missing** before it starts: no model chosen, or a
  model that needs a text encoder or a VAE that is not set. Empty LoRA,
  ControlNet, detector and wildcard lists say why they are empty.
- **Live fixes** from a code review: each open tab shows only its own Live
  frames; stopping and starting Live while a frame runs no longer shows the
  old canvas's frame; after Studio restarts under a page with Live on, Live
  picks up again instead of sitting on "generating"; a frame that never
  finishes is given up after 10 minutes; a failed submit no longer leaves
  the button on "generating". With Develop on in the GPU canvas preview,
  moving the cursor is cheaper again.

## 0.9.2: Live Painting — 2026-10-21

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Live Painting.** Click **▶ Live** next to Generate and paint: every time
  you lift the pen or mouse (or pause after changing the prompt), Studio
  repaints the canvas as img2img and shows the frame in the preview pane,
  without touching your layers. **Apply to Layer** puts the current frame on
  the canvas as a `[Live]` layer and re-rolls the seed. **■ Live** stops it,
  and so does pressing **Generate**, which then generates as usual.
  - **Strength** (0.05–1, default 0.3) sets how much each frame repaints; the
    seed stays the same between frames until you re-roll it.
  - The model, sampler, scheduler, CFG, size and Steps come from the Generate
    panel. At Strength 0.3 only about a third of the steps run.
  - While a frame is being made, further strokes wait and only the newest
    runs next; a frame is never cut short.
  - **Frames are never saved** and never reach the Gallery. Auto Detail is off
    while Live runs; Hires, regions and ControlNet are not used for frames.
  - On FLUX.2 Klein, Live paints in plain img2img mode (Generate keeps Klein's
    edit mode) and keeps the prompt encoded between frames.
  - Checked on a real GPU at 1024 × 1024 through the same routes the page
    uses: a frame about 3 s after a stroke on SDXL, 6 s on Anima, 2 s on
    FLUX.2 Klein after the first; nothing written to disk; a Generate after a
    Live session is byte-identical to the same Generate before it.
- **"Develop on" in the canvas toolbar.** Develop's settings belong to the
  document and change what you see, what Generate uses and what Live paints
  from. While a Develop slider is changing the picture, an accent-coloured
  **Develop on** chip sits next to the generation-mask status; click it to
  open Develop. (A slider left on in Develop could look like a broken brush.)
- **Help Center.** A Live Painting article; the first-use tips for Regions and
  Live are back; "Not in Studio Yet" no longer lists Live.

## 0.9.1: Regional prompting, smooth Develop — 2026-10-21

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Nothing new is installed.

- **Regional prompting.** The Regions section of the Generate panel now
  reaches the picture. Click **+** to add a region, click its row and paint
  where it applies, and give it its own prompt (and negative). The main
  prompt still covers the whole picture and goes in front of every region's
  prompt, so keep lighting and style there. Leave unpainted gaps between
  regions: they keep the scene one scene. There is no limit on the number of
  regions; each one adds sampling time (about 3.5 s on SDXL, 7.5 s on Anima,
  3 s on FLUX.2 Klein at 1024, on a 16 GB card).
  - **Method**, shown once there is a region. *Automatic* uses Attention
    Couple on SD 1.5 and SDXL models and masked prompts on every other
    model. *Attention Couple* (SD 1.5 and SDXL) steers each region's words to
    its area inside the model, in one pass; *Masked prompts* works on every
    model and blends one prediction per region.
  - **One pass per region** is the fourth method, for a picture already on
    the canvas: each region is repainted separately with its own prompt and
    its own Denoise (the row's slider becomes Denoise), and the results are
    put together; the parameters end "Regions: N, one pass each".
  - The slider on each row is the region's **Weight** (0.25–2).
  - A hidden region (the eye), or one without a prompt or paint, is not sent.
  - **Hires keeps the regions.** In **Auto Detail**, a face inside a region is
    fixed with that region's prompt when the slot has no prompt of its own.
  - Checked on a real GPU through the same path the page uses, on SDXL, Anima
    and FLUX.2 Klein: red-left/blue-right regions land on their side and
    swap when swapped; four regions that all say the same thing give nearly
    the picture that word gives in the main prompt (the guidance does not
    add up region by region, which would burn the picture); Hires at 1536 keeps the
    regions; one pass per region leaves the area outside the regions
    byte-identical.
- **Develop is smooth.** The sliders no longer jump and the picture keeps up:
  the adjustments render in the background (a worker) instead of on the
  page's own thread, once per change instead of two or three times. With
  Dehaze or Noise Reduction on, the picture is drawn at half size while you
  drag and sharpens a moment after you let go. Saved pictures are exactly as
  before (checked byte for byte). Also fixed: with Highlights/Shadows on, the
  shading could come from an older version of the picture after painting or
  generating.
- **Help Center.** Regional Prompting, Attention Couple and ControlNet have
  their articles back; "Not in Studio Yet" no longer lists them; the "Under
  the Hood" sections show again (they had stopped appearing).

## 0.9.0: ControlNet, a memory warning, crash recovery, licence notices — 2026-10-20

**Studio has its own version number now: 0.9.0.** Settings > About used to
say v4.17.0, the Studio Extension's number. Each update counts up from here
(0.9.1, 0.9.2 ...) until 1.0.

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. **The first start after
this update installs five small Python packages** (addict, ftfy, fvcore,
timm, yapf) that ControlNet's preprocessors use; it needs the internet once.
Pictures from the models you already use are unchanged: checked on a real
GPU against the previous update, five jobs (Anima, Anima with Hires, Auto
Detail, Outpaint with Refine, SDXL), all byte-identical.

- **ControlNet.** The Generate panel has a ControlNet section with three
  units, for SD 1.5, SDXL and Anima models. Each unit takes the canvas, the
  active layer or an uploaded picture, a preprocessor and a ControlNet model,
  with Weight, Start/End, Control mode, Resize mode, Resolution and which
  passes it applies to when Hires is on. Put your ControlNet models in a
  folder and choose it in Settings > Model folders > ControlNet. Union models
  (one model, many control types) pick their type from the preprocessor.
  - **Anima** uses Control-LLLite models (line art, depth, pose). For line
    art, give it black lines on white with the preprocessor set to None;
    for depth, use depth_anything_v2. Pose is weak on Anima: treat it as a
    hint.
  - **Preview map** shows what the preprocessor makes of your picture
    before you generate.
  - **FLUX.2 Klein has no ControlNet.** With a Klein model selected, "Use as
    Klein reference" adds a unit's map to Reference Images; then say in the
    prompt what to follow ("match the pose from image 2").
  - A preprocessor's own model is **downloaded the first time you use it**;
    the Generate button says "Downloading <file>…" while it does.
  - A few preprocessors are greyed out: the ones that need mediapipe or
    insightface (not installed), and Depth Anything V1, which downloads and
    runs code from the internet. Depth Anything V2 works.
- **A warning when memory runs low.** If your computer's RAM is nearly full
  (95 %) while a picture is being made, the console window says so once for
  that job, with what to do about it. Nothing is asked before Generate.
- **If Studio crashes, it comes back and says why.** When the engine stops
  unexpectedly in the middle of a job (for example when the computer runs
  out of memory), the launcher restarts it on the same address and the page
  tells you what happened: out of memory or the error code, and what was
  being made. Your canvas is untouched. It stops restarting after three
  crashes in ten minutes.
- **The Wildcards tab no longer disappears.** It could vanish until the page
  was reloaded, even with a working wildcard folder. It is always there
  now; without a folder it says to choose one in Settings > Dynamic Prompts.
  Gallery and Workshop could disappear the same way and now come back by
  themselves.
- **Inpainting after an Outpaint is a normal inpaint again.** Once a picture
  had been outpainted, every later inpaint on it (a face, a hand) was quietly
  made as another outpaint: the whole picture at about 1 megapixel, without
  your padding or Hires, so it came out softer. Only a re-roll of the
  outpaint itself is made that way now.
- **Dropdowns show what is selected.** After switching to a different kind
  of model, Text Encoder, VAE, Sampler and Scheduler could keep showing the
  previous choice, and picking the right one again did nothing. Fixed.
- **Progress you can believe.** The Generate button counts every pass from
  the start, Auto Detail included; before, a later pass kept the previous
  pass's last step (for example "29 / 11"). The console's progress bars
  redraw in place as normal bars instead of printing a new line of digits
  and # signs at every step, and two harmless warnings no longer print
  at every start.
- **How long it took.** Saved pictures note it in their parameters, as
  "Time taken: 2 min. 17.3 sec." (from the start of the job to the saved
  file, not counting time in the queue), and the Gallery's details show it.
- **Licence notices.** Studio is AGPL-3.0-or-later. A new NOTICE.md says
  what Studio adds to Forge Neo and where the source is, and the third-party
  notices now cover every component that ships.

## Klein reference images, MOSS-Image, Close all tabs — 2026-10-19

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Pictures from the models you
already use are unchanged: checked on a real GPU against the previous update,
five jobs (Anima, Anima with Hires, Auto Detail, Outpaint with Refine, SDXL),
all byte-identical.

- **FLUX.2 Klein: reference images.** With a Klein model selected, the
  Generate panel shows a Reference Images section. Add up to four pictures
  from a file, from a canvas layer, or by dragging them in (files, results or
  Gallery pictures), then name them in the prompt: "the character from image
  1 wearing the dress from image 2". In an image edit the canvas is image 1
  and the references follow it. "Max side" sets how large each reference is
  read (1024 by default; larger keeps more detail and costs more memory and
  time). Saved pictures note how many references they used; the reference
  pictures themselves are not stored, so add them again when you reuse one.
- **FLUX.2 Klein, ERNIE-Image: right size.** Pictures from these models came
  out at twice the size you asked for, and some image-edit sizes (for
  example 1024x1368) failed. Both are fixed.
- **No "ghost" after stopping a Klein edit.** Stopping a Klein image edit
  early could leave that picture behind, and the next Klein job would quietly
  use it as a reference. Every job now starts clean.
- **MOSS-Image.** The new OpenMOSS model (good at writing text in pictures)
  runs in Studio, using Comfy-Org's single files: the MOSS-Image model, the
  Qwen3.5 9B text encoder and the FLUX.2 VAE. It needs a large card (about
  11 GB while sampling).
- **Close all tabs.** Right-click a Canvas tab for Close other tabs and Close
  all tabs (or right-click the empty tab strip). Closing everything leaves one
  blank document, and if any of the tabs have unsaved changes, Studio asks
  once and says how many.

## Help Center, translations, raw prompts, fixes — 2026-10-18 (fourth update)

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Pictures are unchanged:
checked on a real GPU against the previous update, five jobs (Anima, Anima
with Hires, Auto Detail, Outpaint with Refine, SDXL), all byte-identical.

- **Help Center refreshed.** It describes what Studio does now: new articles
  for the Masks panel, masks from words, tones and colour, word heatmaps,
  Word Detail, Outpaint and Canvas Size, the canvas right-click menu, Smart
  Patch, Paint Mixer, Develop local adjustments, crash recovery, model setup,
  the Settings map and a "Not in Studio yet" list. Show Me has new
  walkthroughs, and its tutorial tabs now close when they finish.
- **German, Spanish and French.** The whole interface is translated: menus,
  dialogs, panels, tooltips, Settings, the Help Center and Show Me. These are
  first drafts; corrections from native speakers are welcome.
- **The raw prompt is saved.** When wildcards change your prompt, the picture
  keeps what you typed as well (a `Template:` line), in the file and in the
  Gallery, so sending it back with the raw prompt works. Pictures made before
  this update cannot get it back.
- **Gallery shows a just-made picture's real size.** It showed the size before
  Hires.
- **The tutorial and the welcome card are remembered** in Studio's own
  settings, not only in the browser, so they do not come back after a change
  of port or browser.
- If reading your upscaler folders ever fails, Studio keeps the list it had
  and stops retrying, instead of retrying at every menu refresh.
- Groundwork for a Mac version (Apple Silicon). Not supported yet: it is being
  tested.

## Settings kept between launches, upscaler folder, file names, Open in New Tab — 2026-10-18 (third update)

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again.

- **Studio keeps your settings between launches.** It used to start on a new
  port each time, and the browser keeps theme, layout, panel sizes, tool
  settings and tour progress per port, so every start looked like a first
  start. Studio now uses port 7865 every time (or the next free one if
  something else has 7865). Settings lost on earlier launches cannot be
  brought back. Choose them once more and they stay.
- **Upscaler folder** (Settings > Model folders): point Studio at the folder
  where you keep upscalers (ESRGAN, Remacri, 4x-UltraSharp and the like),
  for example Forge's `models/ESRGAN`, with Browse… and Save folders. You can
  add several folders. Studio's own bundled upscaler stays listed, and the
  Hires and Upscale menus update when you save.
- **File name** (Settings > Save folder): name new images with a pattern,
  for example `[date]_[model_name]_[number]`. The tokens are `[number]`
  `[seed]` `[date]` `[datetime]` `[model_name]` `[prompt_words]` `[steps]`
  `[cfg]` `[sampler]` `[width]` `[height]` `[mode]` and more, with a preview
  as you type. Leave it blank for the usual `Studio-[number]-[seed]`.
  Existing files are never overwritten.
- **Open in New Tab** on the Canvas right-click menu shows the picture in a
  browser tab without saving it.

## Whole graphics card, updater fix — 2026-10-18 (second update)

Update with `git pull --ff-only` in your Studio folder, then close Studio and
run Start-Studio.bat again. If Git answers "detected dubious ownership", run
the `git config --global --add safe.directory ...` line it prints, then pull
again. After this update the in-app updater handles that case itself.

- **Studio uses your whole graphics card.** It held itself to 14 GB of video
  memory, so on a 16 GB card it lost 2 GB, and on a 24 GB card 10 GB. Large
  pictures could then fail with "out of memory" where Forge Neo would have
  moved part of the model off the card and carried on. Studio now uses the
  card exactly as Forge Neo does. A `vram_ceiling_gib` left in an old
  configuration file is ignored. Pictures that worked before are unchanged.
- **Check for Updates works on a copy Git calls "dubious ownership"**, which
  is common when Studio was cloned onto a second drive. It used to say the
  copy "wasn't installed with Git". If Git cannot read the copy for another
  reason, the message now says what Git reported.

## Masks, word masks, new canvas tools, folder dialogs — 2026-10-18

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. **The first start after
this update downloads one more model file (MobileSAM, 41 MB) for word
masks.** The generation engine files, installer and requirements are
unchanged.

- **Browse opens your system's folder dialog.** Every folder setting (model
  folders, Save folder, Gallery folders, wildcards, heatmap data) has a
  Browse… button that opens Windows' own "Select Folder" window. Typing a
  path still works.
- **Masks panel** (inside Layers). Besides the Inpaint mask, a document can
  hold named masks: New, rename, show/hide, duplicate, invert, delete; Save
  selection as mask and Load as selection (Shift adds, Alt subtracts,
  Shift+Alt intersects). Masks are kept per tab and come back after a
  reload. The Inpaint mask stays a hard brush; named masks take Opacity and
  Hardness.
- **Masks from words.** Masks > From word… lists the words of the selected
  layer's picture (Studio pictures made with heatmap recording on). Pick one
  or more words, choose Object, Area/light or Everything else, adjust Grow
  and Feather, or step through an object's parts. The first time for a
  picture takes a few seconds on the CPU, with a progress bar.
- **Masks from tones or colour:** highlights, midtones, shadows or a colour
  range.
- **Inpaint with any mask.** The mask selected in the Masks panel is the one
  Generate inpaints with; a soft mask is cut at 40%. With Soft Inpainting
  on, a feathered mask's grey is used.
- **Develop local adjustments:** Exposure, Contrast, Highlights, Shadows,
  Whites, Blacks, Temperature, Tint, Saturation and Vibrance inside a named
  mask.
- **PSD:** named masks are saved as layer masks and come back when the PSD
  is opened in Studio.
- **Word Detail:** an Auto Detail slot (Model: Words…) that details the
  prompt words you name, using the picture's heatmap data. In a batch, only
  the first picture.
- **Canvas tools:** Outpaint (extend a side; about one normal generation's
  time even on large pictures, with an optional "Refine new area"), Canvas
  Size, Smart Patch (remove small things from their surroundings, no model),
  Paint Mixer (a Mix toggle on the Brush that picks up wet colour and mixes
  like paint: blue and yellow make green), Sharpen (in Blur) and Heal (in
  Clone). Fill has Tolerance, Contiguous and real opacity. Selections follow
  one rule in every tool, are undo steps, and are kept per tab and after a
  reload. Transform moves an ellipse or lasso selection's shape.
- **Saving:** the Save folder setting works (it did nothing before).
  Pictures are saved as `studio/<create|edit|upscaled>/<date>/Studio-NNNNN-<seed>`
  under the results folder, or in Forge Neo's layout. A folder outside
  Studio's trusted places falls back to the default and says so.
- **Workflows and saved layouts** save, load and delete (they failed
  before). **Embeddings** have their own folder setting.
- **Network model folders** (opt-in): Settings > Model folders > "Allow
  network model folders" lets a model folder live on another machine. An
  unreachable share shows as unreachable instead of freezing Studio.
- **Generation now matches Forge Neo in three places:** Anima's Hires pass
  uses the same shift as its base pass (it used 3.5 instead of 3.0); Auto
  Detail gives each region its own seed and keeps the detector's order, as
  ADetailer does, and `[SEP]`/`[PROMPT]` work in slot prompts; prompt
  comments are removed before generation; each model family uses its own
  shift. **Anima pictures with Hires, and Auto Detail results, will differ
  slightly from before.**
- **Heatmaps:** an "Only masked" inpaint's heatmap now sits inside the area
  that was inpainted.

Checked on a real GPU (2026-10-18, the previous build against this one on
the same prompts and seeds): plain Anima, SDXL and Outpaint with Refine are
byte-identical; Anima with Hires and Auto Detail change slightly, as
intended. Also checked on a GPU: Word Detail, Outpaint on a large picture,
heatmap recording on SDXL and on "Only masked" inpaints (byte-identical with
recording on and off).

## Word heatmaps, crash recovery, fixes — 2026-10-15

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Only Studio's own interface
and local server change; the generation engine files, launcher, installer,
requirements and models are unchanged.

- **Word heatmaps in the Gallery.** Every Anima or SDXL picture made from now
  on records where each word of its prompt landed. Open the picture in the
  Gallery: a **Words** section sits above Metadata.
  - Click a word to lay its heat map over the picture; click it again to
    clear it. Zoom and pan carry the overlay along.
  - The bar beside each word is its strength compared with the picture's
    typical word. Regions and adjectives read short by nature.
  - **Text used here** (Anima only) shows where the picture drew on the
    prompt at all.
  - Pictures made before this update have no Words section.
- **Settings > Heatmap data:** turn recording off (for big batches), see how
  much space it uses, move its folder (type the full path, then Move here),
  clean up leftovers, or open the folder. Recording costs about 0.3 seconds
  and 250-300 KB per picture. A picture's data is deleted when the Gallery
  trash is emptied.
- **The first start after this update upgrades the Gallery database.** Studio
  backs it up first, as `gallery.v1.<time>.bak` in the gallery folder.
- **Fixes:**
  - Copy image works on a picture you just generated (it failed with "Failed
    to fetch"). Copying text works when Studio is opened by a network address;
    copying an image there needs Studio opened at 127.0.0.1 or localhost, and
    Studio now says so.
  - Refresh in the LoRA and wildcard browsers shows files added since Studio
    started, and a new wildcard works in the next generation without a
    restart.
  - Dragging an image onto the canvas keeps your seed; its prompt and other
    settings are still used.
  - With Remember Last Session on, Studio reopens with your last session's
    model instead of an older choice, and the session no longer stops saving
    without telling you.
  - Crash recovery saves only what changed and uses less memory on large
    documents. Closing the last tab no longer risks the tab that takes its
    place, and a tab closed while it was being saved stays closed.

Checked on a real GPU for Anima: ten pictures byte-identical with heatmap
recording on and off, and the maps matched the research capture exactly.

## Prompt weights on Anima — 2026-10-12

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Only the Studio interface and
its local server change; the generation engine, launcher, installer,
requirements and models are unchanged.

- **Prompt weights now work on Anima models.** `(word:1.3)` makes a word count
  more and `(word:0.5)` less, and a weight now changes how strongly the word is
  used, not only how much of it is mixed in.
  - Brackets on their own no longer change the picture: `(word:1.0001)` gives
    almost exactly the image without brackets.
  - 1.6 often brings a missing object into the picture while keeping the scene;
    2.0 often reshapes the scene.
  - `(word:0)` silences a word, but it cannot remove something the rest of the
    prompt implies ("in a white dress" still draws a woman). Use the negative
    prompt or delete the word instead.
  - BREAK has no effect on Anima, which has no 75-token chunks to separate. The
    bar under the prompt says so.
- **Your earlier Anima images still reproduce.** Reusing the parameters of an
  Anima image whose prompt has weights or BREAK, made before this update or in
  another program, switches its weights to "Neo-compatible" (the previous
  behaviour). A note under the prompt shows it, and "Use Studio weights"
  switches back. A prompt without weights gives the same image either way.
- A prompt that uses prompt editing (`[a:b:N]`), `AND`, or a separate Hires
  prompt runs the previous behaviour for that image, and Studio tells you why.
- SDXL and the other model families are unchanged.

Checked on a real GPU: eight prompts without weights gave byte-identical images
to before, Neo-compatible gave byte-identical images to the previous version on
weighted and BREAK prompts, and weighted prompts matched the research images,
with no measurable speed cost.

## Develop fixes, smarter Auto Detail, GPU choice — 2026-10-10

Update from Settings > About > Check for Updates, or with `git pull --ff-only`,
then close Studio and run Start-Studio.bat again. Only the Studio interface and
its local server change; the generation engine, launcher, installer,
requirements and models are unchanged.

- **Develop (the edit tab) — fixed:**
  - Shadows lifts dark areas and keeps their colour (it used to wash them out to
    grey or white).
  - Blacks moves the black point gently and keeps colour (it used to crush or
    wash out the whole image).
  - Dehaze now removes haze (positive values used to add it), with no light
    rims around objects; -100 no longer replaces the picture with one colour.
  - Vignette darkens or lightens the corners softly instead of turning them
    black or white.
  - Calibration > Blue Saturation works above +33.
  - A minus sign can be typed in the number boxes (it used to turn into 0).
  Images you already edited in Develop will look different with these fixes.
- **Auto Detail while inpainting** skips faces your mask is not on. A face is
  detailed when the mask covers at least half of it, or at least half of the
  mask is on it — so masking one of two characters details only that one, and
  a small mask on an eye still details that face. Skipped faces show as
  `outside_mask=` in the console, and the job is faster.
- **Settings > Performance & VRAM > GPU** (only on machines with two or more
  graphics cards): choose which card Studio runs on. Takes effect at the next
  start.

The Develop fixes were measured with automated checks and a visual comparison;
the Auto Detail change was confirmed on a real inpaint. The GPU choice has only
been tested in code — please report how it behaves on a two-card machine.

## Workshop, saving and in-app updates — 2026-10-05

Update once by hand with `git pull --ff-only`, then close Studio and run
Start-Studio.bat again. From then on, Settings > About > Check for Updates can do
this for you. Only the Studio interface and its local server change; the
generation engine, launcher, installer, requirements and models are unchanged.

- **Workshop is available.** Merge two checkpoints with Weighted Sum, Add
  Difference or SLERP, optionally per block (with presets); bake LoRAs or a VAE
  into a checkpoint; chain several steps on one board; and look back through
  merges in History. The Inspector shows model info, whether two models can be
  merged, and a memory estimate. Results are saved into your first checkpoint
  folder and appear in the model lists straight away; an existing file is never
  overwritten. Merging needs free system RAM of roughly the larger model's size
  plus 2 GB. Experimental merge methods and Test Merge are not included.
- **Check for Updates works** for Git installations. It lists what is new and
  updates with one click (fast-forward only), then asks you to restart. It
  refuses, and says why, if Studio's own files have been edited.
- **Saving works:** Save, Save to Gallery and Canvas Export now write files, and
  Export EXR (Standard) is available from the output menu.
- **Model browsers:** the Checkpoint and LoRA browsers show previews, LoRA activation
  text and preferred weight, and can look a model up on Civitai.
- **Lexicon:** duplicate and move wildcard files, and search inside them.
- **Develop:** saved presets work.
- **Gallery and session strip:** opening an output in the Gallery finds it by
  content, and the session strip shows thumbnails.
- **Watermarks:** Settings > Watermark lists your watermark images (with an Open
  folder button) and stamps them on Export. The older "stamp every generated
  image" mode works too.
- **Generation metadata** now names the real checkpoint file.
- **Mask brush:** Shift+drag resizes it, as with the other brushes.

Workshop and the new routes have automated tests; a real merge was also checked
on real checkpoints. LoRA baking is proven on test files only, so please report
any LoRA that bakes wrongly. Keep backups of models you care about.

## Canvas painting update — 2026-09-30

Update with `git pull --ff-only`, then restart Studio. Only the Studio interface
and its local page server change; the generation engine, launcher, installer,
requirements and models are unchanged.

- A new painting engine (Brush V2) is now the default for the brush and eraser.
  Presets have their own materials: Pencil, Charcoal and Pastel lay strands that
  follow the paper's grain, Bristle Rake lays separate bristles, Scatter Dust
  scatters particles, and Airbrush builds while held still and shows the build
  as it happens. Flat tips turn cleanly through corners.
- Hard Ink, Fine Liner and Sketch Light were removed from the preset list:
  Basic Round covers the first two, and Pencil at a lower Density the third.
- The Flow control is gone: Opacity is the only strength setting, and saved
  tool settings are converted.
- Density is on the brush's context bar. Pencil starts at 70%; use 100% for a
  plain line.
- Settings > Canvas > Mouse press: a mouse paints at medium pressure by default,
  so paper grain shows. Switch it off for full pressure.
- Symmetry, Taper In and each preset's pressure, speed and tilt response work in
  the new engine. A mirrored calligraphy or chisel stroke is a true mirror image.
- Aliased brushes and Pixel Perfect, touch input, and Inpaint Mask or region
  painting still use the previous engine.
- Inpaint has a dedicated Mask tool with its own settings and history. Undo or
  redo pressed mid-stroke cancels only that stroke, and crash recovery waits
  until a held stroke ends.

The presets were reviewed with a mouse. Pen pressure and tilt have automated
checks only; there is no tablet certification yet. Keep backups of artwork.

## Git delivery cleanup — 2026-09-15

This branch now contains runtime source, installation helpers, user guides
and licenses. Project plans, agent instructions, Docker/deployment files, tests,
legacy WebUI entry points and release-build tools are removed from this branch.
The retained engine, Studio frontend, launchers, installers and requirements are
unchanged. Existing installations can receive this cleanup with `git pull --ff-only`.

Start-Studio.bat creates or repairs the local Python environment, verifies the
six auxiliary models, and opens Studio. Python 3.11–3.13 is accepted; use 3.13.
Existing settings are preserved. The launcher creates empty
models/Stable-diffusion, models/VAE and models/text_encoder folders; users supply
their own generation models and choose model directories in Settings.

The five Auto Detail detectors and Remacri are downloaded from studio-assets-v1
only when missing, with pinned size/hash verification. This cleanup does not
change that release or any generation, sampling or painting behavior.

See [installation](GIT_INSTALL.md), [user guide](USER_GUIDE.md) and
[feature status](FEATURE_STATUS.md). ControlNet, Live generation, Workshop and
regional inference came later, and updates were manual at this point.
