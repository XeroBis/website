import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthService } from '@shared';

/**
 * After `authGuard`: a user without the MCP grant goes back to the account
 * page. A logged-out visitor is let through here, since `authGuard` already
 * sends them away.
 */
export const mcpGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const user = await inject(AuthService).load();
  return !user || user.mcp ? true : router.parseUrl('/');
};
