import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { PDFDocument, PDFName } from 'pdf-lib';

import {
  FakeRaster,
  FakeRenderer,
  PNG,
  bytesOf,
  catchDownloads,
  click,
  describePdf,
  fileOf,
  numbered,
  pick,
  settle,
  setup,
  text,
  unzip,
} from '../testing';
import { PageEditor } from '../editor/page-editor';
import { PdfEditor } from './pdf-editor';

const move = (previousIndex: number, currentIndex: number) =>
  ({ previousIndex, currentIndex }) as CdkDragDrop<unknown>;

describe('PdfEditor', () => {
  let fixture: ComponentFixture<PdfEditor>;
  let el: HTMLElement;
  let renderer: FakeRenderer;
  let raster: FakeRaster;
  let downloads: ReturnType<typeof catchDownloads>;
  let page: {
    add(files: File[]): Promise<void>;
    dropPage(e: CdkDragDrop<unknown>): void;
    dropFile(e: CdkDragDrop<unknown>): void;
  };

  beforeEach(async () => {
    ({ renderer, raster } = setup());
    downloads = catchDownloads();
    fixture = TestBed.createComponent(PdfEditor);
    el = fixture.nativeElement;
    page = fixture.componentInstance as unknown as typeof page;
    await fixture.whenStable();
  });

  afterEach(() => vi.restoreAllMocks());

  const open = async (count = 4) => {
    pick(el, [fileOf(await numbered(count), 'scan.pdf')]);
    await settle(fixture);
  };
  const openTwo = async () => {
    pick(el, [
      fileOf(await numbered(2), 'a.pdf'),
      fileOf('hello', 'notes.txt', 'text/plain'),
      fileOf('%PDF-broken', 'broken.pdf'),
      fileOf(await numbered(3, 11), 'b.pdf'),
    ]);
    await settle(fixture);
  };
  const press = async (...labels: string[]) => {
    for (const label of labels) {
      click(el, label);
      await fixture.whenStable();
    }
  };
  const summary = () => text(el.querySelector('.summary'));
  const captions = () => [...el.querySelectorAll('.tray figcaption')].map(text);
  const field = () => el.querySelector<HTMLInputElement>('.options-bar input')!;
  const type = async (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  const selected = () =>
    [...el.querySelectorAll('.page.selected figcaption')].map((c) => parseInt(text(c)));
  const save = async (button = 'Enregistrer le PDF') => {
    click(el, button);
    await settle(fixture);
    return bytesOf(downloads.at(-1)!.blob);
  };
  const widths = async (bytes: Uint8Array) => (await describePdf(bytes)).map((p) => p.width);

  describe('pages', () => {
    it('starts empty, and says so when only an image is added', async () => {
      expect(text(el.querySelector('.empty p'))).toBe('Déposez des PDF ici, ou choisissez-les.');
      await page.add([fileOf(PNG, 'sig.png', 'image/png')]);
      await settle(fixture);
      expect(text(el.querySelector('.notice'))).toBe("sig.png n'est pas un PDF : ignoré.");
    });

    it('adds the PDFs, lists their pages, and says what it skipped', async () => {
      await openTwo();
      expect([...el.querySelectorAll('.chip .chip-name')].map(text)).toEqual(['a.pdf', 'b.pdf']);
      expect(captions()).toEqual(['1· a.pdf', '2· a.pdf', '3· b.pdf', '4· b.pdf', '5· b.pdf']);
      expect([...el.querySelectorAll('.notice p')].map(text)).toEqual([
        'broken.pdf est illisible (endommagé ?) : ignoré.',
        "notes.txt n'est pas une image JPG ou PNG : ignoré.",
      ]);
      expect(summary()).toBe('5 pages');
    });

    it('merges pages in the order shown, under the chosen name', async () => {
      await openTwo();
      page.dropFile(move(1, 0)); // b's pages first, as a block
      page.dropPage(move(4, 0)); // then a's last page to the front
      await fixture.whenStable();
      await press('Supprimer la page 3');
      expect(await widths(await save())).toEqual([102, 111, 113, 101]);
      await type(el.querySelector<HTMLInputElement>('.action-bar input')!, 'together');
      await save();
      expect(downloads.map((d) => d.name)).toEqual(['merged.pdf', 'together.pdf']);
    });

    it('removes a file with its pages and frees its renderer document', async () => {
      await openTwo();
      await press('Retirer a.pdf');
      expect(captions()).toEqual(['1', '2', '3']);
      expect(renderer.released).toHaveLength(1);
    });

    it('rotates, deletes, undoes and resets', async () => {
      await open();
      await press('Pivoter la page 2 à droite', 'Supprimer la page 3', 'Supprimer la page 4');
      expect(summary()).toBe('2 pages · 1 pivotée · 2 supprimées');
      await press('.page.deleted .btn-small');
      expect(summary()).toBe('3 pages · 1 pivotée · 1 supprimée');
      page.dropPage(move(3, 0));
      await fixture.whenStable();
      await press('Réinitialiser les pages');
      expect(summary()).toBe('4 pages');
      expect(await describePdf(await save())).toEqual(
        [101, 102, 103, 104].map((width) => ({ width, rotate: 0 })),
      );
      expect(downloads[0].name).toBe('scan-edited.pdf');
    });

    it('cannot save once every page is deleted', async () => {
      await open(2);
      await press('Supprimer la page 1', 'Supprimer la page 2');
      expect(el.querySelector<HTMLButtonElement>('.action-bar .btn-primary')!.disabled).toBe(true);
    });
  });

  describe('selection', () => {
    it('keeps the ranges field and the clicked pages in sync', async () => {
      await open(12);
      await type(field(), '1-3, 7, 99, x');
      expect(selected()).toEqual([1, 2, 3, 7]);
      expect(text(el.querySelector('#ranges-error'))).toBe(
        'Ignoré : 99, x (les pages vont de 1 à 12).',
      );
      await press('Page 4');
      expect(field().value).toBe('1-4, 7');
      await press('Page 2');
      expect(field().value).toBe('1, 3-4, 7');
      await press('Toutes');
      expect(field().value).toBe('1-12');
    });

    it('keeps its actions in place, disabled while nothing is selected', async () => {
      await open();
      const buttons = () => [
        ...el.querySelectorAll<HTMLButtonElement>('.selection-row > button:disabled'),
      ];
      expect(text(el.querySelector('.selection-count'))).toBe('0 page sélectionnée');
      expect(buttons()).toHaveLength(4);
      await press('Page 1');
      expect(buttons()).toHaveLength(0);
    });

    it('follows its pages when they move', async () => {
      await open();
      await type(field(), '1-2');
      page.dropPage(move(0, 3));
      await fixture.whenStable();
      expect(field().value).toBe('1, 4');
    });

    it('rotates and deletes the selected pages', async () => {
      await open();
      await type(field(), '2-3');
      await press('Pivoter la sélection à droite');
      expect(summary()).toBe('4 pages · 2 pivotées');
      await press('Supprimer la sélection');
      expect(summary()).toBe('2 pages · 2 supprimées');
      expect(field().value).toBe('');
      await press('Toutes');
      expect(field().value).toBe('1, 4');
    });

    it('downloads the selected pages as one PDF', async () => {
      await open(8);
      await type(field(), '7, 1-3');
      await press('Supprimer la page 2');
      expect(await widths(await save('Télécharger la sélection'))).toEqual([101, 103, 107]);
      expect(downloads.map((d) => d.name)).toEqual(['scan-pages.pdf']);
    });

    it('makes one PDF per range, zipped', async () => {
      await open(6);
      await type(field(), '1-2, 5, 1-2');
      await press('Un PDF par plage');
      await save('Télécharger 2 PDF (.zip)');
      expect(downloads.map((d) => d.name)).toEqual(['scan-split.zip']);
      const files = await unzip(downloads[0].blob);
      expect(Object.keys(files)).toEqual(['scan-1-2.pdf', 'scan-5.pdf']);
      expect(await widths(files['scan-5.pdf'])).toEqual([105]);
    });
  });

  describe('images', () => {
    const stamps = () => [...el.querySelectorAll<HTMLElement>('.stamp')];
    const addImage = async (file = fileOf(PNG, 'sig.png', 'image/png')) => {
      await page.add([file]);
      await settle(fixture);
    };
    /** Opens page `n` and places sig.png on it. */
    const placeOn = async (n: number) => {
      click(el, `Placer une image ou signer sur la page ${n}`);
      await settle(fixture);
      await addImage();
      await press('Placer sig.png sur la page');
    };
    const back = async () => {
      click(el, 'Retour aux pages');
      await settle(fixture);
    };
    const drawnOn = async (bytes: Uint8Array) =>
      (await PDFDocument.load(bytes))
        .getPages()
        .map((p) => p.node.Resources()?.lookup(PDFName.of('XObject')) !== undefined);

    it('opens a page large, and the back button returns to the grid', async () => {
      await open();
      click(el, 'Placer une image ou signer sur la page 2');
      await settle(fixture);
      expect(text(el.querySelector('.sign-nav .mono'))).toBe('2 / 4');
      expect(el.querySelector('.pdf-grid')!.hasAttribute('hidden')).toBe(true);
      click(el, 'Page suivante');
      await settle(fixture);
      expect(text(el.querySelector('.sign-nav .mono'))).toBe('3 / 4');

      await TestBed.inject(Router).navigateByUrl('/'); // what the browser's back button does
      await settle(fixture);
      expect(el.querySelector('ab-page-editor')).toBeNull();
      expect(captions()).toHaveLength(4);
    });

    it('ignores a page from before a reload', async () => {
      await TestBed.inject(Router).navigateByUrl('/?page=f1');
      await open();
      expect(el.querySelector('ab-page-editor')).toBeNull();
    });

    it('opens the first page when an image is dropped on the grid', async () => {
      await open();
      await addImage();
      expect(text(el.querySelector('.sign-nav .mono'))).toBe('1 / 4');
      expect(raster.cleaned).toEqual([]); // a PNG is kept as is
    });

    it('places an image that follows its page when it moves', async () => {
      await open(3);
      await placeOn(2);
      expect(stamps()).toHaveLength(1);
      expect(stamps()[0].classList).toContain('selected');
      // 30 % of the page's width, centred; 200×100 image on a 102×500 page.
      expect(stamps()[0].style.left).toBe('35%');
      expect(stamps()[0].style.width).toBe('30%');
      await back();
      expect(text(el.querySelector('.stamp-count'))).toBe('1 1 image placée');
      page.dropPage(move(1, 0));
      await fixture.whenStable();
      const saved = await save();
      expect(await widths(saved)).toEqual([102, 101, 103]);
      expect(await drawnOn(saved)).toEqual([true, false, false]);
    });

    it('turns an image with its page, and leaves it out when the page is deleted', async () => {
      await open(2);
      await placeOn(1);
      await back();
      await press('Pivoter la page 1 à droite');
      click(el, 'Placer une image ou signer sur la page 1');
      await settle(fixture);
      // Was 30 % wide and 3.03 % high (101×500 page): now the other way round.
      expect(parseFloat(stamps()[0].style.height)).toBeCloseTo(30);
      expect(parseFloat(stamps()[0].style.width)).toBeCloseTo(3.03);
      expect(stamps()[0].querySelector('img')!.style.transform).toContain('rotate(90deg)');
      await back();
      await press('Supprimer la page 1');
      expect(summary()).toBe('1 page · 1 supprimée');
      expect(await drawnOn(await save())).toEqual([false]);
      await press('.page.deleted .btn-small');
      expect(summary()).toBe('2 pages · 1 pivotée · 1 image placée');
    });

    it('copies a stamp to every page, and removes stamps', async () => {
      await open(3);
      await placeOn(1);
      await press('Copier sur toutes les pages');
      expect(summary()).toBe('3 pages · 3 images placées');
      stamps()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
      await fixture.whenStable();
      expect(stamps()).toHaveLength(0);
      expect(summary()).toBe('3 pages · 2 images placées');
      await press('Retirer sig.png');
      expect(summary()).toBe('3 pages');
    });

    it('moves a stamp with the keyboard, kept inside the page', async () => {
      await open(1);
      await placeOn(1);
      for (let i = 0; i < 20; i++) {
        stamps()[0].dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }),
        );
      }
      await fixture.whenStable();
      expect(stamps()[0].style.left).toBe('0%');
    });

    it('removes the white background of a JPG, and can turn it off', async () => {
      await open(1);
      await addImage(fileOf('jpg', 'scan.jpg', 'image/jpeg'));
      expect(raster.cleaned).toEqual([{ strength: 50 }]);

      const slider = el.querySelector<HTMLInputElement>('.sign-strength input')!;
      slider.value = '80';
      slider.dispatchEvent(new Event('change'));
      await settle(fixture);
      expect(raster.cleaned.at(-1)).toEqual({ strength: 80 });

      const box = el.querySelector<HTMLInputElement>('.sign-check input')!;
      box.checked = false;
      box.dispatchEvent(new Event('change'));
      await settle(fixture);
      expect(el.querySelector('.sign-strength')).toBeNull();
      expect(raster.cleaned).toHaveLength(2);
    });

    it('adds a drawn signature and places it at once', async () => {
      await open(1);
      click(el, 'Ajouter une image / signer');
      await settle(fixture);
      await press('Dessiner une signature');
      expect(el.querySelector('[role=dialog]')).not.toBeNull();
      const editor = fixture.debugElement.query((d) => d.componentInstance instanceof PageEditor)
        .componentInstance as unknown as { addDrawing(b: Blob): Promise<void> };
      await editor.addDrawing(new Blob([PNG.slice()], { type: 'image/png' }));
      await settle(fixture);
      expect(el.querySelector('[role=dialog]')).toBeNull();
      expect(text(el.querySelector('.sign-image .chip-name'))).toBe('signature-1.png');
      expect(el.querySelector('.sign-check')).toBeNull(); // nothing to clean on a drawing
      expect(stamps()).toHaveLength(1);
    });
  });
});
