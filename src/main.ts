import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH, PHYSICS_CONFIG } from './config/parts';
import { GameScene } from './scenes/GameScene';

/**
 * Scrap Titan entry point.
 * - Logical 9:16 portrait playfield (540x960) with FIT scaling & centered framing.
 * - Built-in Matter.js physics with manual fixed-timestep stepping inside GameScene.
 * - Zero external CDN requests, fonts, or image URLs.
 */
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-container',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: '#0e1318',
  render: {
    antialias: true,
    pixelArt: false,
    roundPixels: false,
    powerPreference: 'high-performance',
  },
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
  },
  input: {
    activePointers: 2,
    touch: {
      capture: true,
    },
  },
  physics: {
    default: 'matter',
    matter: {
      gravity: {
        x: 0,
        y: PHYSICS_CONFIG.gravityY,
      },
      autoUpdate: false,
      enableSleeping: false,
      positionIterations: PHYSICS_CONFIG.positionIterations,
      velocityIterations: PHYSICS_CONFIG.velocityIterations,
      debug: false,
    },
  },
  scene: [GameScene],
};

const game = new Phaser.Game(config);

// Expose minimal cleanup hook for HMR during development.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    game.destroy(true);
  });
}
