import { describe, expect, it } from 'vitest';

import { Draft } from '../src/app/draft';

const file = (name: string) => new File(['x'], name);
const names = (draft: Draft) => draft.files().map((f) => f.file.name);

describe('brouillon d’une conversation', () => {
  it('une pièce ajoutée pendant la préparation reste après le départ des autres', () => {
    const draft = new Draft();
    draft.add([file('a'), file('b')]);
    const picked = draft.files();
    draft.add([file('c')]);
    draft.drop(picked);
    expect(names(draft)).toEqual(['c']);
  });

  it('32 pièces au plus', () => {
    const draft = new Draft();
    draft.add(Array.from({ length: 30 }, (_, i) => file(`${i}`)));
    draft.add([file('30'), file('31'), file('de trop')]);
    expect(names(draft)).toHaveLength(32);
    expect(names(draft).at(-1)).toBe('31');
  });

  it('le texte de la popup s’ajoute à celui du volet, sans l’effacer', () => {
    const draft = new Draft();
    draft.append('le toit');
    draft.append('  ');
    draft.append('et la cave');
    expect(draft.text()).toBe('le toit\net la cave');
  });
});
