import { beforeAll, describe, expect, it, vi } from 'vitest';

let route: typeof import('./route.js');

// The module reads the address when it loads.
beforeAll(async () => {
  vi.stubGlobal('window', { location: { hash: '' } });
  route = await import('./route.js');
});

describe('the address of the page', () => {
  it('names the library, or a run and its view, both optional', () => {
    const { parseRoute } = route;
    expect(parseRoute('#/library')).toEqual({ page: 'library' });
    expect(parseRoute('')).toEqual({ page: 'run', run: undefined, view: undefined });
    expect(parseRoute('#/?run=r2')).toEqual({ page: 'run', run: 'r2', view: undefined });
    expect(parseRoute('#/?run=r2&view=wrap')).toEqual({ page: 'run', run: 'r2', view: 'wrap' });
    expect(parseRoute('#/?view=review')).toMatchObject({ run: undefined, view: 'review' });
  });

  it('is the run page for a view or a path it does not know', () => {
    expect(route.parseRoute('#/?run=r1&view=nope')).toMatchObject({ run: 'r1', view: undefined });
    expect(route.parseRoute('#/elsewhere')).toMatchObject({ page: 'run' });
  });

  it('is read back as it was written', () => {
    for (const view of route.RUN_VIEWS) {
      expect(route.parseRoute(route.runHash('r 1&x', view))).toEqual({
        page: 'run',
        run: 'r 1&x',
        view,
      });
    }
    expect(route.runHash()).toBe('#/');
  });
});
