import { SDK_MAJOR } from 'src/index';

describe('package entry', () => {
  it('exposes the contract major version', () => {
    expect(SDK_MAJOR).toBe(1);
  });
});
