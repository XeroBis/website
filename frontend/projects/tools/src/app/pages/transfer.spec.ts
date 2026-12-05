import { HttpEventType } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { click, fileOf, pick, settle, setup, text } from '../testing';
import { MAX_FILE, TransferFile, TransferList, TransferSnippet } from '../transfer/transfer-api';
import { Transfer } from './transfer';

const API = '/api/tools/transfer';
const GB = 1024 ** 3;

const FILE: TransferFile = {
  kind: 'file',
  id: 3,
  name: 'facture.pdf',
  size: 2 * 1024 * 1024,
  content_type: 'application/pdf',
  created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
};

const SNIPPET: TransferSnippet = {
  kind: 'snippet',
  id: 7,
  text: 'Le lien : https://example.com/doc.',
  created_at: new Date(Date.now() - 60 * 60_000).toISOString(),
};

const LIST: TransferList = { items: [FILE, SNIPPET], used: FILE.size, quota: 5 * GB };

describe('Transfer', () => {
  let fixture: ComponentFixture<Transfer>;
  let el: HTMLElement;
  let http: HttpTestingController;

  async function create(list: TransferList = LIST) {
    ({ http } = setup());
    fixture = TestBed.createComponent(Transfer);
    el = fixture.nativeElement;
    http.expectOne(API).flush(list);
    await settle(fixture);
  }

  afterEach(() => {
    http.match('/api/auth/me');
    http.verify();
    vi.restoreAllMocks();
  });

  const rows = () => [...el.querySelectorAll('.transfer-item')];
  const uploads = () => [...el.querySelectorAll('.upload')];
  const textarea = () => el.querySelector<HTMLTextAreaElement>('textarea')!;
  const type = async (value: string) => {
    textarea().value = value;
    textarea().dispatchEvent(new Event('input'));
    await settle(fixture);
  };
  const sendButton = () => el.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const sized = (name: string, size: number) => {
    const file = fileOf('x', name, 'application/octet-stream');
    Object.defineProperty(file, 'size', { value: size });
    return file;
  };

  it('lists files and texts with the storage used', async () => {
    await create();
    expect(rows().map((r) => r.getAttribute('data-kind'))).toEqual(['file', 'snippet']);
    expect(text(rows()[0].querySelector('.row-name'))).toBe('facture.pdf');
    expect(text(rows()[0].querySelector('.row-meta'))).toMatch(/^2 Mo · il y a 5 min/);
    const link = rows()[1].querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://example.com/doc');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(text(rows()[1].querySelector('.snippet-text'))).toBe(SNIPPET.text);
    expect(text(el.querySelector('.storage-text'))).toBe('2 Mo utilisés sur 5 Go');
  });

  it('explains the page when empty', async () => {
    await create({ items: [], used: 0, quota: 5 * GB });
    expect(rows()).toEqual([]);
    expect(text(el.querySelector('.empty'))).toContain('Rien pour l');
  });

  it('sends a text and clears the box', async () => {
    await create();
    expect(sendButton().disabled).toBe(true);
    await type('   ');
    expect(sendButton().disabled).toBe(true);
    await type('code wifi : 1234');
    sendButton().click();
    const req = http.expectOne({ method: 'POST', url: `${API}/snippets` });
    expect(req.request.body).toEqual({ text: 'code wifi : 1234' });
    req.flush({
      ...SNIPPET,
      id: 8,
      text: 'code wifi : 1234',
      created_at: new Date().toISOString(),
    });
    await settle(fixture);
    expect(text(rows()[0].querySelector('.snippet-text'))).toBe('code wifi : 1234');
    expect(textarea().value).toBe('');
  });

  it('refuses a text over the limit', async () => {
    await create();
    await type('x'.repeat(20_001));
    expect(sendButton().disabled).toBe(true);
    expect(text(el.querySelector('.field-error'))).toContain('20000');
  });

  it('uploads files one at a time, with progress', async () => {
    await create();
    pick(el, [fileOf('aaaa', 'a.txt', 'text/plain'), fileOf('bb', 'b.png', 'image/png')]);
    await settle(fixture);
    const first = http.expectOne((r) => r.url === `${API}/files`);
    expect(first.request.params.get('name')).toBe('a.txt');
    expect(first.request.headers.get('Content-Type')).toBe('text/plain');
    expect(first.request.body).toBeInstanceOf(File);
    // The second waits for the first.
    http.expectNone((r) => r.url === `${API}/files` && r.params.get('name') === 'b.png');
    expect(text(uploads()[1].querySelector('.row-meta'))).toContain('En attente');

    first.event({ type: HttpEventType.UploadProgress, loaded: 2, total: 4 });
    await settle(fixture);
    expect(text(uploads()[0].querySelector('.row-meta'))).toContain('50 %');

    const a: TransferFile = { ...FILE, id: 10, name: 'a.txt', size: 4 };
    first.flush(a);
    await settle(fixture);
    expect(rows()[0].querySelector('.row-name')?.textContent).toBe('a.txt');
    expect(uploads().length).toBe(1);

    const second = http.expectOne((r) => r.url === `${API}/files`);
    expect(second.request.params.get('name')).toBe('b.png');
    second.flush({ ...FILE, id: 11, name: 'b.png', size: 2 });
    await settle(fixture);
    expect(uploads()).toEqual([]);
    expect(rows().length).toBe(4);
  });

  it('fails empty and too big files at once, without retry', async () => {
    await create();
    pick(el, [sized('empty.txt', 0), sized('huge.iso', MAX_FILE + 1)]);
    await settle(fixture);
    http.expectNone(`${API}/files`);
    expect(uploads().map((u) => text(u.querySelector('.upload-error')))).toEqual([
      'Fichier vide : ignoré.',
      'Plus de 500 Mo : trop gros pour être envoyé.',
    ]);
    expect(el.querySelector('.upload .btn-small')).toBeNull();
    click(el, 'Retirer empty.txt');
    await settle(fixture);
    expect(uploads().length).toBe(1);
  });

  it('shows a full storage and retries', async () => {
    await create();
    pick(el, [fileOf('aaaa', 'a.txt', 'text/plain')]);
    await settle(fixture);
    http
      .expectOne(`${API}/files?name=a.txt`)
      .flush({ detail: 'full' }, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(text(el.querySelector('.upload-error'))).toContain('Votre espace est plein');
    click(el, 'Réessayer');
    await settle(fixture);
    http.expectOne(`${API}/files?name=a.txt`).flush({ ...FILE, id: 12, name: 'a.txt' });
    await settle(fixture);
    expect(uploads()).toEqual([]);
  });

  it('cancels an upload and moves to the next', async () => {
    await create();
    pick(el, [fileOf('a', 'a.txt', 'text/plain'), fileOf('b', 'b.txt', 'text/plain')]);
    await settle(fixture);
    const first = http.expectOne(`${API}/files?name=a.txt`);
    click(el, "Annuler l'envoi de a.txt");
    await settle(fixture);
    expect(first.cancelled).toBe(true);
    http.expectOne(`${API}/files?name=b.txt`).flush({ ...FILE, id: 13, name: 'b.txt' });
    await settle(fixture);
  });

  it('asks before deleting', async () => {
    await create();
    click(el, 'Supprimer facture.pdf');
    await settle(fixture);
    http.expectNone(`${API}/files/3`);
    click(el, 'Supprimer ?');
    http.expectOne({ method: 'DELETE', url: `${API}/files/3` }).flush(null);
    await settle(fixture);
    expect(rows().map((r) => r.getAttribute('data-kind'))).toEqual(['snippet']);
    expect(text(el.querySelector('.storage-text'))).toBe('0 o utilisés sur 5 Go');

    click(el, 'Supprimer ce texte');
    await settle(fixture);
    click(el, 'Annuler');
    await settle(fixture);
    expect(rows().length).toBe(1);
  });

  it('copies a text', async () => {
    await create();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    click(el, 'Copier');
    await settle(fixture);
    expect(writeText).toHaveBeenCalledWith(SNIPPET.text);
    expect(text(rows()[1].querySelector('.btn-small'))).toBe('Copié');
  });

  it('reloads when the page comes back into view', async () => {
    await create();
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne(API).flush({ ...LIST, items: [SNIPPET] });
    await settle(fixture);
    expect(rows().length).toBe(1);
  });

  it('downloads through a link after reloading the list', async () => {
    await create();
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this);
    });
    click(el, 'Télécharger');
    http.expectOne(API).flush(LIST);
    await settle(fixture);
    expect(clicked.map((a) => [a.getAttribute('href'), a.download])).toEqual([
      [`${API}/files/3`, 'facture.pdf'],
    ]);

    // Deleted on the other device meanwhile: no download, a notice.
    click(el, 'Télécharger');
    http.expectOne(API).flush({ ...LIST, items: [SNIPPET] });
    await settle(fixture);
    expect(clicked.length).toBe(1);
    expect(text(el.querySelector('.notice'))).toContain('supprimé entre-temps');
  });
});
