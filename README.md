# Forge Studio

Forge Studio is a local image-generation app for Windows and NVIDIA GPUs. It
runs on your own computer, on its own modified build of the Forge Neo engine,
and puts generation, a painting Canvas, a Gallery and model tools in one
window. You don't need Forge or another web UI installed.

**Version 1.0.** See [what works and what doesn't](docs/studio/FEATURE_STATUS.md).

**[Download Forge-Studio-Setup.exe](https://github.com/ToxicHost/sd-webui-forge-studio/releases/latest/download/Forge-Studio-Setup.exe)**
(Windows, NVIDIA) · [Other ways to install](#install) · [Full tour](#whats-in-it)

## What sets it apart

<img src="docs/studio/images/gallery-words.webp" alt="Gallery detail view: a picture beside its Words panel, which lists the prompt's words with strength bars" align="right" width="480">

- **Word heatmaps.** Anima and SDXL pictures keep a record of where each prompt
  word landed, in a small file per picture. In the Gallery, click a word to see
  it on the picture. On by default; pictures are byte-identical with it on or
  off.
- **Masks and detail from prompt words.** Pick a word and Studio makes a mask
  from it: an object with a crisp edge, a soft area such as sky or glow, or
  everything else. A Word Detail slot in Auto Detail repaints where a word
  landed, for things a face detector can't find.
- **Stage: pose 3D figures for ControlNet.** Pose up to four figures in 3D, by
  dragging, from a preset or from a picture, and frame them with a camera. The
  scene becomes the ControlNet guide when you press Generate, and each figure can
  get its own region prompt.
- **Regional prompting on any model.** Any number of regions. Attention Couple on
  SD 1.5 and SDXL, masked prompts on the rest. Hires keeps the regions, and Auto
  Detail fixes a face with its region's prompt. Checked on SDXL, Anima and
  FLUX.2 Klein.
- **A Refiner that works with Hires and Auto Detail** (text-to-image). A
  same-family model takes over at a step you choose, with its own LoRAs, and
  Hires and Auto Detail then run on it.
- **Outpaint from the Canvas.** Choose how far to extend each side. Studio fills
  the new space from the picture's edge on its own layer, repaints an overlap so
  the join is seamless, and can add a second pass over the new area at full
  detail.
- **Live Painting.** The model repaints your canvas after each stroke, into a
  preview pane, so your painting stays untouched until you apply a frame as a
  layer.
- **Anima prompt weights that change attention.** A weight like `(word:1.6)`
  changes how hard the model attends to that word, and brackets alone don't
  change the picture.

## What's in it

### Generate

- Text-to-image and image-to-image, Hires, inpainting, and a queue or Batch mode.
- **Unload models when queue finishes** frees video memory for other apps
  after the last picture. Turn it on just above **Generate**. Leave it off
  to keep models ready for the next job.
- **Hires Fix > Model** (text-to-image) runs the Hires pass and Auto Detail on
  another model with its own Text Encoder and VAE, including one of another
  family: an Anima base finished by SDXL, for example.
- **Auto Detail:** three slots, with detectors for faces, hands and people, each
  with its own prompt and LoRAs. While inpainting, faces your mask isn't on are
  left alone.
- **ControlNet:** three units for SD 1.5, SDXL and Anima (Control-LLLite), with
  Forge's preprocessors. Their models download the first time you use them. A
  unit can also take its picture from Stage.
- **FLUX.2 Klein reference images**, which can also take a ControlNet map.
- **Regions:** besides the methods above, One pass per region repaints each
  region of a canvas picture separately. A region can carry its own LoRAs,
  applied in a repaint of that region after the picture is made, so a character
  LoRA shapes one figure and not the one beside it.
- **Extra samplers and scheduler:** BFS (Bandwise Flow), BFS Heun and Beta 57.
- **Upscaling:** an Upscale panel, and a faster half-precision option (off by
  default; fine detail can differ slightly).
- Tag and word autocomplete in the prompt box.
- A console warning when RAM runs short, and a restart if Studio stops
  unexpectedly, with the page saying why.

### Stage

- Up to four posable figures in a 3D scene, with a camera and lens. The frame in
  the view is the picture, at the Generate size.
- Pose by dragging: a body part swings from its joint, hand and foot handles bend
  the whole limb, a hip handle crouches or leans. Six preset poses, Mirror, and
  rings for fine turning.
- **Body types:** Adult, Teen, Child and Small child, plus a Height slider.
- **What ControlNet gets:** a shaded 3D figure or depth on Anima, pose sticks
  (OpenPose) or depth on SD 1.5 and SDXL. The Anima model is a 51 MB download you
  start with **Get the 3D pose model**.
- **Regions and masks per figure:** each figure gets a region for its own prompt,
  which follows it, and masks for its body, head and hands.
- **Drawing guide:** the figures shown faintly over the Canvas to draw over,
  never added to the picture.
- **Pose from a picture (opt-in):** read one person's pose from a picture onto a
  figure. It needs a 2.8 GB model that downloads only when you press **Get the
  pose-reading model**. The picture never leaves your computer.

### Canvas

![The Canvas with its tool bar, document tabs and the Generate panel](docs/studio/images/canvas.png)

- **20 tools:** brush, eraser, inpaint mask, fill, gradient, shape, text, smudge,
  blur, dodge, clone, liquify, pixelate, four selection tools, eyedropper, crop
  and transform. The text tool uses the fonts installed on your PC.
- **Brushes:** presets from Basic Round to Pencil, Ink Wash, Charcoal, Pastel and
  Bristle Rake, with paper grain and pen pressure; symmetry painting (including
  radial); Mix, which carries wet colour along the stroke so that blue and yellow
  make green.
- **Masks:** named masks in a Masks panel, made by painting or from prompt words,
  tones or a colour range. Use them for inpainting and Develop.
- **Without a model:** Smart Patch, Patch and Heal remove small things.
- **Layers and documents:** layers with blend modes, document tabs, Canvas Size,
  per-tool settings memory, and crash recovery that saves only what changed.
- **Files:** open and save PSD with layers and masks, Export EXR (from the 8-bit
  picture), and watermark stamping on export.

### Gallery

Built on Moritz's TrackImage. It browses the folders you link.

- Search across file names, character tags and embedded metadata (prompt, models,
  LoRAs).
- Ratings, a folder tree, and each picture's settings and word heatmaps.
- Find duplicates by how alike pictures look, with a similarity threshold.
- Bulk rename, move and delete, all undoable.

### Develop

![The Develop tab with its presets, tone sliders and local adjustments](docs/studio/images/develop.png)

- Photo-style white balance, tone and colour, HSL, colour grading, tone curve and
  detail, with before/after.
- Local adjustments through a named mask, including one made from a prompt word.
- Saved presets. Sliders render in a background worker, so dragging doesn't
  hold up the page.

### Workshop

- Weighted Sum, Add Difference and SLERP merges, with block weights.
- LoRA and VAE baking, multi-step chains, a searchable History and a basic
  Inspector.
- Anima files saved with different key prefixes merge as compatible.

### Everything else

- **Model folders:** add any number. Every subfolder is scanned and each file
  sorted by what it actually is. The Model lists group checkpoints by subfolder,
  and each folder folds.
- **LoRA and Checkpoint browsers** with previews, activation text and Civitai
  lookup when you ask for it.
- **Wildcards** with a built-in editor, a preview that resolves an entry,
  drag-to-move between folders, and zip export and import.
- **Layouts:** Classic or Deck, and a Customize mode to rearrange the panels.
- **Workflows:** named sets of settings to apply again later.
- Seven themes plus your own; English, German, Spanish and French.
- The **Codex**, a built-in guide, and interactive tours.

### Models

Studio works with SD 1.5, SDXL (including Illustrious and Pony), Anima and
FLUX.2 Klein models. The real-GPU checks so far were mostly on Anima and SDXL,
some on FLUX.2 Klein; SD 1.5 has had the least. The engine underneath has code
for other families, such as Chroma, Qwen-Image, Z-Image and Wan. They haven't been
checked in Studio.

## Not supported

Studio has its own interface and its own build of the Forge Neo engine, so these
aren't available:

- Forge and A1111 extensions.
- X/Y/Z Plot and other scripts, such as Prompt Matrix, Loopback and prompts from
  a file.
- The public `/sdapi` API.
- Img2img resize modes, and img2img batch from a folder.
- Styles.
- Face restoration (GFPGAN, CodeFormer).
- Video generation.

## What you need

- Windows 10 or 11 with an NVIDIA GPU and a current driver.
- About 10 GB of free space for setup, plus room for your models.
- At least one model (a checkpoint). Studio doesn't download one for you.
  The first-run screen links two free ones to start with, and Civitai and
  Hugging Face have many more.

## Install

### With the installer (easiest)

Download
[Forge-Studio-Setup.exe](https://github.com/ToxicHost/sd-webui-forge-studio/releases/latest/download/Forge-Studio-Setup.exe)
and run it. It needs no admin rights and installs everything for your account:

- Python 3.13, if you don't have Python 3.11 to 3.13 already;
- Studio, with its own copy of Git for updates;
- Studio's Python packages (about 3 GB, Torch included) and its seven helper
  models. This takes 10 to 20 minutes, depending on your connection.

Then Studio opens in your browser and asks where your models are. Start it
later from **Forge Studio** in the Start menu or on your desktop.

Windows may say "Windows protected your PC", because the installer isn't
signed. Click **More info**, then **Run anyway**. Uninstalling (Windows
Settings > Apps) removes the shortcuts and leaves Studio's folders, with your
settings and pictures, for you to delete if you want.

**What the installer downloads, and from where:**

| What | From | Checked |
|---|---|---|
| Python 3.13.17, only if you don't have 3.11 to 3.13 | python.org | Pinned SHA-256 |
| MinGit 2.56.1, Studio's own copy of Git | github.com (Git for Windows' releases) | Pinned SHA-256 |
| Studio itself | github.com (this repository) | Git checks every file against the commit |
| Python packages | pypi.org | Pinned versions from `requirements.txt` |
| Torch 2.11.0 with CUDA | download.pytorch.org | Pinned version |
| Seven helper models (173 MB) | github.com (this repository's `studio-assets-v1` release) | Pinned SHA-256 each |

A ZIP or Git install makes the same downloads on its first start, except
Python and Git, which you install yourself.

### As a ZIP (no Git, no commands)

1. Install [Python 3.13](https://www.python.org/downloads/release/python-31317/) (64-bit) with the
   installer's default options.
2. On this page, click the green **Code** button, then **Download ZIP**.
3. Before you open it, right-click the ZIP, choose **Properties**, tick
   **Unblock** and click **OK**. Otherwise Windows warns about every file in it.
4. Extract it to a short folder path, such as `C:\Forge-Studio`. Rename the
   folder now if you want another name: Studio keeps your settings in a folder
   beside it with the same name plus `-data`.
5. Double-click `Start-Studio.bat` in that folder.

The first start takes a while: it sets up Python and downloads Torch (about
3 GB) and seven small helper models (Auto Detail detectors, a mask model and
an upscaler; 173 MB, each checked against a known hash). Then Studio opens in
your browser and asks where your models are. After that, double-click
`Start-Studio.bat` to start Studio.

A ZIP copy updates like any other (see [Updating](#updating)). The first time
you check, Studio turns the folder into an updatable copy, and downloads a
small copy of Git (about 40 MB) into it if your PC has none.

### With Git (command line)

You need [Git for Windows](https://git-scm.com/download/win) and
[Python 3.13](https://www.python.org/downloads/release/python-31317/) (64-bit). Open PowerShell in
the folder where you want Studio, then run:

```powershell
git clone --depth 1 --branch main https://github.com/ToxicHost/sd-webui-forge-studio.git Forge-Studio
cd Forge-Studio
.\Start-Studio.bat
```

The first start takes a while, the same as for a ZIP copy above. After that,
run `Start-Studio.bat` to start Studio.

More detail, including where your settings and pictures are kept:
[installation guide](docs/studio/GIT_INSTALL.md).

## Updating

However you installed Studio, open **Settings > About > Check for Updates**
and press **Update Now** when there is one, then close Studio and start it
again. If you changed one of Studio's own files and the update changes it too,
Studio asks whether to replace it (your copy is backed up first) or keep
yours. Nothing updates on its own. With Git you can also run
`git pull --ff-only` in the Studio folder.

## Privacy

Studio runs on your computer and serves its pages only to your computer. No
telemetry or analytics. Setup's downloads are listed under
[With the installer](#with-the-installer-easiest). After setup, Studio goes
online only for:

- Civitai lookup in the model browsers and Check for Updates, when you press
  them (for a ZIP copy on a PC without Git, the first check also downloads
  Git from Git for Windows' GitHub releases, checked against a known hash);
- a ControlNet preprocessor's model, downloaded the first time you use that
  preprocessor (the Generate button says so while it does);
- Stage's two models, each only when you press its button: **Get the 3D pose
  model** in a ControlNet unit set to Stage (51 MB) and **Get the pose-reading
  model** in Stage's Pose section (2.8 GB). Both come from huggingface.co and are
  checked before they are kept.

## Other platforms

- **Mac (Apple Silicon):** [Mac install guide](docs/studio/MAC_INSTALL.md).
  Not yet tested on a real Mac.
- **Linux (NVIDIA):** experimental; one user runs it on an RTX 3090. See
  [Linux with an NVIDIA card](#linux-with-an-nvidia-card) below.
- **Linux (AMD):** experimental; runs on an RX 9060 XT. See
  [Linux with an AMD card](#linux-with-an-amd-card) below.
- **Windows (AMD):** experimental, not yet run on a real card. See
  [Windows with an AMD card](#windows-with-an-amd-card) below.
- Intel GPUs aren't supported yet.

### Windows with an AMD card

Install as usual, with the installer or `Start-Studio.bat`. When the PC has an
AMD graphics card and no NVIDIA one, Studio installs AMD's ROCm build of
PyTorch instead of the NVIDIA one. It's about 1.7 GB to download, and setup
says what it found before it starts. It needs:

- a card AMD publishes PyTorch kernels for: the Radeon RX 6000, 7000 and 9000
  series, and Ryzen processors with Radeon graphics (setup refuses others
  with a message);
- the newest **AMD Software: Adrenalin Edition** driver.

If setup says ROCm can't see your card, update the driver, restart the PC and
run Studio again.

### Linux with an NVIDIA card

You don't need Docker. You need:

- NVIDIA driver 580 or newer (`nvidia-smi` shows yours);
- Python 3.13, 3.12 or 3.11 with its venv package (on Ubuntu or Debian,
  `sudo apt install python3.12-venv`), and Git.

Then:

```sh
git clone --depth 1 --branch main https://github.com/ToxicHost/sd-webui-forge-studio.git ~/Forge-Studio
cd ~/Forge-Studio
sh start-studio.sh
```

The first start downloads several GB. When it's done, Studio opens in your
browser. After that, run `sh start-studio.sh` to start Studio.

There is also a [Docker setup](packaging/docker/README.md), not yet tested end
to end. It needs the NVIDIA Container Toolkit as well as the driver. Without it,
Docker says `could not select device driver "nvidia"`, even when `nvidia-smi`
works.

### Linux with an AMD card

Studio installs PyTorch's ROCm build when the computer has an AMD graphics card
and no NVIDIA one. You need:

- the `amdgpu` driver, which current Linux kernels include, and access to it:

  ```sh
  sudo usermod -aG render,video "$USER"
  ```

  Then log out and back in.
- Python 3.13, 3.12 or 3.11 with its venv package (on Ubuntu or Debian,
  `sudo apt install python3.12-venv`), and Git.

Then:

```sh
git clone --depth 1 --branch main https://github.com/ToxicHost/sd-webui-forge-studio.git ~/Forge-Studio
cd ~/Forge-Studio
sh start-studio.sh
```

Before it downloads anything, the first start says which graphics card it found
and which PyTorch build it is installing. PyTorch's ROCm build alone is about
6.5 GB to download and 15 GB on disk, so leave about 25 GB free. When it's done,
Studio opens in your browser. In
**Settings**, choose the folders that hold your checkpoints, text encoders and
VAEs (Studio creates empty `models/Stable-diffusion`, `models/VAE` and
`models/text_encoder` folders you can use).

If generation says no GPU was found, the message names the cause. The support
report is `venv/bin/python scripts/build_support_bundle.py`.

## Problems and feedback

Send ToxicHost a message on the site where you found Studio.

When you report a problem, a support report helps. It's written to your
computer for you to look at first, and never sent anywhere automatically:

```powershell
.\venv\Scripts\python.exe scripts\build_support_bundle.py
```

The [user guide](docs/studio/USER_GUIDE.md) has more on backups and reports.

## Credits and licence

Forge Studio is made by ToxicHost and Moritz. It began as an extension for Forge
Neo. The Gallery is built on Moritz's TrackImage. Studio runs on a modified
version of [Forge Neo](https://github.com/Haoming02/sd-webui-forge-classic/tree/neo),
and includes other open-source work listed in the
[credits](docs/studio/THIRD_PARTY_NOTICES.md) and
[model notes](docs/studio/BUNDLED_MODEL_ASSETS.md).

Licensed under the [AGPL-3.0-or-later](LICENSE). See the [notice](NOTICE.md).

- [Release notes](docs/studio/RELEASE_NOTES.md)
- [Dependency notes](docs/studio/DEPENDENCY_NOTES.md)
