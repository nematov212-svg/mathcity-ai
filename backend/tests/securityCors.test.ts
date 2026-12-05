import { corsOptions } from '../src/config/security.js';

describe('admin CORS origins', () => {
  it('allows the Nemagov admin site', () => {
    const originPolicy = corsOptions.origin;
    if (typeof originPolicy !== 'function') {
      throw new Error('Expected a custom CORS origin policy');
    }

    const callback = jest.fn();
    originPolicy('https://mathcity-admin-nemagov.netlify.app', callback);

    expect(callback).toHaveBeenCalledWith(null, true);
  });
});
