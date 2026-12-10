import { describe, expect, it } from 'vitest';

import { routeErrorCause } from './route-error';

describe('routeErrorCause', () => {
  it('says plainly that the server failed, with the reference, instead of the minified message', () => {
    const error = Object.assign(new Error('Minified React error #441; visit https://react.dev/errors/441'), {
      digest: '85250254'
    });
    expect(routeErrorCause(error)).toBe(
      "The server couldn't load this page just now. Try again in a moment. (ref 85250254)"
    );
    expect(routeErrorCause(new Error('An error occurred in the Server Components render.'))).toBe(
      "The server couldn't load this page just now. Try again in a moment."
    );
  });

  it('keeps the message of an error raised in the browser', () => {
    expect(routeErrorCause(new Error('This tribe could not be found.'))).toBe('This tribe could not be found.');
    expect(routeErrorCause(new Error(''))).toBeUndefined();
  });
});
