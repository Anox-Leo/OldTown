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

  it('un nom écrit autrement par le système reste ce fichier', () => {
    const decomposed = 'notes été.txt'.normalize('NFD');
    expect(pastedFiles(copied(decomposed, notes))).toEqual([notes]);
    expect(pastedFiles(copied('image.png\rnotes été.txt', image, notes))).toEqual([image, notes]);
    const uri = 'file:///home/x/notes%20%C3%A9t%C3%A9.txt';
    expect(pastedFiles(copied(uri, notes))).toEqual([notes]);
    const hash = new File(['x'], 'plan #2.pdf');
    expect(pastedFiles(copied('file:///home/x/plan%20%232.pdf', hash))).toEqual([hash]);
    expect(pastedFiles(copied('file:///home/x/100%.png', image))).toEqual([]);
  });

  it('rien à coller', () => {
    expect(pastedFiles(copied(''))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
  });
});
