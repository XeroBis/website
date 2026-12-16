import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { GrantableApp } from '@shared';

export type McpAccess = 'read' | 'write';

/** `McpTokenOut`: an active token, never the token itself. */
export interface McpToken {
  id: number;
  label: string;
  scopes: Partial<Record<GrantableApp, McpAccess>>;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
}

/** `McpTokenCreated`: the only answer that carries the token. */
export interface McpTokenCreated extends McpToken {
  token: string;
}

/** `McpToolOut`: one of the MCP server's tools. */
export interface McpTool {
  name: string;
  app: GrantableApp;
  access: McpAccess;
  description: string;
}

export interface McpTokenCreate {
  label: string;
  scopes: Partial<Record<GrantableApp, McpAccess>>;
}

/** `/api/auth/mcp`: the user's personal MCP tokens and the MCP's tools. */
@Injectable({ providedIn: 'root' })
export class McpService {
  private readonly http = inject(HttpClient);

  tools(): Promise<McpTool[]> {
    return firstValueFrom(this.http.get<McpTool[]>('/api/auth/mcp/tools'));
  }

  tokens(): Promise<McpToken[]> {
    return firstValueFrom(this.http.get<McpToken[]>('/api/auth/mcp/tokens'));
  }

  create(body: McpTokenCreate): Promise<McpTokenCreated> {
    return firstValueFrom(this.http.post<McpTokenCreated>('/api/auth/mcp/tokens', body));
  }

  revoke(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/auth/mcp/tokens/${id}`));
  }
}
