import { KeyValuePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';

import { ENVIRONMENT, GRANTABLE_APPS, GrantableApp, httpStatus } from '@shared';

import { McpAccess, McpService, McpToken, McpTokenCreated, McpTool } from './mcp.service';

type Choice = 'none' | McpAccess;

/** Apps the MCP has tools for (among the user's), with the levels offered. */
interface OfferedApp {
  app: GrantableApp;
  write: boolean;
  reads: number;
  writes: number;
  tools: McpTool[];
}

/**
 * `/mcp` (behind authGuard + mcpGuard): the server URL, creating a token
 * (shown once, in a dialog), the active tokens with Revoke, and the tools the
 * MCP offers on the user's apps.
 */
@Component({
  selector: 'ab-mcp',
  imports: [KeyValuePipe, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="card wide">
      <h1>{{ 'MCP.TITLE' | translate }}</h1>
      <p class="subtitle">{{ 'MCP.SUBTITLE' | translate }}</p>

      <section class="mcp-section">
        <h2>{{ 'MCP.URL' | translate }}</h2>
        <div class="copy-field">
          <code data-testid="mcp-url">{{ mcpUrl }}</code>
          <button type="button" class="copy-btn" (click)="copy('url', mcpUrl)">
            {{ (copied() === 'url' ? 'MCP.COPIED' : 'MCP.COPY') | translate }}
          </button>
        </div>
        <p class="hint">{{ 'MCP.RENEW_NOTE' | translate }}</p>
      </section>

      @if (loadError()) {
        <p class="error" role="alert">{{ loadError() | translate }}</p>
      } @else if (tokens() === null || tools() === null) {
        <p class="hint">{{ 'MCP.LOADING' | translate }}</p>
      } @else {
        <section class="mcp-section">
          <h2>{{ 'MCP.CREATE' | translate }}</h2>
          @if (offered().length === 0) {
            <p class="hint" data-testid="nothing-offered">
              {{ 'MCP.NOTHING_OFFERED' | translate }}
            </p>
          } @else {
            <form (submit)="create($event)">
              <label>
                {{ 'MCP.LABEL' | translate }}
                <input
                  type="text"
                  name="label"
                  maxlength="50"
                  autocomplete="off"
                  [placeholder]="'MCP.LABEL_PLACEHOLDER' | translate"
                  [value]="label()"
                  (input)="label.set($any($event.target).value)"
                />
              </label>
              @for (offer of offered(); track offer.app) {
                <fieldset class="scope-picker" [attr.data-testid]="'scope-' + offer.app">
                  <legend>{{ 'USERS.APP_' + offer.app.toUpperCase() | translate }}</legend>
                  @for (choice of offer.write ? allChoices : readChoices; track choice) {
                    <label class="app-toggle">
                      <input
                        type="radio"
                        [name]="'scope-' + offer.app"
                        [value]="choice"
                        [checked]="(choices()[offer.app] ?? 'none') === choice"
                        (change)="choose(offer.app, choice)"
                      />
                      {{ 'MCP.CHOICE_' + choice.toUpperCase() | translate }}
                    </label>
                  }
                </fieldset>
              }
              @if (createError()) {
                <p class="error" role="alert">{{ createError() | translate }}</p>
              }
              <button type="submit" [disabled]="!canCreate()">
                {{ 'MCP.CREATE_BUTTON' | translate }}
              </button>
            </form>
          }
        </section>

        <section class="mcp-section">
          <h2>{{ 'MCP.TOKENS' | translate }}</h2>
          @if (tokens()!.length === 0) {
            <p class="hint" data-testid="no-tokens">{{ 'MCP.NO_TOKENS' | translate }}</p>
          } @else {
            <ul class="user-list">
              @for (token of tokens(); track token.id) {
                <li class="user-row" [attr.data-testid]="'token-' + token.id">
                  <div class="user-identity">
                    <span class="pseudo">{{ token.label }}</span>
                    <span class="email">
                      @for (scope of token.scopes | keyvalue; track scope.key; let last = $last) {
                        {{ 'USERS.APP_' + scope.key.toUpperCase() | translate }}
                        ({{ 'MCP.ACCESS_' + scope.value!.toUpperCase() | translate }}){{
                          last ? '' : ','
                        }}
                      }
                    </span>
                  </div>
                  <p class="since">
                    {{ 'MCP.CREATED' | translate: { date: token.created_at.slice(0, 10) } }}
                    · {{ 'MCP.EXPIRES' | translate: { date: token.expires_at.slice(0, 10) } }}
                    ·
                    @if (token.last_used_at) {
                      {{ 'MCP.LAST_USED' | translate: { date: token.last_used_at.slice(0, 10) } }}
                    } @else {
                      {{ 'MCP.NEVER_USED' | translate }}
                    }
                  </p>
                  @if (confirming() === token.id) {
                    <div class="row">
                      <span>{{ 'MCP.REVOKE_CONFIRM' | translate }}</span>
                      <button
                        type="button"
                        class="danger-btn"
                        [disabled]="busy()"
                        (click)="revoke(token)"
                      >
                        {{ 'MCP.REVOKE_YES' | translate }}
                      </button>
                      <button type="button" class="link-btn" (click)="confirming.set(null)">
                        {{ 'MCP.CANCEL' | translate }}
                      </button>
                    </div>
                  } @else {
                    <button type="button" class="link-btn" (click)="confirming.set(token.id)">
                      {{ 'MCP.REVOKE' | translate }}
                    </button>
                  }
                </li>
              }
            </ul>
          }
          @if (revokeError()) {
            <p class="error" role="alert">{{ revokeError() | translate }}</p>
          }
        </section>

        <section class="mcp-section">
          <h2>{{ 'MCP.TOOLS' | translate }}</h2>
          <!-- Closed by default: one line per app, then one line per tool;
               a tool opens to its description. -->
          @for (offer of offered(); track offer.app) {
            <details class="tool-app" [attr.data-testid]="'tools-' + offer.app">
              <summary>
                <span class="tool-app-name">{{
                  'USERS.APP_' + offer.app.toUpperCase() | translate
                }}</span>
                <span class="hint">{{
                  (offer.writes ? 'MCP.TOOL_COUNT' : 'MCP.TOOL_COUNT_READ')
                    | translate: { read: offer.reads, write: offer.writes }
                }}</span>
              </summary>
              <ul class="tool-list">
                @for (tool of offer.tools; track tool.name) {
                  <li>
                    <details class="tool" [attr.data-testid]="'tool-' + tool.name">
                      <summary>
                        <code>{{ tool.name }}</code>
                        <span class="tool-access" [class.write]="tool.access === 'write'">{{
                          'MCP.ACCESS_' + tool.access.toUpperCase() | translate
                        }}</span>
                      </summary>
                      <p class="app-description">{{ tool.description }}</p>
                    </details>
                  </li>
                }
              </ul>
            </details>
          } @empty {
            <p class="hint">{{ 'MCP.NOTHING_OFFERED' | translate }}</p>
          }
        </section>
      }

      <p class="alt-action">
        <a routerLink="/">{{ 'USERS.BACK' | translate }}</a>
      </p>
    </main>

    <dialog #created class="token-dialog" (close)="newToken.set(null)">
      @if (newToken(); as token) {
        <h2>{{ 'MCP.CREATED_TITLE' | translate }}</h2>
        <p>{{ 'MCP.CREATED_ONCE' | translate }}</p>
        <div class="copy-field">
          <code data-testid="new-token">{{ token.token }}</code>
          <button type="button" class="copy-btn" (click)="copy('token', token.token)">
            {{ (copied() === 'token' ? 'MCP.COPIED' : 'MCP.COPY') | translate }}
          </button>
        </div>
        <ol class="how-to">
          <li>{{ 'MCP.HOW_1' | translate: { url: mcpUrl } }}</li>
          <li>{{ 'MCP.HOW_2' | translate }}</li>
        </ol>
        <p class="hint">{{ 'MCP.RENEW_NOTE' | translate }}</p>
        <button type="button" (click)="closeDialog()">{{ 'MCP.DONE' | translate }}</button>
      }
    </dialog>
  `,
})
export class Mcp {
  private readonly service = inject(McpService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('created');

  protected readonly mcpUrl = inject(ENVIRONMENT).mcpUrl;
  protected readonly readChoices: Choice[] = ['none', 'read'];
  protected readonly allChoices: Choice[] = ['none', 'read', 'write'];

  protected readonly tools = signal<McpTool[] | null>(null);
  protected readonly tokens = signal<McpToken[] | null>(null);
  protected readonly loadError = signal('');
  protected readonly label = signal('');
  protected readonly choices = signal<Partial<Record<GrantableApp, Choice>>>({});
  protected readonly busy = signal(false);
  protected readonly createError = signal('');
  protected readonly revokeError = signal('');
  protected readonly confirming = signal<number | null>(null);
  protected readonly newToken = signal<McpTokenCreated | null>(null);
  protected readonly copied = signal<'url' | 'token' | null>(null);
  private copiedTimer?: ReturnType<typeof setTimeout>;

  protected readonly offered = computed<OfferedApp[]>(() => {
    const tools = this.tools() ?? [];
    return GRANTABLE_APPS.map((app) => ({
      app,
      tools: tools.filter((tool) => tool.app === app),
    }))
      .filter((offer) => offer.tools.length > 0)
      .map((offer) => {
        const writes = offer.tools.filter((t) => t.access === 'write').length;
        return { ...offer, write: writes > 0, reads: offer.tools.length - writes, writes };
      });
  });

  private readonly scopes = computed(
    () =>
      Object.fromEntries(
        Object.entries(this.choices()).filter(([, choice]) => choice !== 'none'),
      ) as Partial<Record<GrantableApp, McpAccess>>,
  );

  protected readonly canCreate = computed(
    () => !this.busy() && this.label().trim().length > 0 && Object.keys(this.scopes()).length > 0,
  );

  constructor() {
    Promise.all([this.service.tools(), this.service.tokens()]).then(
      ([tools, tokens]) => {
        this.tools.set(tools);
        this.tokens.set(tokens);
      },
      (err: unknown) => this.loadError.set(this.errorKey(err, 'MCP.ERROR_LOAD')),
    );
  }

  protected choose(app: GrantableApp, choice: Choice): void {
    this.choices.update((choices) => ({ ...choices, [app]: choice }));
  }

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canCreate()) return;
    this.busy.set(true);
    this.createError.set('');
    try {
      const created = await this.service.create({
        label: this.label().trim(),
        scopes: this.scopes(),
      });
      const { token: _, ...listed } = created;
      this.tokens.update((tokens) => [listed, ...(tokens ?? [])]);
      this.label.set('');
      this.choices.set({});
      this.newToken.set(created);
      this.dialog().nativeElement.showModal();
    } catch (err) {
      this.createError.set(this.errorKey(err, 'MCP.ERROR_CREATE'));
    } finally {
      this.busy.set(false);
    }
  }

  protected async revoke(token: McpToken): Promise<void> {
    this.busy.set(true);
    this.revokeError.set('');
    try {
      await this.service.revoke(token.id);
    } catch (err) {
      // 404: already revoked or expired, so gone from the list either way.
      if (httpStatus(err) !== 404) {
        this.revokeError.set(this.errorKey(err, 'MCP.ERROR_REVOKE'));
        return;
      }
    } finally {
      this.busy.set(false);
    }
    this.confirming.set(null);
    this.tokens.update((tokens) => tokens?.filter((t) => t.id !== token.id) ?? null);
  }

  protected closeDialog(): void {
    this.dialog().nativeElement.close();
    this.newToken.set(null);
  }

  protected async copy(what: 'url' | 'token', text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // the text stays on screen to copy by hand
    }
    this.copied.set(what);
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(null), 2000);
  }

  private errorKey(err: unknown, fallback: string): string {
    switch (httpStatus(err)) {
      case 401:
        return 'MCP.ERROR_SESSION_EXPIRED';
      case 403:
        return 'MCP.ERROR_FORBIDDEN';
      case 409:
        return 'MCP.ERROR_TOO_MANY';
      case 422:
        return 'MCP.ERROR_INVALID';
      case 429:
        return 'MCP.ERROR_RATE_LIMIT';
      default:
        return fallback;
    }
  }
}
