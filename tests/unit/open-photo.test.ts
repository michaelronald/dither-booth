// The OpenPhoto Command's body, run on its own. Node has URL.createObjectURL for Blobs.
import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { OpenPhoto } from '../../src/components/booth';

describe('OpenPhoto', () => {
  it.effect('gives the file an object URL and frees the previous one', () =>
    Effect.gen(function* () {
      const previous = URL.createObjectURL(new Blob(['old']));
      const file = new File(['jpeg bytes'], 'test-card.jpg', { type: 'image/jpeg' });
      const message = yield* OpenPhoto.make({ file, previous }).effect;
      assert.strictEqual(message._tag, 'OpenedPhoto');
      if (message._tag !== 'OpenedPhoto') return;
      assert.strictEqual(message.name, 'test-card.jpg');
      assert.match(message.url, /^blob:/);
      assert.notStrictEqual(message.url, previous);
      const opened = yield* Effect.promise(() => fetch(message.url).then((response) => response.text()));
      assert.strictEqual(opened, 'jpeg bytes');
      const freed = yield* Effect.promise(() =>
        fetch(previous).then(
          () => 'readable',
          () => 'freed',
        ),
      );
      assert.strictEqual(freed, 'freed');
      URL.revokeObjectURL(message.url);
    }),
  );
});
