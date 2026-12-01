// Ambient demo on the idle board: Morphy's Opera Game (Paris, 1858).
import { Chess } from 'chess.js';

const OPERA = 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ');

export class Demo {
  constructor(stage) {
    this.stage = stage;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.reset();
  }

  reset() {
    this.chess = new Chess();
    this.i = 0;
    this.stage.setLastMove(null);
    this.stage.setPremove(null);
    this.stage.setPosition(this.chess.board(), { turn: 'w' });
    this.next(2200);
  }

  next(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.step(), delay);
  }

  step() {
    if (!this.running) return;
    if (this.i >= OPERA.length) { this.next(5000); this.i = -1; return; }
    if (this.i === -1) { this.reset(); return; }
    const m = this.chess.move(OPERA[this.i++]);
    const check = this.chess.inCheck() ? this.kingSquare(this.chess.turn()) : null;
    this.stage.playMove(m, { after: { turn: this.chess.turn(), check } });
    this.stage.setCheck(check);
    this.next(this.i >= OPERA.length ? 400 : 1700);
  }

  kingSquare(color) {
    for (const row of this.chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
    return null;
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
  }
}
