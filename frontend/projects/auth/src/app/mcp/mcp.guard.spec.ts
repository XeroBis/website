import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  Router,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';

import { User } from '@shared';

import { mcpGuard } from './mcp.guard';

const USER: User = {
  id: 1,
  email: 'user@example.com',
  pseudo: 'Testy',
  language: 'en',
  theme: 'system',
  is_admin: false,
  apps: ['media'],
  mcp: true,
};

describe('mcpGuard', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
  });

  async function run(me: User | null) {
    const result = TestBed.runInInjectionContext(() =>
      mcpGuard({} as ActivatedRouteSnapshot, { url: '/mcp' } as RouterStateSnapshot),
    ) as Promise<boolean | UrlTree>;
    const req = TestBed.inject(HttpTestingController).expectOne('/api/auth/me');
    if (me) req.flush(me);
    else req.flush(null, { status: 401, statusText: 'Unauthorized' });
    return result;
  }

  it('lets a user with MCP access through', async () => {
    expect(await run(USER)).toBe(true);
  });

  it('sends a user without MCP access to the account page', async () => {
    const result = await run({ ...USER, mcp: false });
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/');
  });

  it('leaves a logged-out visitor to authGuard', async () => {
    expect(await run(null)).toBe(true);
  });
});
