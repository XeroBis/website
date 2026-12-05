/** A set's symbol sits two folders above its cards' scans:
 * `<series>/<set_code>/cards/<scan>` → `<series>/<set_code>/<set_code>_symbol.png`
 * (data-model.md `card_catalog`: logos and symbols have no column). Null
 * when the path doesn't have that shape. */
export function setSymbolPath(imagePath: string | null | undefined): string | null {
  const parts = (imagePath ?? '').split('/');
  if (parts.length < 4 || parts[parts.length - 2] !== 'cards') {
    return null;
  }
  const setFolder = parts.slice(0, -2);
  return `${setFolder.join('/')}/${setFolder[setFolder.length - 1]}_symbol.png`;
}
