import { Routes } from '@angular/router';

import { appGuard } from '@shared';

import type { FurnitureCatalogue } from './pages/furniture';

export const routes: Routes = [
  {
    path: '',
    canActivate: [appGuard('tools')],
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'pageTitle.home',
        loadComponent: () => import('./pages/home').then((m) => m.Home),
      },
      {
        path: 'pdf',
        title: 'pageTitle.pdf',
        loadComponent: () => import('./pages/pdf-editor').then((m) => m.PdfEditor),
      },
      {
        path: 'images-to-pdf',
        title: 'pageTitle.imagesToPdf',
        loadComponent: () => import('./pages/images-to-pdf').then((m) => m.ImagesToPdf),
      },
      {
        path: 'pdf-to-images',
        title: 'pageTitle.pdfToImages',
        loadComponent: () => import('./pages/pdf-to-images').then((m) => m.PdfToImages),
      },
      {
        path: 'paint',
        title: 'pageTitle.paint',
        loadComponent: () => import('./pages/paint').then((m) => m.PaintMixer),
      },
      {
        path: 'transfer',
        title: 'pageTitle.transfer',
        loadComponent: () => import('./pages/transfer').then((m) => m.Transfer),
      },
      {
        path: 'rooms',
        title: 'pageTitle.rooms',
        loadComponent: () => import('./pages/rooms').then((m) => m.Rooms),
      },
      {
        path: 'rooms/furniture',
        title: 'pageTitle.furniture',
        canDeactivate: [(page: FurnitureCatalogue) => page.leave()],
        loadComponent: () => import('./pages/furniture').then((m) => m.FurnitureCatalogue),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
