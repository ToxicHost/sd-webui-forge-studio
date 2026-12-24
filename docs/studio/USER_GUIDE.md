# Forge Studio user guide: backups, network and problem reports

Use [GIT_INSTALL.md](GIT_INSTALL.md) to install and update Studio on
Windows/NVIDIA. See [feature status](FEATURE_STATUS.md) for what works and what
doesn't.

## First checks

Add your model folders (the welcome screen asks on a fresh install; later in
Settings > Model folders), select a checkpoint and any required text
encoder/VAE, and generate one image. Then try Hires and Auto Detail separately.

Start-Studio.bat starts Studio with --fast-fp16. This can change fine detail at
the same seed; removing that option in Start-Studio.bat opts out.

## Manage the generation queue

Use the up and down arrows to change the order of waiting jobs. **Remove**
drops one waiting job. **Clear queued** drops all waiting jobs and lets the
current job finish. Studio releases the inputs for jobs you remove.

Use **Interrupt** to stop the current job. It may take a moment to reach
a safe stopping point. If the job finishes while Studio processes the
request, its picture stays available.

## Free video memory for another app

Turn on **Unload models when queue finishes** just above **Generate**.
Studio finishes the whole batch and any waiting jobs before it unloads
the models. Your selection stays in place, and you can still open your
finished pictures. The next generation takes longer to start while Studio
loads the models again.

The checkbox starts off. Studio remembers your choice. You can change it
while a job is running.

To unload just once, use **Unload model** beside the model selector or
**Settings > Performance & VRAM > Unload Model from VRAM**. If a job is
running, Studio waits for that job to finish. The next queued job can
load the model again.

## State and backups

Configuration and durable state are beside the clone in <clone-name>-data.
Default results and logs are also beside the clone; the installation guide gives
exact paths. Keep separate backups of important images and Canvas documents.
Recovered Canvas documents do not restore undo history. Browser-local settings
may reset if Studio has to use another port because its usual one is busy.

Use Ctrl+C in the console to stop Studio. Cancel a running job first where
possible. Back up settings/artwork before updating and review saved absolute paths
if you move an installation. Going back to an older version isn't supported.

## Network

Studio serves its pages to this computer only. It goes online only for:

- Civitai lookup in the Checkpoint and LoRA browsers (civitai.com), and Settings
  > About > Check for Updates (Git, to Studio's repository on GitHub), when you
  press them. For a copy downloaded with GitHub's Download ZIP on a PC without
  Git, the first check also downloads MinGit, Git for Windows' small build, from
  its GitHub releases, checked before it is kept;
- a ControlNet preprocessor's model, downloaded the first time you use that
  preprocessor;
- Get the 3D pose model in a ControlNet unit set to Stage (one file from
  huggingface.co, checked before it is kept), and Get the pose-reading model in
  Stage's Pose section (one 2.8 GB file from huggingface.co, checked before it
  is kept; the pictures you read poses from never leave this computer), when
  you press them.

Nothing updates automatically. Setup downloads dependencies.

## Problem reports

Send ToxicHost a message on the site where you found Studio.

A support report helps. From the clone directory:

```powershell
.\venv\Scripts\python.exe scripts\build_support_bundle.py --dry-run
.\venv\Scripts\python.exe scripts\build_support_bundle.py
```

The report is written locally and is not sent automatically. Inspect it before
sharing. Include the output of `git rev-parse HEAD`, steps to reproduce, model
family and relevant settings. Screenshots and logs can contain personal content.
