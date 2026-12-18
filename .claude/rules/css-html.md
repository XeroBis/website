---
paths:
  - "frontend/projects/**/*.scss"
  - "frontend/projects/**/*.css"
  - "frontend/projects/**/*.html"
---
<!-- Sources: https://code.claude.com/docs/en/memory#path-specific-rules
     MDN: https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Responsive_Design ,
       https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Containment/Container_queries ,
       https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/Accessibility
     WCAG 2.2: https://www.w3.org/WAI/WCAG22/quickref/ ; CLS: https://web.dev/articles/cls -->

# HTML, CSS and accessibility rules

## Theme and tokens
- Each app has its own look, defined once in `projects/<app>/src/styles.scss`: custom properties on `:root` (`--color-*`, spacing, radius, fonts) and a dark variant following the shared theme switch. Component styles use those variables: **no hard-coded colour** in a component.
- The `--ab-*` variables at the end of each `styles.scss` are the contract read by `@shared` components (header…). A new `@shared` component reads `--ab-*` variables, never an app's own names.
- A new token is added to the app's `styles.scss` (both light and dark), not invented in a component.
- No font or CSS from a CDN; fonts are bundled.

## HTML
- Semantic elements: `header`, `nav`, `main`, `section`, `button` for an action, `a` for navigation. Never a clickable `div` or `span`.
- One `h1` per page, no skipped heading levels.
- Every image has `alt` (`alt=""` if decorative, `aria-hidden="true"` on a decorative icon). Every field has a `<label for>` (or a wrapping `label`).
- ARIA only when no native element fits.

## Layout and CSS
- Flexbox or Grid with `gap`, never `float`. Container queries for a reusable component whose layout depends on its container.
- Mobile first: relative units and spacing tokens, no fixed `px` width on a layout block, no horizontal overflow at 320 px.
- No `!important`, no ID selectors, shallow nesting. No `::ng-deep`.
- Never `outline: none` without a visible `:focus-visible`. Respect `prefers-reduced-motion`.
- Text/background contrast at least 4.5:1 (WCAG 1.4.3) in light **and** dark mode; targets at least 24×24 px (WCAG 2.5.8).

## Render quality
- **Nothing jumps when a state changes.** A field error, message, spinner, badge or button whose text changes has its space reserved (`min-height`, `visibility`, fixed width of a loading button) or sits in an overlay. ([source](https://web.dev/articles/cls))
- Design every screen for all its states, not only the initial one: empty, loading, field errors (form sent empty), server error, long text, empty list, full list, 320 px, dark mode.
- Images, avatars and icons have explicit dimensions; long text is truncated (`text-overflow`) or wraps, never overflows.
- Claude checks a visual change with the `screenshot` skill (never the `run` skill): desktop and phone, every state the change touches, dark mode when colours change. It reads the shots and fixes what's wrong; the PR description still lists the states for the user to look at.

## Learned from official docs
<!-- Filled by the learn-doc skill: one line per rule, with source link and date. -->
