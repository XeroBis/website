import { IconName } from '@shared';

/** The tools, in display order: route, icon, and i18n key under `tool.`. */
export const TOOLS: readonly { path: string; icon: IconName; key: string }[] = [
  { path: '/pdf', icon: 'pencil', key: 'pdf' },
  { path: '/images-to-pdf', icon: 'image', key: 'imagesToPdf' },
  { path: '/pdf-to-images', icon: 'file-image', key: 'pdfToImages' },
  { path: '/paint', icon: 'palette', key: 'paint' },
  { path: '/transfer', icon: 'arrow-left-right', key: 'transfer' },
  { path: '/rooms', icon: 'sofa', key: 'rooms' },
];
