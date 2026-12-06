---
paths:
  - "frontend/projects/**/*.ts"
  - "frontend/projects/**/*.html"
---
<!-- Sources: https://code.claude.com/docs/en/memory#path-specific-rules
     Angular: https://angular.dev/style-guide , https://angular.dev/guide/signals ,
       https://angular.dev/ecosystem/rxjs-interop/take-until-destroyed , https://angular.dev/guide/templates/control-flow
     CLAUDE.md "Frontend Rule" and documentation/decisions.md win over this rule on any conflict. -->

# Angular rules (frontend/, Angular 22)

## Workspace
- One Angular CLI workspace, one application per site in `frontend/projects/<app>/` (`portfolio`, `workout`, `cards`, `media`, `tools`, `auth`) and the `shared` library.
- Code used by more than one app goes in `projects/shared/src/lib/…`, is exported from `public-api.ts`, and is imported as `@shared`. An app never imports from another app's folder.
- Components are standalone (don't write `standalone: true`), signal-based, the apps are **zoneless**: state the view reads is a signal (or goes through `async` / `toSignal`), never a plain field mutated later and expected to refresh. New components use `ChangeDetectionStrategy.OnPush`. `inject()` rather than constructor injection.
- Selector prefix `ab-` for new components (`angular.json`); older `app-` components keep their name until touched for another reason.
- Routes in each app's `app.routes.ts`, pages loaded lazily (`loadComponent` / `loadChildren`). Guards from `@shared` (`authGuard`…).
- Run Angular CLI only inside the container: `docker compose exec frontend npx ng …` (the host's Node is too old).

## HTTP and errors
- `HttpClient` with **relative** URLs `/api/<app>/…`, inside an app service. Never an absolute URL, never `withCredentials`, never a CORS workaround. The auth interceptor from `@shared` handles cookies, CSRF header and refresh.
- Errors: show `httpErrorMessage(err)` from `@shared`; branch on `httpStatus(err)` (401 → session, 403 → no access, 404 → gone, 409/422 → user error).
- Type the API: one interface per backend schema (`models/` of the app), field names identical to the Pydantic output.

## Text
- No user-visible text hard-coded in templates or code: ngx-translate keys, French and English, in `projects/<app>/src/i18n/fr.json` and `en.json` (both always updated together). `| translate` in templates, `TranslateService.instant` only where a pipe can't go. Strings of `@shared` components go under the `SHARED` key in `@shared`.

## Code
- State: `signal`, `computed`, `linkedSignal`. No `BehaviorSubject` for local state.
- Inputs/outputs: `input()`, `input.required()`, `output()`, `model()`; no `@Input()` / `@Output()` in new or rewritten code.
- Templates: `@if`, `@for` with `track`, `@switch`; never `*ngIf` / `*ngFor`. No costly method call in a template: `computed()`.
- **No `.subscribe()` without cleanup.** In order of preference:
  1. don't subscribe: `toSignal(obs$)`, `httpResource()`, or the `async` pipe;
  2. in a component, directive or service: `.pipe(takeUntilDestroyed())` (`@angular/core/rxjs-interop`);
  3. outside an injection context: `private readonly destroyRef = inject(DestroyRef);` then `takeUntilDestroyed(this.destroyRef)`;
  4. `takeUntilDestroyed` **last** in `pipe()`.
  - A one-shot HTTP call (`post` from a click handler) completes on its own and needs no cleanup.
  - Forbidden: `Subscription` + `ngOnDestroy` + manual `unsubscribe()`, and `destroy$ = new Subject()` + `takeUntil`.
- Forms: `ReactiveFormsModule` (typed `FormGroup` / `nonNullable`) or signal forms, validation messages through translation keys.
- No `innerHTML` with user data, never `bypassSecurityTrust*`.
- No `console.log`, no dead code, no commented-out code.

## Check
- Don't run `ng build` to check: read the `ng serve` log (`docker compose logs frontend --since 5m`: "Application bundle generation complete" or `✘ [ERROR]`).
- Vitest specs next to the code (`x.ts` + `x.spec.ts`). Every service and every page with logic has a test. `make f-test` runs all projects in a throwaway container; for one project while iterating: `docker compose exec frontend npx ng test <app> --watch=false`.
- Prettier (`frontend/.prettierrc`) runs from a hook after each edit when the `frontend` container is up; `make lint` formats the whole frontend, and CI's `lint` job fails on any unformatted file (`prettier --check`).

## Learned from official docs
<!-- Filled by the learn-doc skill: one line per rule, with source link and date. -->
- `linkedSignal` for writable state that depends on other state and must stay valid when it changes (e.g. the selected option of a list); a plain `signal` if it depends on nothing. ([source](https://angular.dev/guide/signals/linked-signal), 2026-11-04)
- To keep the user's choice when the source changes, use the object form `linkedSignal({ source, computation: (next, previous) => … })` and reuse `previous.value` if it still exists in the new source. ([source](https://angular.dev/guide/signals/linked-signal), 2026-11-04)
- When `computation` uses `previous`, pass both generics explicitly: `linkedSignal<SourceType, ValueType>({ … })`. ([source](https://angular.dev/guide/signals/linked-signal), 2026-11-04)
- For a `linkedSignal` holding an object, pass `equal: (a, b) => a.id === b.id` to avoid downstream updates when the business identity doesn't change. ([source](https://angular.dev/guide/signals/linked-signal), 2026-11-04)
