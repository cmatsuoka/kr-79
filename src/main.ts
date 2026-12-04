import './styles.css';
import { LIBKRYPTON_VERSION } from '../build/version';
import { KryptonEngine } from './audio/engine';
import { FitScaler } from './ui/fit';
import { Panel } from './ui/panel';

const host = document.querySelector<HTMLElement>('#app');
if (host === null) {
  throw new Error('missing #app mount point');
}

const engine = new KryptonEngine();
new Panel(engine, host);

const unit = host.querySelector<HTMLElement>('.unit');
if (unit !== null) {
  const fit = new FitScaler(unit);
  fit.fit();
}

void engine.init();

(window as unknown as { kr79?: KryptonEngine }).kr79 = engine;

const footnote = host.querySelector<HTMLElement>('#footnote');
if (footnote !== null) {
  const link = document.createElement('a');
  link.href = 'https://github.com/cmatsuoka/libkrypton';
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = 'libkrypton';
  link.title = `libkrypton ${LIBKRYPTON_VERSION}`;
  footnote.append('using ', link, ' ', LIBKRYPTON_VERSION);
}
