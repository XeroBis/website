import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import {
  Box,
  Furniture,
  Layout,
  LayoutInput,
  Opening,
  Rect,
  Room,
  RoomDetail,
  RoomInput,
  RoomSummary,
} from './model';

const API = '/api/tools';

export type RoomChange = Partial<{
  name: string;
  height: number;
  rects: Rect[];
  openings: Opening[];
}>;
export type LayoutChange = Partial<LayoutInput>;
export interface FurnitureInput {
  name: string;
  boxes: Box[];
}

/** The room planner's rooms, layouts and furniture catalogue (data-model.md `tools`). */
@Injectable({ providedIn: 'root' })
export class RoomsApi {
  private readonly http = inject(HttpClient);

  rooms(): Promise<RoomSummary[]> {
    return firstValueFrom(this.http.get<RoomSummary[]>(`${API}/rooms`));
  }

  room(id: number): Promise<RoomDetail> {
    return firstValueFrom(this.http.get<RoomDetail>(`${API}/rooms/${id}`));
  }

  createRoom(room: RoomInput): Promise<RoomDetail> {
    return firstValueFrom(this.http.post<RoomDetail>(`${API}/rooms`, room));
  }

  updateRoom(id: number, change: RoomChange): Promise<Room> {
    return firstValueFrom(this.http.patch<Room>(`${API}/rooms/${id}`, change));
  }

  duplicateRoom(id: number): Promise<RoomDetail> {
    return firstValueFrom(this.http.post<RoomDetail>(`${API}/rooms/${id}/duplicate`, null));
  }

  deleteRoom(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/rooms/${id}`));
  }

  createLayout(roomId: number, layout: LayoutInput): Promise<Layout> {
    return firstValueFrom(this.http.post<Layout>(`${API}/rooms/${roomId}/layouts`, layout));
  }

  updateLayout(roomId: number, id: number, change: LayoutChange): Promise<Layout> {
    return firstValueFrom(this.http.patch<Layout>(`${API}/rooms/${roomId}/layouts/${id}`, change));
  }

  deleteLayout(roomId: number, id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/rooms/${roomId}/layouts/${id}`));
  }

  furniture(): Promise<Furniture[]> {
    return firstValueFrom(this.http.get<Furniture[]>(`${API}/furniture`));
  }

  createFurniture(piece: FurnitureInput): Promise<Furniture> {
    return firstValueFrom(this.http.post<Furniture>(`${API}/furniture`, piece));
  }

  /** Adds every piece, or none when one is refused. */
  importFurniture(pieces: FurnitureInput[]): Promise<Furniture[]> {
    return firstValueFrom(this.http.post<Furniture[]>(`${API}/furniture/import`, { pieces }));
  }

  updateFurniture(id: number, change: Partial<FurnitureInput>): Promise<Furniture> {
    return firstValueFrom(this.http.patch<Furniture>(`${API}/furniture/${id}`, change));
  }

  deleteFurniture(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/furniture/${id}`));
  }
}
