// Importing this module defines <dither-booth>. It renders in the light DOM, so the page's
// fonts and its --ink / --paper colours reach inside. Styles: import 'dither-booth/style.css'.
import { Effect, Layer } from 'effect';
import { BrowserHost } from 'effect/ui/html';
import { Booth } from './components/booth';

export const TAG = 'dither-booth';

if (typeof window !== 'undefined' && !customElements.get(TAG)) {
  Layer.launch(BrowserHost.defineElement(TAG, Booth, { props: {} })).pipe(Effect.runFork);
}
