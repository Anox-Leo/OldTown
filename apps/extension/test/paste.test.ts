import { describe, expect, it } from 'vitest';

import { pastedFiles } from '../src/app/paste';

const image = new File(['x'], 'image.png', { type: 'image/png' });
const notes = new File(['x'], 'notes été.txt', { type: 'text/plain' });

const copied = (text: string, ...files: File[]) => ({
  files: files as unknown as FileList,
  getData: (type: string) => (type === 'text/plain' ? text : ''),
});

describe('collage dans une conversation', () => {
  it('une capture d’écran devient une pièce jointe', () => {
    expect(pastedFiles(copied('', image))).toEqual([image]);
  });

  it('du texte se colle comme avant, même accompagné de son image', () => {
    expect(pastedFiles(copied('bonjour'))).toEqual([]);
    expect(pastedFiles(copied('A1\tB1', image))).toEqual([]);
    expect(pastedFiles(copied('bonjour\nimage.png', image))).toEqual([]);
  });

  it('des fichiers copiés avec leurs noms ou leurs chemins sont joints', () => {
    expect(pastedFiles(copied('notes été.txt', notes))).toEqual([notes]);
    const paths = '/home/x/image.png\n/home/x/notes été.txt\n';
    expect(pastedFiles(copied(paths, image, notes))).toEqual([image, notes]);
    expect(pastedFiles(copied('C:\\x\\image.png', image))).toEqual([image]);
  });

  it('rien à coller', () => {
    expect(pastedFiles(copied(''))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
  });
});
