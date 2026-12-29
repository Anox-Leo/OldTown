import { describe, expect, it } from 'vitest';

import { Draft, Drafts } from '../src/app/draft';

const file = (name: string) => new File(['x'], name);
const quote = (msgId: string) => ({ msgId, from: 'dev_bob', excerpt: 'On part à 8 h ?' });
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

  it('la réponse suit sa conversation et s’efface avec elle', () => {
    const drafts = new Drafts();
    drafts.of('user:bob').reply.set(quote('m1'));
    expect(drafts.of('user:carole').reply()).toBeUndefined();
    expect(drafts.of('user:bob').reply()).toEqual(quote('m1'));
    drafts.clear();
    expect(drafts.of('user:bob').reply()).toBeUndefined();
  });

  it('un envoi échoué rend sa réponse', () => {
    const draft = new Draft();
    draft.putBack('Oui !', [], quote('m1'));
    expect(draft.text()).toBe('Oui !');
    expect(draft.reply()).toEqual(quote('m1'));
  });

  it('un envoi échoué n’écrase pas la réponse choisie entre-temps', () => {
    const draft = new Draft();
    draft.reply.set(quote('m2'));
    draft.putBack('Oui !', [], quote('m1'));
    expect(draft.reply()).toEqual(quote('m2'));
    draft.putBack('Encore', []);
    expect(draft.reply()).toEqual(quote('m2'));
  });

  it('la réponse remise remplace celle du volet ; sans réponse remise, elle reste', () => {
    const draft = new Draft();
    draft.reply.set(quote('m1'));
    draft.answer(undefined);
    expect(draft.reply()).toEqual(quote('m1'));
    draft.answer(quote('m2'));
    expect(draft.reply()).toEqual(quote('m2'));
  });

  it('une réponse remise pendant un envoi attend la fin, sans rejoindre cet envoi', async () => {
    const draft = new Draft();
    draft.reply.set(quote('m1'));
    let sent;
    await draft.during(async () => {
      draft.append('pour la suite');
      draft.answer(quote('m2'));
      await Promise.resolve();
      sent = [draft.text(), draft.reply()];
      draft.reply.set(undefined);
    });
    expect(sent).toEqual(['', quote('m1')]);
    expect(draft.text()).toBe('pour la suite');
    expect(draft.reply()).toEqual(quote('m2'));
    await draft.during(async () => draft.reply.set(undefined));
    expect(draft.reply()).toBeUndefined();
  });
});
