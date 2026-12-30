import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { SetDetailComponent } from './set-detail.component';

function catalogEntry(id: number) {
  return {
    id,
    name: `Card ${id}`,
    variants: [
      { variant_type: 'standard', image_path_fr: null, image_path_us: null },
      { variant_type: 'reverse', image_path_fr: null, image_path_us: null },
    ],
    set_name: 'Test Set',
    set_name_fr: null,
    set_code: 'TST',
    card_number: String(id),
    image_path: `TST/${id}.png`,
    source_url: null,
    supertype: 'Pokémon',
    rarity: 'Common',
    series: 'Scarlet & Violet',
    card_count: 2,
    release_date: null,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function ownedCard(quantity: number) {
  return {
    ...catalogEntry(1),
    id: 10,
    catalog_id: 1,
    variants: [{ variant_type: 'standard', quantity, image_path_fr: null, image_path_us: null }],
    quantity,
    allocated: 0,
    allocated_variants: {},
    available: quantity,
    decks: [],
  };
}

describe('SetDetailComponent edit mode', () => {
  let fixture: ComponentFixture<SetDetailComponent>;
  let http: HttpTestingController;
  let page: SetDetailComponent;

  const all = (selector: string) =>
    [...fixture.nativeElement.querySelectorAll(selector)] as HTMLElement[];

  /** Card 1 is owned twice in Standard, card 2 isn't owned. */
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [SetDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTranslateService(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ setCode: 'TST' }) } },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SetDetailComponent);
    page = fixture.componentInstance;
    fixture.detectChanges();
    const answers: [string, unknown][] = [
      ['/catalog/sets/TST/cards', [catalogEntry(1), catalogEntry(2)]],
      ['/purchase-lists/incoming', []],
      ['/collection', [ownedCard(2)]],
      ['/catalog/sets', []],
    ];
    for (const [url, body] of answers) {
      http.match((req) => req.url.endsWith(url)).forEach((req) => req.flush(body as object));
    }
    fixture.detectChanges();
  });

  afterEach(() => localStorage.clear());

  it.each(['grid', 'checklist', 'binder', 'binder12'] as const)(
    'has the − and + in the %s view only while editing',
    (view) => {
      page.setView(view);
      fixture.detectChanges();
      expect(all('.qty-controls-btn')).toHaveLength(0);

      page.toggleEditMode();
      fixture.detectChanges();
      // One + per print, one − for the only print owned.
      expect(all('.qty-controls-btn')).toHaveLength(5);

      page.toggleEditMode();
      fixture.detectChanges();
      expect(all('.qty-controls-btn')).toHaveLength(0);
    },
  );

  it('shows only owned counts in the read-only checklist', () => {
    page.setView('checklist');
    fixture.detectChanges();
    const counts = all('tbody td.checklist-variant-col')
      .map((cell) => cell.textContent!.trim())
      .filter((text) => text !== '' && text !== '·');
    expect(counts).toEqual(['2']);
  });

  it('saves a + at once', () => {
    page.toggleEditMode();
    fixture.detectChanges();
    all('.qty-controls-btn')[1].click();
    const req = http.expectOne((r) => r.method === 'PUT');
    expect(req.request.body).toMatchObject({ variant_type: 'standard', quantity: 3 });
  });

  it('opens the details on a scan click while editing', () => {
    page.toggleEditMode();
    page.gridAdapter.open(page.cards()[0], page.cards()[0].variants[0]);
    fixture.detectChanges();
    expect(all('app-card-detail')).toHaveLength(1);
  });

  it('is never on together with sale mode', () => {
    page.toggleEditMode();
    page.toggleSaleMode();
    expect([page.editMode(), page.saleMode()]).toEqual([false, true]);
    page.toggleEditMode();
    expect([page.editMode(), page.saleMode()]).toEqual([true, false]);
  });

  it('starts only once losing the sale tray is confirmed', () => {
    page.toggleSaleMode();
    page.stepSale(page.cards()[0], 'standard', 1);
    page.toggleEditMode();
    expect(page.saleExitConfirmOpen()).toBe(true);
    expect([page.editMode(), page.saleMode()]).toEqual([false, true]);
    expect(page.saleTrayCopies()).toBe(1);

    page.exitSaleMode();
    expect([page.editMode(), page.saleMode()]).toEqual([true, false]);
  });

  it('stays off when sale mode is closed after a cancelled switch', () => {
    page.toggleSaleMode();
    page.stepSale(page.cards()[0], 'standard', 1);
    page.toggleEditMode();
    page.saleExitConfirmOpen.set(false);

    page.toggleSaleMode();
    page.exitSaleMode();
    expect([page.editMode(), page.saleMode()]).toEqual([false, false]);
  });
});
