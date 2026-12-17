import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ENVIRONMENT, Environment, provideI18n } from '@shared';

import en from '../../i18n/en.json';
import fr from '../../i18n/fr.json';
import { Mcp } from './mcp';
import { McpToken, McpTool } from './mcp.service';

const ENV: Environment = {
  production: false,
  cookieDomain: null,
  appUrls: {
    portfolio: 'http://localhost:4600',
    workout: 'http://localhost:4601',
    cards: 'http://localhost:4602',
    media: 'http://localhost:4603',
    tools: 'http://localhost:4605',
    auth: 'http://localhost:4604',
  },
  mcpUrl: 'https://mcp.example.com',
};
const TOOLS: McpTool[] = [
  { name: 'media_list_library', app: 'media', access: 'read', description: 'List entries.' },
  { name: 'media_get_entry', app: 'media', access: 'read', description: 'One entry.' },
];
const TOKEN: McpToken = {
  id: 7,
  label: 'Phone',
  scopes: { media: 'read' },
  created_at: '2026-12-01T10:00:00Z',
  expires_at: '2026-12-31T10:00:00Z',
  last_used_at: null,
};

describe('Mcp', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.setItem('language', 'en');
    // jsdom has no <dialog> methods.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideI18n({ en, fr }),
        {
          provide: ENVIRONMENT,
          useValue: ENV,
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.match('/api/auth/me').forEach((r) => r.flush(null, { status: 401, statusText: '' }));
    http.verify();
  });

  async function render(tools = TOOLS, tokens = [TOKEN]) {
    const fixture = TestBed.createComponent(Mcp);
    http.expectOne('/api/auth/mcp/tools').flush(tools);
    http.expectOne('/api/auth/mcp/tokens').flush(tokens);
    await fixture.whenStable();
    return fixture;
  }

  const q = (el: HTMLElement, id: string) =>
    el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

  it('shows the server URL, the tokens and the tools', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    expect(q(el, 'mcp-url')?.textContent).toBe('https://mcp.example.com');
    const row = q(el, 'token-7')!;
    expect(row.textContent).toContain('Phone');
    expect(row.textContent).toContain('Media');
    expect(row.textContent).toContain('expires 2026-12-31');
    expect(row.textContent).toContain('never used');
    expect(el.textContent).toContain('media_list_library');
    expect(el.textContent).toContain('One entry.');
  });

  it('lists the tools closed: one line per app, then per tool', async () => {
    const tools: McpTool[] = [
      ...TOOLS,
      { name: 'media_entry_action', app: 'media', access: 'write', description: 'Start it.' },
    ];
    const el = (await render(tools)).nativeElement as HTMLElement;
    const app = q(el, 'tools-media') as HTMLDetailsElement;
    expect(app.open).toBe(false);
    expect(app.querySelector('summary')?.textContent).toContain('Media');
    expect(app.querySelector('summary')?.textContent).toContain('2 read · 1 write');
    const tool = q(el, 'tool-media_entry_action') as HTMLDetailsElement;
    expect(tool.open).toBe(false);
    expect(tool.querySelector('summary')?.textContent).toContain('write');
    expect(tool.querySelector('summary')?.textContent).not.toContain('Start it.');
    expect(tool.querySelector('.app-description')?.textContent).toBe('Start it.');
  });

  it('counts only reads on an app without write tools', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    const summary = q(el, 'tools-media')!.querySelector('summary')!;
    expect(summary.textContent).toContain('2 read');
    expect(summary.textContent).not.toContain('write');
  });

  it('offers only read on an app without write tools', async () => {
    const el = (await render()).nativeElement as HTMLElement;
    const radios = q(el, 'scope-media')!.querySelectorAll('input[type="radio"]');
    expect([...radios].map((r) => (r as HTMLInputElement).value)).toEqual(['none', 'read']);
  });

  it('says so when the MCP offers nothing', async () => {
    const el = (await render([], [])).nativeElement as HTMLElement;
    expect(q(el, 'nothing-offered')).not.toBeNull();
    expect(q(el, 'no-tokens')).not.toBeNull();
  });

  it('creates a token, shows it once, then forgets it', async () => {
    const fixture = await render(TOOLS, []);
    const el = fixture.nativeElement as HTMLElement;
    const submit = el.querySelector('form button[type="submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const label = el.querySelector('input[name="label"]') as HTMLInputElement;
    label.value = 'Laptop';
    label.dispatchEvent(new Event('input'));
    (q(el, 'scope-media')!.querySelector('input[value="read"]') as HTMLInputElement).click();
    await fixture.whenStable();
    expect(submit.disabled).toBe(false);
    submit.click();

    const req = http.expectOne('/api/auth/mcp/tokens');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ label: 'Laptop', scopes: { media: 'read' } });
    req.flush({ ...TOKEN, id: 8, label: 'Laptop', token: 'abm_secret' });
    await fixture.whenStable();

    expect(q(el, 'new-token')?.textContent).toBe('abm_secret');
    expect(q(el, 'token-8')?.textContent).toContain('Laptop');
    expect(q(el, 'token-8')?.textContent).not.toContain('abm_secret');

    (el.querySelector('.token-dialog > button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(q(el, 'new-token')).toBeNull();
  });

  it('explains a refused sixth token', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    const label = el.querySelector('input[name="label"]') as HTMLInputElement;
    label.value = 'x';
    label.dispatchEvent(new Event('input'));
    (q(el, 'scope-media')!.querySelector('input[value="read"]') as HTMLInputElement).click();
    await fixture.whenStable();
    (el.querySelector('form button[type="submit"]') as HTMLButtonElement).click();
    http.expectOne('/api/auth/mcp/tokens').flush(null, { status: 409, statusText: '' });
    await fixture.whenStable();
    expect(el.textContent).toContain('You already have 5 active tokens');
  });

  it('revokes a token after confirmation', async () => {
    const fixture = await render();
    const el = fixture.nativeElement as HTMLElement;
    (q(el, 'token-7')!.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(q(el, 'token-7')!.textContent).toContain('Revoke this token?');
    (q(el, 'token-7')!.querySelector('.danger-btn') as HTMLButtonElement).click();
    const req = http.expectOne('/api/auth/mcp/tokens/7');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: '' });
    await fixture.whenStable();
    expect(q(el, 'token-7')).toBeNull();
    expect(q(el, 'no-tokens')).not.toBeNull();
  });
});
