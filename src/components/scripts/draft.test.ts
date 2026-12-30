import { describe, expect, it } from 'vitest';
import { draftToOpen } from './draft';
import { EMPTY_FORM } from './util';

const live = { ...EMPTY_FORM, title: 'Reel', notes: 'live' };
const typed = { ...live, notes: 'typed' };

describe('draftToOpen', () => {
  it('continues a draft when the script has not changed', () => {
    expect(draftToOpen({ form: typed, base: JSON.stringify(live) }, live)).toEqual({ form: typed, older: null });
  });
  it('shows the live script and offers the draft when both changed', () => {
    const newer = { ...live, notes: 'newer' };
    expect(draftToOpen({ form: typed, base: JSON.stringify(live) }, newer)).toEqual({ form: newer, older: typed });
  });
  it('ignores a draft that is already live', () => {
    expect(draftToOpen({ form: typed, base: JSON.stringify(live) }, typed)).toEqual({ form: typed, older: null });
    expect(draftToOpen(null, live)).toEqual({ form: live, older: null });
  });
});
