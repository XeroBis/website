import { HttpClient, HttpEvent } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';

export interface TransferFile {
  kind: 'file';
  id: number;
  name: string;
  size: number;
  content_type: string;
  created_at: string;
}

export interface TransferSnippet {
  kind: 'snippet';
  id: number;
  text: string;
  created_at: string;
}

export type TransferItem = TransferFile | TransferSnippet;

export interface TransferList {
  items: TransferItem[];
  used: number;
  quota: number;
}

/** Same limits as the backend (data-model.md "Transfer quota"). */
export const MAX_FILE = 500 * 1024 * 1024;
export const MAX_TEXT = 20_000;

const API = '/api/tools/transfer';

/** Transfer's files and texts (data-model.md `tools.transfer_*`). */
@Injectable({ providedIn: 'root' })
export class TransferApi {
  private readonly http = inject(HttpClient);

  list(): Promise<TransferList> {
    return firstValueFrom(this.http.get<TransferList>(API));
  }

  /** The file as the raw body, with upload progress events. */
  upload(file: File): Observable<HttpEvent<TransferFile>> {
    return this.http.post<TransferFile>(`${API}/files`, file, {
      params: { name: file.name },
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      reportProgress: true,
      observe: 'events',
    });
  }

  /** Where the browser downloads a file from (a plain link, never a Blob). */
  fileUrl(id: number): string {
    return `${API}/files/${id}`;
  }

  deleteFile(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/files/${id}`));
  }

  addSnippet(text: string): Promise<TransferSnippet> {
    return firstValueFrom(this.http.post<TransferSnippet>(`${API}/snippets`, { text }));
  }

  deleteSnippet(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/snippets/${id}`));
  }
}
