---
name: screenshot
description: Takes screenshots of a frontend change in the dev app with Playwright (logged in, desktop and phone, every state the change touches), reads them and reports what they show. Use to check a visual change, before opening a PR that changes frontend visuals, or when asked for a screenshot of a page.
argument-hint: "[app] [what to look at]"
allowed-tools: Read Write Bash(.claude/skills/screenshot/preview.sh *) Bash(uv run --no-project --with playwright python .claude/skills/screenshot/shoot.py *) Bash(git diff *) Bash(git rev-parse *) Bash(docker logs *)
---
<!-- Playwright for Python: https://playwright.dev/python/docs/screenshots -- decision: documentation/decisions.md "Screenshots with Playwright on the host" -->

# Screenshots of a frontend change

Playwright runs on the host (never in Docker), against a dev server of the current checkout. Shots go to the session scratchpad; nothing is committed or uploaded. Paths below are relative to the checkout's root (`git rev-parse --show-toplevel`): run the commands from there.

## 1. What to shoot
- The app: from the arguments, else from the diff (`git diff --name-only origin/main...HEAD` and uncommitted changes: `frontend/projects/<app>/`). A change to `projects/shared` touches every app: shoot the ones whose screens use it.
- The states the change touches, from the diff and the issue: before/after an action, open/closed, empty, long text, error, and always **desktop and phone** (390 px; 320 px when the layout is tight). Dark mode when colours or surfaces changed.
- The page needs data. Read it from the API with the same login, or pick a page that already has some; say when the dev account has nothing to show (empty states then are the shot).

## 2. Server
`.claude/skills/screenshot/preview.sh start <app>` prints the base URL:
- the running stack's port when the stack runs from this checkout with `HOT=<app>`;
- otherwise a preview `ng serve` of this checkout (worktree included) on the app's port + 10, `/api` to the running backend. It takes a minute or two to compile.

Exit 2: the dev stack isn't running; ask the user to run `make up HOT=<app>`. Exit 3: compile error (shown), fix it first.

## 3. Steps script
Write `<scratchpad>/screenshot/steps.py`, a plain script; `shoot.py` defines `page` (logged in, 1440×900), `base`, `shot(name)`, `settle(ms)`, `desktop()`, `phone(width=390)`, `dark()`, `light()` (see its docstring). Example:

```python
page.goto(f"{base}/sets/DLR")
settle(1000)
shot("sale-off")
page.get_by_role("button", name="À mettre en vente").click()
settle()
shot("sale-on")
phone()
shot("phone")
```

Locate by role and text, or by the classes in the component's template. Name each shot after its state.

## 4. Shoot
```
uv run --no-project --with playwright python .claude/skills/screenshot/shoot.py --base <url> --out <scratchpad>/screenshot/<run> <scratchpad>/screenshot/steps.py
```
Use a new `<run>` folder each time. It prints each PNG's path, then any browser console error.
- Exit 2: login refused. Ask the user for the dev account, passed as `SCREENSHOT_EMAIL` / `SCREENSHOT_PASSWORD`. Never read `.env`.
- Exit 3: Chromium missing or can't start. Give the user the commands it prints (the `sudo apt-get` line runs as `! <command>`).
- A Playwright error in the steps (locator timeout…): fix the step and run again.

## 5. Look and report
- Read every PNG. Check what the change promised (nothing jumps, nothing overflows at 320 px, contrast in dark mode, the states of `css-html.md` "Render quality"), and anything that looks broken.
- Report in chat: one line per shot (what state, what it shows, what's wrong if anything), then the folder's full path. Fix what's wrong on the branch and shoot again.
- Browser console errors: report them.

## 6. Clean up
`.claude/skills/screenshot/preview.sh stop <app>` once done, unless the user wants to look at it (then give the URL and the stop command).
