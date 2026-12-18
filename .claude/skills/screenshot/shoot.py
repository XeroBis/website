"""Screenshots of a dev app, logged in, for the screenshot skill (SKILL.md).

    uv run --no-project --with playwright python shoot.py \\
        --base http://localhost:4602 --out <scratchpad>/shots <steps.py>

<steps.py> is a plain script run with these names already defined:

    page              a Playwright page, logged in, 1440x900, the account's theme
    shot(name)        saves <out>/NN-name.png (NN counts up) and returns its path
    desktop()         1440x900 viewport
    phone(width=390)  width x 844 viewport (320 for the narrowest check)
    dark() / light()  forces the theme on the open page (lost on navigation)
    settle(ms=500)    waits for the network to go idle, then ms more
    base              the base URL, for page.goto(f"{base}/sets/DLR")

The dev account comes from SCREENSHOT_EMAIL / SCREENSHOT_PASSWORD, by default
the compose defaults that `make seed-user` creates.
"""

import argparse
import os
import runpy
import sys
from pathlib import Path

from playwright.sync_api import Error, sync_playwright

DESKTOP = {"width": 1440, "height": 900}
FIX_BROWSER = (
    "Chromium can't start on this machine. Install it once with:\n"
    "  uv run --no-project --with playwright python -m playwright install chromium\n"
    "and its system libraries (needs sudo) with:\n"
    "  sudo apt-get install -y libnss3 libnspr4 libasound2t64"
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", required=True, help="app base URL, from preview.sh")
    parser.add_argument("--out", required=True, help="folder for the PNG files")
    parser.add_argument("steps", help="script of the steps to shoot")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Error as exc:
            print(f"{FIX_BROWSER}\n\n{exc}", file=sys.stderr)
            return 3
        context = browser.new_context(viewport=DESKTOP)
        login = context.request.post(
            f"{args.base}/api/auth/login",
            data={
                "email": os.environ.get("SCREENSHOT_EMAIL", "admin@example.com"),
                "password": os.environ.get("SCREENSHOT_PASSWORD", "admin-password"),
            },
        )
        if not login.ok:
            print(
                f"Login failed (HTTP {login.status}). Run 'make seed-user', or set "
                "SCREENSHOT_EMAIL and SCREENSHOT_PASSWORD to the dev account.",
                file=sys.stderr,
            )
            return 2
        page = context.new_page()
        errors: list[str] = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.on(
            "console",
            lambda msg: errors.append(msg.text) if msg.type == "error" else None,
        )
        count = 0

        def shot(name: str, full_page: bool = False) -> str:
            nonlocal count
            count += 1
            path = out / f"{count:02d}-{name}.png"
            page.screenshot(path=path, full_page=full_page)
            print(path)
            return str(path)

        def settle(ms: int = 500) -> None:
            page.wait_for_load_state("networkidle")
            page.wait_for_timeout(ms)

        def set_theme(theme: str) -> None:
            page.evaluate(
                "theme => document.documentElement.setAttribute('data-theme', theme)",
                theme,
            )
            page.wait_for_timeout(200)

        runpy.run_path(
            args.steps,
            init_globals={
                "page": page,
                "shot": shot,
                "settle": settle,
                "desktop": lambda: page.set_viewport_size(DESKTOP),
                "phone": lambda width=390: page.set_viewport_size(
                    {"width": width, "height": 844}
                ),
                "dark": lambda: set_theme("dark"),
                "light": lambda: set_theme("light"),
                "base": args.base,
            },
        )
        browser.close()

    if errors:
        print("\nBrowser errors:", file=sys.stderr)
        for error in errors:
            print(f"  {error}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
