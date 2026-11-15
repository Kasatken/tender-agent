import { prefersReducedMotion } from '../core/motion.js';

const colors = ['#c6f07c', '#ff8a6b', '#cbbdf0', '#63d6ee', '#f7cd5d'];
const particleCount = 140;
const lifetimeMs = 2200;
const gravity = 0.00055;

const createParticle = (originX, originY) => {
  const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9;
  const speed = 0.55 + Math.random() * 0.75;
  return {
    x: originX,
    y: originY,
    velocityX: Math.cos(angle) * speed,
    velocityY: Math.sin(angle) * speed,
    rotation: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 0.02,
    width: 6 + Math.random() * 6,
    height: 8 + Math.random() * 10,
    color: colors[Math.floor(Math.random() * colors.length)],
  };
};

const drawParticle = (context, particle, opacity) => {
  context.save();
  context.globalAlpha = opacity;
  context.translate(particle.x, particle.y);
  context.rotate(particle.rotation);
  context.fillStyle = particle.color;
  context.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height);
  context.restore();
};

export const burstConfetti = ({ x = innerWidth / 2, y = innerHeight * 0.75 } = {}) => {
  if (prefersReducedMotion()) {
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  const ratio = window.devicePixelRatio || 1;
  canvas.width = innerWidth * ratio;
  canvas.height = innerHeight * ratio;
  document.body.append(canvas);
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);

  const particles = Array.from({ length: particleCount }, () => createParticle(x, y));
  const startedAt = performance.now();
  let previous = startedAt;

  const frame = (now) => {
    const elapsed = now - startedAt;
    const delta = now - previous;
    previous = now;
    context.clearRect(0, 0, innerWidth, innerHeight);
    const opacity = Math.max(1 - elapsed / lifetimeMs, 0);
    for (const particle of particles) {
      particle.velocityY += gravity * delta;
      particle.x += particle.velocityX * delta;
      particle.y += particle.velocityY * delta;
      particle.rotation += particle.spin * delta;
      drawParticle(context, particle, opacity);
    }
    if (elapsed < lifetimeMs) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
    }
  };
  requestAnimationFrame(frame);
};
