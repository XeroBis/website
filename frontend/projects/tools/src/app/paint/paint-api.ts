import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Paint {
  id: number;
  name: string;
  color: string;
  in_search: boolean;
}

export type PaintChange = Partial<Pick<Paint, 'name' | 'color' | 'in_search'>>;

export interface RecipeDrop {
  name: string;
  color: string;
  drops: number;
}

export interface RecipeInput {
  name: string;
  target: string;
  result: string;
  distance: number;
  drops: RecipeDrop[];
}

export interface Recipe extends RecipeInput {
  id: number;
  created_at: string;
}

const API = '/api/tools';

/** The paint mixer's paints and saved recipes (data-model.md `tools`). */
@Injectable({ providedIn: 'root' })
export class PaintApi {
  private readonly http = inject(HttpClient);

  /** The user's paints; the five defaults on a first visit. */
  paints(): Promise<Paint[]> {
    return firstValueFrom(this.http.get<Paint[]>(`${API}/paints`));
  }

  addPaint(paint: Pick<Paint, 'name' | 'color'>): Promise<Paint> {
    return firstValueFrom(this.http.post<Paint>(`${API}/paints`, paint));
  }

  updatePaint(id: number, change: PaintChange): Promise<Paint> {
    return firstValueFrom(this.http.patch<Paint>(`${API}/paints/${id}`, change));
  }

  deletePaint(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/paints/${id}`));
  }

  recipes(): Promise<Recipe[]> {
    return firstValueFrom(this.http.get<Recipe[]>(`${API}/recipes`));
  }

  saveRecipe(recipe: RecipeInput): Promise<Recipe> {
    return firstValueFrom(this.http.post<Recipe>(`${API}/recipes`, recipe));
  }

  deleteRecipe(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/recipes/${id}`));
  }
}
